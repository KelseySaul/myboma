import {createHash} from 'node:crypto';
import * as Sentry from '@sentry/node';
import {and, eq, isNull, ne, or, sql} from 'drizzle-orm';
import {type Request, type Response} from 'express';
import Stripe from 'stripe';
import {z} from 'zod';
import {db, schema} from '../../db/client.ts';
import {assertAllowedRedirectUrl} from '../helpers.ts';
import {
  activateSubscriptionPayment,
  createPendingSubscriptionPayment,
  extraUnitsCheckoutSchema,
  landlordSubscriptionCheckoutSchema,
  saveLandlordPayoutProfile,
} from '../landlordSubscriptionHandlers.ts';
import {
  encodeExtraUnitsPurchase,
  encodePlanPurchase,
  getDynamicPlanAmount,
  getExtraUnitMonthlyPrice,
  getExtraUnitsAmount,
  parseExtraUnitsPurchase,
  parseSubscriptionPlan,
  prorateForRemainingPeriod,
  type BillingPeriod,
} from '../../../shared/landlordSubscription.ts';
import {getSubscriptionPlanById} from './subscriptionPlans.ts';
import {
  buildPaystackReference,
  initializePaystackTransaction,
  paystackCallbackUrl,
  paystackConfigured,
} from './paystack.ts';
import type {AuthenticatedRequest, RentPaymentRecord, UserProfileRecord} from '../types.ts';
import {allowedRedirectOrigins, appBaseUrl, canonicalCallbackUrl} from '../http/config.ts';
import {asyncHandler, getValidatedBody, recordAudit, sanitizeString} from '../http/middleware.ts';
import {absoluteUrlSchema, phoneSchema, uuidSchema} from '../http/schemas.ts';
import {insertNotification, notifyRentPaymentSuccess, sendEmail} from './notify.ts';
import {markLeaseDepositHeld} from '../leases.ts';
import {
  ensureLandlordStkToken,
  findLandlordByStkTokenHash,
  getDarajaAccessToken,
  getLandlordMpesaCredentials,
  resolveRentRecipient,
} from './landlordMpesa.ts';
import {invoiceBalance} from '../../../shared/billing.ts';
import {recordMpesaReceipt, reconcilePaybillTransaction} from './paybill.ts';

export const stripe = process.env.STRIPE_SECRET_KEY ? new Stripe(process.env.STRIPE_SECRET_KEY) : null;
let pesapalTokenCache: {token: string; expiresAt: number} | null = null;

export const stripeCheckoutSchema = z
  .object({
    rentPaymentId: uuidSchema,
    successUrl: absoluteUrlSchema.optional(),
    cancelUrl: absoluteUrlSchema.optional(),
  })
  .strict();

export const pesapalCheckoutSchema = stripeCheckoutSchema;

export const mpesaRentSchema = z
  .object({
    rentPaymentId: uuidSchema,
    phone: phoneSchema.optional(),
  })
  .strict();

export const mpesaCallbackSchema = z
  .object({
    Body: z
      .object({
        stkCallback: z
          .object({
            MerchantRequestID: z.string().optional(),
            CheckoutRequestID: z.string().min(1),
            ResultCode: z.number(),
            ResultDesc: z.string().optional(),
            CallbackMetadata: z
              .object({
                Item: z.array(
                  z.object({
                    Name: z.string(),
                    Value: z.union([z.string(), z.number()]).optional(),
                  }),
                ),
              })
              .optional(),
          })
          .passthrough(),
      })
      .passthrough(),
  })
  .passthrough();

const ZERO_DECIMAL_CURRENCIES = new Set([
  'bif', 'clp', 'djf', 'gnf', 'jpy', 'kmf', 'krw', 'mga', 'pyg', 'rwf', 'ugx', 'vnd', 'vuv', 'xaf', 'xof', 'xpf',
]);
const THREE_DECIMAL_CURRENCIES = new Set(['bhd', 'jod', 'kwd', 'omr', 'tnd']);

export const amountInMinorUnits = (amount: number | string, currency = 'kes') => {
  const code = String(currency || 'kes').toLowerCase();
  const value = Number(amount);
  if (ZERO_DECIMAL_CURRENCIES.has(code)) return Math.round(value);
  if (THREE_DECIMAL_CURRENCIES.has(code)) return Math.round(value * 1000);
  return Math.round(value * 100);
};
export const amountInKes = (amount: number | string) => Math.ceil(Number(amount));

export const assertTenantCanPay = (profile: UserProfileRecord, payment: RentPaymentRecord) => {
  const tenant = String(payment.tenantId || '').toLowerCase();
  const userEmail = String(profile.email || '').toLowerCase();
  return tenant === userEmail || tenant === profile.uid;
};

export const fetchPaymentContext = async (rentPaymentId: string, profile?: UserProfileRecord) => {
  const payment = await db.query.rentPayments.findFirst({
    where: eq(schema.rentPayments.id, rentPaymentId),
  });

  if (!payment) {
    const error = new Error('Rent payment not found.');
    (error as any).statusCode = 404;
    throw error;
  }

  const rentPayment = payment as unknown as RentPaymentRecord;

  if (profile && !assertTenantCanPay(profile, rentPayment)) {
    const error = new Error('You can only pay rent assigned to your account.');
    (error as any).statusCode = 403;
    throw error;
  }

  if (rentPayment.status === 'paid') {
    const error = new Error('This rent payment is already marked paid.');
    (error as any).statusCode = 409;
    throw error;
  }

  const landlord = await db.query.users.findFirst({
    where: eq(schema.users.uid, payment.landlordId),
    columns: {
      uid: true,
      email: true,
      displayName: true,
      phone: true,
      stripeAccountId: true,
      mpesaSettlementPhone: true,
      mpesaSettlementShortCode: true,
      smsNotificationsEnabled: true,
    },
  });

  if (!landlord) {
    const error = new Error('Landlord account not found.');
    (error as any).statusCode = 422;
    throw error;
  }

  const property = await db.query.properties.findFirst({
    where: eq(schema.properties.id, payment.propertyId),
    columns: {id: true, title: true, unitNumber: true, location: true},
  });

  return {
    payment: rentPayment,
    landlord: landlord as unknown as UserProfileRecord,
    property: property ?? null,
  };
};

/**
 * fallbackPayload is unused: it existed to retry against Supabase/PostgREST's schema
 * cache ("column not found") errors, which can't happen against our own Drizzle
 * schema. Kept as a parameter only so the many call sites don't need to change.
 */
export const updateRentPayment = async (
  rentPaymentId: string,
  payload: Record<string, unknown>,
  _fallbackPayload: Record<string, unknown> = {},
) => {
  // paymentMetadata is MERGED (jsonb ||), never replaced: each provider attempt adds its
  // evidence instead of erasing the previous attempt's reconciliation trail.
  const {paymentMetadata, ...rest} = payload;
  const set: Record<string, unknown> = {...rest};
  if (paymentMetadata && typeof paymentMetadata === 'object') {
    set.paymentMetadata = sql`coalesce(${schema.rentPayments.paymentMetadata}, '{}'::jsonb) || ${JSON.stringify(paymentMetadata)}::jsonb`;
  }
  if (Object.keys(set).length === 0) return;
  await db
    .update(schema.rentPayments)
    .set(set as Partial<typeof schema.rentPayments.$inferInsert>)
    .where(eq(schema.rentPayments.id, rentPaymentId));
};

/** Records a provider checkout attempt in the ledger (idempotent per provider reference). */
export const recordPaymentAttempt = async (input: {
  rentPaymentId: string;
  provider: 'stripe' | 'mpesa' | 'pesapal';
  providerReference?: string | null;
  merchantReference?: string | null;
  amount: number | string;
}) => {
  if (!input.providerReference) return;
  // Savepoint so a failure can't abort (and silently roll back) the surrounding request.
  await db
    .transaction((tx) =>
      tx
        .insert(schema.paymentAttempts)
        .values({
          rentPaymentId: input.rentPaymentId,
          provider: input.provider,
          providerReference: input.providerReference!,
          merchantReference: input.merchantReference ?? null,
          amount: String(input.amount),
        })
        .onConflictDoNothing(),
    )
    .catch((error) => Sentry.captureException(error));
};

/** Resolves an invoice from any of its checkout attempts, falling back to the legacy columns. */
export const findRentPaymentByProviderReference = async (providerReference: string, merchantReference?: string) => {
  const attempt = await db.query.paymentAttempts.findFirst({
    where: merchantReference
      ? or(eq(schema.paymentAttempts.providerReference, providerReference), eq(schema.paymentAttempts.merchantReference, merchantReference))
      : eq(schema.paymentAttempts.providerReference, providerReference),
    columns: {rentPaymentId: true},
  });
  if (attempt?.rentPaymentId) {
    const payment = await db.query.rentPayments.findFirst({where: eq(schema.rentPayments.id, attempt.rentPaymentId)});
    if (payment) return payment;
  }
  const byCheckoutId = await db.query.rentPayments.findFirst({
    where: eq(schema.rentPayments.providerCheckoutRequestId, providerReference),
  });
  if (byCheckoutId || !merchantReference) return byCheckoutId ?? null;
  return (await db.query.rentPayments.findFirst({where: eq(schema.rentPayments.providerMerchantRequestId, merchantReference)})) ?? null;
};

export const markPaymentAttempt = async (providerReference: string, status: 'succeeded' | 'failed') => {
  await db
    .transaction((tx) =>
      tx.update(schema.paymentAttempts).set({status}).where(eq(schema.paymentAttempts.providerReference, providerReference)),
    )
    .catch((error) => Sentry.captureException(error));
};

export const markRentPaid = async ({
  payment,
  landlord,
  tenant,
  property,
  provider,
  providerReference,
  metadata,
  receivedAt,
  executor,
}: {
  payment: RentPaymentRecord;
  landlord: UserProfileRecord;
  tenant?: UserProfileRecord | null;
  property?: {title?: string; unitNumber?: string; location?: string} | null;
  provider: 'stripe' | 'mpesa' | 'manual' | 'pesapal';
  providerReference?: string | null;
  metadata?: Record<string, unknown>;
  receivedAt?: Date | string | null;
  executor?: Pick<typeof db, 'update'>;
}) => {
  if (payment.status === 'paid') return false;

  const parsedPaidAt = receivedAt ? new Date(receivedAt) : null;
  const paidAt = parsedPaidAt && Number.isFinite(parsedPaidAt.getTime()) ? parsedPaidAt : new Date();
  const runner = executor ?? db;

  // Conditional update: only the first caller to flip the row wins. Provider retries
  // and concurrent IPN/callback deliveries get zero rows back and stop here, so
  // notifications and settlements can never run twice for one invoice.
  const transitioned = await runner
    .update(schema.rentPayments)
    .set({
      status: 'paid',
      paidAt,
      amountPaid: sql`${schema.rentPayments.amount}`,
      paymentProvider: provider,
      providerReference,
      paymentMetadata: sql`coalesce(${schema.rentPayments.paymentMetadata}, '{}'::jsonb) || ${JSON.stringify(metadata ?? {})}::jsonb`,
    })
    .where(and(eq(schema.rentPayments.id, payment.id), ne(schema.rentPayments.status, 'paid')))
    .returning({id: schema.rentPayments.id});

  if (transitioned.length === 0) return false;

  // If this invoice includes a move-in security deposit, automatically flip the lease deposit to 'held'.
  const depositPortion = Number(payment.depositPortion ?? 0);
  if (payment.invoiceType === 'move_in' || payment.invoiceType === 'deposit' || depositPortion > 0) {
    await markLeaseDepositHeld({
      leaseId: payment.leaseId ?? null,
      propertyId: payment.propertyId,
      depositAmount: depositPortion > 0 ? depositPortion : undefined,
      paymentMethod: provider,
      paymentReference: providerReference ?? null,
    }).catch((err) => {
      console.error('[Deposit Sync Error] Failed to mark lease deposit held:', err);
      Sentry.captureException(err);
    });
  }

  // Awaited (not fire-and-forget): serverless runtimes may freeze the function as soon
  // as the response is sent. Failures are still swallowed so they never fail the payment.
  await notifyRentPaymentSuccess({payment, tenant, landlord, property, providerReference}).catch((err) => {
    console.error('[Notification Error] Failed to send payment notifications:', err);
    Sentry.captureException(err);
  });
  return true;
};

export const getTenantProfileForPayment = async (payment: RentPaymentRecord) => {
  const tenantId = String(payment.tenantId);
  const columns = {uid: true, email: true, displayName: true, phone: true, platformId: true} as const;
  const tenant = tenantId.includes('@')
    ? await db.query.users.findFirst({where: sql`lower(${schema.users.email}) = ${tenantId.toLowerCase()}`, columns})
    : await db.query.users.findFirst({where: eq(schema.users.uid, tenantId), columns});
  return (tenant as unknown as UserProfileRecord) ?? null;
};

export const createStripeCheckout = asyncHandler(async (req, res) => {
  if (process.env.RENT_PLATFORM_CHECKOUT_ENABLED !== 'true') {
    res.status(410).json({error: 'Online rent checkout is turned off. Pay your landlord directly via M-Pesa or bank.'});
    return;
  }
  if (!stripe) {
    res.status(503).json({error: 'Stripe is not configured'});
    return;
  }

  const {rentPaymentId, successUrl, cancelUrl} = getValidatedBody<z.infer<typeof stripeCheckoutSchema>>(req);
  assertAllowedRedirectUrl(successUrl, allowedRedirectOrigins);
  assertAllowedRedirectUrl(cancelUrl, allowedRedirectOrigins);
  const {payment, landlord, property} = await fetchPaymentContext(rentPaymentId, req.profile);

  if (!landlord.stripeAccountId) {
    res.status(422).json({
      error: 'The landlord does not have a Stripe Connect account configured.',
    });
    return;
  }

  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    success_url: successUrl || `${appBaseUrl}/?rent_payment=success&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: cancelUrl || `${appBaseUrl}/?rent_payment=cancelled`,
    customer_email: req.profile?.email,
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: (process.env.STRIPE_CURRENCY || 'kes').toLowerCase(),
          unit_amount: amountInMinorUnits(invoiceBalance(payment), process.env.STRIPE_CURRENCY || 'kes'),
          product_data: {
            name: `Rent payment${property?.title ? ` - ${property.title}` : ''}`,
            description: `MyBoma rent payment ${payment.id}`,
          },
        },
      },
    ],
    metadata: {
      rentPaymentId: payment.id,
      tenantUserId: req.profile?.uid || '',
      landlordUserId: landlord.uid,
      clientKind: req.clientKind || 'web',
    },
    payment_intent_data: {
      metadata: {
        rentPaymentId: payment.id,
        landlordUserId: landlord.uid,
      },
      transfer_data: {
        destination: landlord.stripeAccountId,
      },
    },
  });

  await recordPaymentAttempt({rentPaymentId: payment.id, provider: 'stripe', providerReference: session.id, amount: invoiceBalance(payment)});
  await updateRentPayment(
    payment.id,
    {
      paymentProvider: 'stripe',
      providerCheckoutRequestId: session.id,
      paymentMetadata: {
        checkoutSessionId: session.id,
        clientKind: req.clientKind,
      },
    },
    {},
  ).catch((error) => {
    Sentry.captureException(error);
  });

  res.json({
    checkoutUrl: session.url,
    checkoutSessionId: session.id,
  });
});

export const fulfillStripeCheckout = async (sessionId: string) => {
  if (!stripe) throw new Error('Stripe is not configured');

  const session = await stripe.checkout.sessions.retrieve(sessionId);
  if (session.payment_status !== 'paid' && session.payment_status !== 'no_payment_required') {
    return;
  }

  const expectedCurrency = (process.env.STRIPE_CURRENCY || 'kes').toLowerCase();
  const sessionCurrency = String(session.currency || '').toLowerCase();
  const subscriptionPaymentId = session.metadata?.subscriptionPaymentId;
  if (subscriptionPaymentId) {
    const subRow = await db.query.landlordSubscriptionPayments.findFirst({
      where: eq(schema.landlordSubscriptionPayments.id, subscriptionPaymentId),
      columns: {id: true, landlordId: true, plan: true, amount: true, status: true},
    });

    if (!subRow || subRow.status === 'confirmed') return;

    const expectedMinor = amountInMinorUnits(subRow.amount, expectedCurrency);
    if (
      (sessionCurrency && sessionCurrency !== expectedCurrency) ||
      typeof session.amount_total !== 'number' ||
      session.amount_total < expectedMinor
    ) {
      Sentry.captureMessage(`Stripe subscription amount/currency mismatch for ${subRow.id}: got ${session.amount_total} ${sessionCurrency}, expected >= ${expectedMinor} ${expectedCurrency}`);
      return;
    }

    const landlord = await db.query.users.findFirst({
      where: eq(schema.users.uid, subRow.landlordId),
      columns: {uid: true, email: true, displayName: true},
    });

    if (!landlord) throw new Error('Landlord profile not found for subscription payment');

    await activateSubscriptionPayment(
      {sendEmail, insertNotification},
      {
        subscriptionPaymentId: subRow.id,
        planKey: subRow.plan,
        landlordId: subRow.landlordId,
        landlordEmail: landlord.email,
        landlordName: landlord.displayName || landlord.email,
        amount: Number(subRow.amount),
        paymentChannel: 'Card (Stripe)',
        paymentReference:
          typeof session.payment_intent === 'string' ? session.payment_intent : session.id,
      },
    );
    return;
  }

  const rentPaymentId = session.metadata?.rentPaymentId;
  if (!rentPaymentId) throw new Error(`Stripe session ${sessionId} missing rentPaymentId metadata`);

  // fetchPaymentContext throws 409 for paid invoices; a webhook retry for an already
  // fulfilled session must be acknowledged, not errored (Stripe would keep retrying).
  const current = await db.query.rentPayments.findFirst({
    where: eq(schema.rentPayments.id, rentPaymentId),
    columns: {status: true},
  });
  if (!current || current.status === 'paid') return;

  const {payment, landlord, property} = await fetchPaymentContext(rentPaymentId);
  const expectedRentMinor = amountInMinorUnits(invoiceBalance(payment), expectedCurrency);
  if (
    (sessionCurrency && sessionCurrency !== expectedCurrency) ||
    typeof session.amount_total !== 'number' ||
    session.amount_total < expectedRentMinor
  ) {
    Sentry.captureMessage(`Stripe rent amount/currency mismatch for ${payment.id}: got ${session.amount_total} ${sessionCurrency}, expected >= ${expectedRentMinor} ${expectedCurrency}`);
    await markPaymentAttempt(session.id, 'failed');
    return;
  }

  const tenant = await getTenantProfileForPayment(payment);
  await markPaymentAttempt(session.id, 'succeeded');
  await markRentPaid({
    payment,
    tenant,
    landlord,
    property,
    provider: 'stripe',
    providerReference: typeof session.payment_intent === 'string' ? session.payment_intent : session.id,
    metadata: {
      checkoutSessionId: session.id,
      paymentIntent: session.payment_intent,
      amountTotal: session.amount_total,
      currency: session.currency,
    },
  });
};

export type PesapalSubmitOrderResponse = {
  order_tracking_id?: string;
  merchant_reference?: string;
  redirect_url?: string;
  error?: {message?: string} | number | null;
  message?: string;
  status?: string;
};

export type PesapalTransactionStatus = {
  payment_method?: string;
  amount?: number;
  created_date?: string;
  confirmation_code?: string;
  payment_status_description?: string;
  description?: string;
  message?: string;
  payment_account?: string;
  status_code?: number | string;
  merchant_reference?: string;
  currency?: string;
  error?: {message?: string; code?: string | null} | null;
  status?: string;
};

export const trimTrailingSlash = (value: string) => value.replace(/\/+$/, '');

const isPlaceholderEnv = (value?: string | null) => {
  const v = (value || '').trim();
  return !v || /^your[-_]/i.test(v) || v.includes('your-domain.com');
};

let pesapalIpnCache: {url: string; ipnId: string} | null = null;

export const pesapalBaseUrl = () =>
  process.env.PESAPAL_ENV === 'production'
    ? 'https://pay.pesapal.com/v3'
    : 'https://cybqa.pesapal.com/pesapalv3';

export const getPesapalCallbackUrl = () =>
  canonicalCallbackUrl(process.env.PESAPAL_CALLBACK_URL, '/api/payments/pesapal/callback');

export const getPesapalIpnUrl = () =>
  canonicalCallbackUrl(process.env.PESAPAL_IPN_URL, '/api/webhooks/pesapal/ipn');

export const getPesapalAccessToken = async () => {
  const key = process.env.PESAPAL_CONSUMER_KEY;
  const secret = process.env.PESAPAL_CONSUMER_SECRET;
  if (!key || !secret) throw new Error('Pesapal consumer credentials are not configured.');

  if (pesapalTokenCache && pesapalTokenCache.expiresAt > Date.now() + 30_000) {
    return pesapalTokenCache.token;
  }

  const response = await fetch(`${pesapalBaseUrl()}/api/Auth/RequestToken`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      consumer_key: key,
      consumer_secret: secret,
    }),
  });

  const body = (await response.json().catch(() => ({}))) as {token?: string; message?: string; error?: {message?: string}};
  if (!response.ok || !body.token) {
    console.error('[Pesapal Auth Failed]', {status: response.status, body});
    throw new Error(body.error?.message || body.message || `Pesapal authentication failed with status ${response.status}`);
  }

  pesapalTokenCache = {
    token: body.token,
    expiresAt: Date.now() + 4 * 60 * 1000,
  };

  return body.token;
};

export const pesapalApiFetch = async <T>(path: string, init: RequestInit = {}) => {
  const token = await getPesapalAccessToken();
  const response = await fetch(`${pesapalBaseUrl()}${path}`, {
    ...init,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(init.headers || {}),
    },
  });

  const body = (await response.json().catch(() => ({}))) as T & {
    error?: {message?: string} | number | null;
    message?: string;
  };
  const errorMessage =
    typeof body.error === 'object' && body.error ? body.error.message : undefined;

  if (!response.ok || errorMessage) {
    throw new Error(errorMessage || body.message || `Pesapal request failed with status ${response.status}`);
  }

  return body as T;
};

export const getPesapalNotificationId = async () => {
  const ipnUrl = getPesapalIpnUrl();
  if (pesapalIpnCache && pesapalIpnCache.url === ipnUrl) {
    return pesapalIpnCache.ipnId;
  }

  const registered = await pesapalApiFetch<Array<{url?: string; ipn_id?: string; ipn_status?: number}>>('/api/URLSetup/GetIpnList');
  const list = Array.isArray(registered) ? registered : [];

  // Only honour PESAPAL_NOTIFICATION_ID from env if it actually belongs to the active
  // canonical IPN URL (prevents stale IDs from old domains like myboma.kelseysaul.dev
  // from hijacking callbacks and IPN deliveries after a domain move).
  const envId = !isPlaceholderEnv(process.env.PESAPAL_NOTIFICATION_ID)
    ? process.env.PESAPAL_NOTIFICATION_ID!.trim()
    : null;
  if (envId) {
    const matchedEnv = list.find((item) => item.ipn_id === envId);
    if (matchedEnv && matchedEnv.url === ipnUrl) {
      pesapalIpnCache = {url: ipnUrl, ipnId: envId};
      return envId;
    }
  }

  const exactActive = list.find((item) => item.url === ipnUrl && item.ipn_id && item.ipn_status === 1);
  const exactAny = list.find((item) => item.url === ipnUrl && item.ipn_id);
  const existing = exactActive ?? exactAny;
  if (existing?.ipn_id) {
    pesapalIpnCache = {url: ipnUrl, ipnId: existing.ipn_id};
    return existing.ipn_id;
  }

  // Pesapal production refuses to register non-HTTPS localhost URLs; reuse an existing active
  // IPN during local development so checkout redirection can still be verified end-to-end.
  const isLocalUrl = /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(ipnUrl);
  if (isLocalUrl) {
    const activeFallback =
      list.find((item) => item.ipn_id && item.ipn_status === 1 && item.url?.includes('/api/webhooks/pesapal/ipn')) ??
      list.find((item) => item.ipn_id && item.ipn_status === 1);
    if (activeFallback?.ipn_id) {
      pesapalIpnCache = {url: ipnUrl, ipnId: activeFallback.ipn_id};
      return activeFallback.ipn_id;
    }
  }

  if (process.env.PESAPAL_AUTO_REGISTER_IPN === 'false') {
    throw new Error('Pesapal notification ID is not configured. Register the IPN URL and set PESAPAL_NOTIFICATION_ID.');
  }

  const notificationType = (process.env.PESAPAL_IPN_METHOD || 'GET').toUpperCase() === 'POST' ? 'POST' : 'GET';
  const created = await pesapalApiFetch<{ipn_id?: string; message?: string}>('/api/URLSetup/RegisterIPN', {
    method: 'POST',
    body: JSON.stringify({
      url: ipnUrl,
      ipn_notification_type: notificationType,
    }),
  });

  if (!created.ipn_id) {
    throw new Error(created.message || 'Pesapal IPN registration did not return an IPN ID.');
  }

  pesapalIpnCache = {url: ipnUrl, ipnId: created.ipn_id};
  return created.ipn_id;
};

export const buildPesapalReference = (prefix: 'RENT' | 'SUB', id: string) => {
  const compactId = id.replace(/[^A-Za-z0-9]/g, '').slice(0, 24).toUpperCase();
  const stamp = Date.now().toString(36).toUpperCase();
  return `${prefix}-${compactId}-${stamp}`.slice(0, 50);
};

export const splitCustomerName = (name?: string | null, email?: string | null) => {
  const fallback = email?.split('@')[0] || 'MyBoma';
  const parts = sanitizeString(name || '').split(/\s+/).filter(Boolean);
  if (parts.length === 0) return {firstName: fallback, lastName: 'Customer'};
  if (parts.length === 1) return {firstName: parts[0], lastName: fallback};
  return {firstName: parts[0], lastName: parts.slice(1).join(' ')};
};

export const buildPesapalBillingAddress = (customer: UserProfileRecord | null | undefined) => {
  const email = customer?.email || 'payments@myboma.app';
  const {firstName, lastName} = splitCustomerName(customer?.displayName, email);
  return {
    email_address: email,
    phone_number: String(customer?.phone || '').replace(/[^\d+]/g, ''),
    country_code: process.env.PESAPAL_COUNTRY_CODE || 'KE',
    first_name: firstName,
    middle_name: '',
    last_name: lastName,
    line_1: 'MyBoma',
    line_2: '',
    city: '',
    state: '',
    postal_code: '',
    zip_code: '',
  };
};

export const submitPesapalOrder = async (input: {
  merchantReference: string;
  amount: number | string;
  description: string;
  customer?: UserProfileRecord | null;
  cancellationUrl?: string;
}) => {
  const notificationId = await getPesapalNotificationId();
  const body = await pesapalApiFetch<PesapalSubmitOrderResponse>('/api/Transactions/SubmitOrderRequest', {
    method: 'POST',
    body: JSON.stringify({
      id: input.merchantReference,
      currency: (process.env.PESAPAL_CURRENCY || 'KES').toUpperCase(),
      amount: Number(input.amount),
      description: sanitizeString(input.description).slice(0, 100),
      redirect_mode: 'TOP_WINDOW',
      callback_url: getPesapalCallbackUrl(),
      cancellation_url: input.cancellationUrl,
      notification_id: notificationId,
      branch: process.env.PESAPAL_BRANCH || 'MyBoma',
      billing_address: buildPesapalBillingAddress(input.customer),
    }),
  });

  if (!body.order_tracking_id || !body.redirect_url) {
    throw new Error(body.message || 'Pesapal did not return a payment redirect URL.');
  }

  return body;
};

export const getPesapalTransactionStatus = async (orderTrackingId: string) =>
  pesapalApiFetch<PesapalTransactionStatus>(
    `/api/Transactions/GetTransactionStatus?orderTrackingId=${encodeURIComponent(orderTrackingId)}`,
  );

export const findSubscriptionPaymentByPesapalReference = async (
  orderTrackingId: string,
  merchantReference?: string,
) => {
  const columns = {
    id: true,
    landlordId: true,
    plan: true,
    amount: true,
    status: true,
    paymentReference: true,
    providerCheckoutRequestId: true,
  } as const;
  const byCheckoutId = await db.query.landlordSubscriptionPayments.findFirst({
    where: eq(schema.landlordSubscriptionPayments.providerCheckoutRequestId, orderTrackingId),
    columns,
  });
  if (byCheckoutId || !merchantReference) return byCheckoutId ?? null;

  const byMerchantRef = await db.query.landlordSubscriptionPayments.findFirst({
    where: eq(schema.landlordSubscriptionPayments.paymentReference, merchantReference),
    columns,
  });
  return byMerchantRef ?? null;
};

export const findRentPaymentByPesapalReference = (orderTrackingId: string, merchantReference?: string) =>
  findRentPaymentByProviderReference(orderTrackingId, merchantReference);

export const pesapalStatusFlags = (status: PesapalTransactionStatus) => {
  const statusCode = Number(status.status_code);
  const statusDescription = String(status.payment_status_description || '').toUpperCase();
  return {
    completed: statusCode === 1 || statusDescription === 'COMPLETED',
    rejected: [0, 2, 3].includes(statusCode) || ['INVALID', 'FAILED', 'REVERSED'].includes(statusDescription),
    statusDescription,
  };
};

export const processPesapalTransaction = async (orderTrackingId: string, _untrustedMerchantReference?: string) => {
  const status = await getPesapalTransactionStatus(orderTrackingId);
  // Security (CRIT-01): NEVER trust caller-supplied OrderMerchantReference ahead of Pesapal's
  // server-verified status.merchant_reference.
  const verifiedMerchantReference = status.merchant_reference?.trim() || undefined;
  const {completed, rejected, statusDescription} = pesapalStatusFlags(status);
  const providerReference = status.confirmation_code || orderTrackingId;
  const expectedCurrency = (process.env.PESAPAL_CURRENCY || 'KES').toUpperCase();
  const statusCurrency = String(status.currency || '').trim().toUpperCase();
  const currencyMatches = !statusCurrency || statusCurrency === expectedCurrency;

  const subPayment = await findSubscriptionPaymentByPesapalReference(
    orderTrackingId,
    verifiedMerchantReference,
  );

  if (subPayment) {
    const refMatches =
      subPayment.providerCheckoutRequestId === orderTrackingId ||
      (Boolean(verifiedMerchantReference) && verifiedMerchantReference === subPayment.paymentReference);
    if (!refMatches) {
      Sentry.captureMessage(`Pesapal subscription reference mismatch for ${subPayment.id}: tracking=${orderTrackingId}`);
      return {kind: 'subscription' as const, completed: false, rejected: false, status};
    }

    if (completed && subPayment.status !== 'confirmed') {
      const paidAmount = Number(status.amount);
      const expectedAmount = Number(subPayment.amount);
      if (!Number.isFinite(paidAmount) || paidAmount + 0.5 < expectedAmount || !currencyMatches) {
        Sentry.captureMessage(
          `Pesapal subscription amount/currency mismatch for ${subPayment.id}: paid=${status.amount} ${statusCurrency}, expected=${expectedAmount} ${expectedCurrency}`,
        );
        return {kind: 'subscription' as const, completed: false, rejected: false, status};
      }

      const landlord = await db.query.users.findFirst({
        where: eq(schema.users.uid, subPayment.landlordId),
        columns: {uid: true, email: true, displayName: true},
      });
      if (!landlord) throw new Error('Landlord profile not found for subscription payment');

      await activateSubscriptionPayment(
        {sendEmail, insertNotification},
        {
          subscriptionPaymentId: subPayment.id,
          planKey: subPayment.plan,
          landlordId: subPayment.landlordId,
          landlordEmail: landlord.email,
          landlordName: landlord.displayName || landlord.email,
          amount: Number(subPayment.amount),
          paymentChannel: 'Pesapal',
          paymentReference: providerReference,
        },
      );
    } else if (rejected && subPayment.status !== 'confirmed') {
      await db
        .update(schema.landlordSubscriptionPayments)
        .set({
          status: 'rejected',
          paymentProvider: 'pesapal',
          paymentReference: status.description || statusDescription || 'failed',
        })
        .where(and(eq(schema.landlordSubscriptionPayments.id, subPayment.id), ne(schema.landlordSubscriptionPayments.status, 'confirmed')));
    }

    return {kind: 'subscription' as const, completed, rejected, status};
  }

  const payment = await findRentPaymentByPesapalReference(orderTrackingId, verifiedMerchantReference);
  if (!payment) return {kind: 'unknown' as const, completed, rejected, status};

  const rentPayment = payment as RentPaymentRecord;
  const paidAmount = Number(status.amount);
  // Fails closed: a status response without a matching currency or amount is treated as a mismatch.
  const amountCovered = Number.isFinite(paidAmount) && paidAmount + 0.5 >= invoiceBalance(rentPayment) && currencyMatches;
  if (completed && rentPayment.status !== 'paid' && !amountCovered) {
    Sentry.captureMessage(`Pesapal amount/currency mismatch ${status.amount} ${statusCurrency} below invoice ${rentPayment.amount} for ${rentPayment.id}`);
    await updateRentPayment(rentPayment.id, {
      paymentMetadata: {orderTrackingId, flagged: 'amount_mismatch', paidAmount: status.amount, currency: statusCurrency},
    });
    return {kind: 'rent' as const, completed: false, rejected: false, status};
  }
  if (completed && rentPayment.status !== 'paid') {
    const {landlord, property} = await fetchPaymentContext(rentPayment.id);
    const tenant = await getTenantProfileForPayment(rentPayment);
    await markPaymentAttempt(orderTrackingId, 'succeeded');
    await markRentPaid({
      payment: rentPayment,
      tenant,
      landlord,
      property,
      provider: 'pesapal',
      providerReference,
      metadata: {
        orderTrackingId,
        merchantReference: verifiedMerchantReference,
        paymentMethod: status.payment_method,
        paymentAccount: status.payment_account,
        statusCode: status.status_code,
        statusDescription: status.payment_status_description,
      },
    });
  } else if (rejected && rentPayment.status !== 'paid') {
    await markPaymentAttempt(orderTrackingId, 'failed');
    await updateRentPayment(
      rentPayment.id,
      {
        paymentProvider: 'pesapal',
        providerReference,
        paymentMetadata: {
          orderTrackingId,
          merchantReference: verifiedMerchantReference,
          statusCode: status.status_code,
          statusDescription: status.payment_status_description,
          description: status.description,
        },
      },
      {},
    ).catch((updateError) => {
      Sentry.captureException(updateError);
    });
  }

  return {kind: 'rent' as const, completed, rejected, status};
};

export const notificationParam = (source: Record<string, unknown>, name: string) => {
  const value = source[name] ?? source[name.charAt(0).toLowerCase() + name.slice(1)];
  if (Array.isArray(value)) return notificationParam({value: value[0]}, 'value');
  return value == null ? '' : String(value);
};

export const pesapalNotificationFromRequest = (req: Request) => {
  const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
  const query = req.query as Record<string, unknown>;
  const source = {...query, ...body};
  return {
    orderTrackingId: notificationParam(source, 'OrderTrackingId'),
    orderMerchantReference: notificationParam(source, 'OrderMerchantReference'),
    orderNotificationType: notificationParam(source, 'OrderNotificationType') || 'IPNCHANGE',
  };
};

export const handlePesapalIpn = asyncHandler(async (req, res) => {
  const notification = pesapalNotificationFromRequest(req);
  if (!notification.orderTrackingId) {
    res.status(400).json({
      orderNotificationType: notification.orderNotificationType,
      orderTrackingId: notification.orderTrackingId,
      orderMerchantReference: notification.orderMerchantReference,
      status: 500,
    });
    return;
  }

  try {
    await processPesapalTransaction(notification.orderTrackingId, notification.orderMerchantReference);
    res.json({
      orderNotificationType: notification.orderNotificationType,
      orderTrackingId: notification.orderTrackingId,
      orderMerchantReference: notification.orderMerchantReference,
      status: 200,
    });
  } catch (error) {
    Sentry.captureException(error);
    res.status(500).json({
      orderNotificationType: notification.orderNotificationType,
      orderTrackingId: notification.orderTrackingId,
      orderMerchantReference: notification.orderMerchantReference,
      status: 500,
    });
  }
});

export const handlePesapalCallback = asyncHandler(async (req, res) => {
  const notification = pesapalNotificationFromRequest(req);
  const params = new URLSearchParams();
  params.set('provider', 'pesapal');

  try {
    if (!notification.orderTrackingId) throw new Error('Missing Pesapal order tracking ID');

    const result = await processPesapalTransaction(notification.orderTrackingId, notification.orderMerchantReference);
    const queryKey = result.kind === 'subscription' ? 'subscription_payment' : 'rent_payment';
    params.set(queryKey, result.completed ? 'success' : result.rejected ? 'cancelled' : 'processing');
    params.set('orderTrackingId', notification.orderTrackingId);
  } catch (error) {
    Sentry.captureException(error);
    params.set('pesapal_payment', 'processing');
  }

  res.redirect(303, `${trimTrailingSlash(appBaseUrl)}/?${params.toString()}`);
});

export const createPesapalRentCheckout = asyncHandler(async (req, res) => {
  if (process.env.RENT_PLATFORM_CHECKOUT_ENABLED !== 'true') {
    res.status(410).json({error: 'Online rent checkout is turned off. Pay your landlord directly via M-Pesa or bank.'});
    return;
  }
  const {rentPaymentId, cancelUrl} = getValidatedBody<z.infer<typeof pesapalCheckoutSchema>>(req);
  assertAllowedRedirectUrl(cancelUrl, allowedRedirectOrigins);
  const {payment, property} = await fetchPaymentContext(rentPaymentId, req.profile);
  const merchantReference = buildPesapalReference('RENT', payment.id);

  const order = await submitPesapalOrder({
    merchantReference,
    amount: invoiceBalance(payment),
    description: `Rent payment${property?.title ? ` for ${property.title}` : ''}`,
    customer: req.profile,
    cancellationUrl: cancelUrl || `${trimTrailingSlash(appBaseUrl)}/?rent_payment=cancelled&provider=pesapal`,
  });

  await recordPaymentAttempt({
    rentPaymentId: payment.id,
    provider: 'pesapal',
    providerReference: order.order_tracking_id,
    merchantReference: order.merchant_reference || merchantReference,
    amount: invoiceBalance(payment),
  });
  await updateRentPayment(
    payment.id,
    {
      paymentProvider: 'pesapal',
      providerCheckoutRequestId: order.order_tracking_id,
      providerMerchantRequestId: order.merchant_reference || merchantReference,
      paymentMetadata: {
        clientKind: req.clientKind,
        redirectUrl: order.redirect_url,
      },
    },
    {},
  ).catch((error) => {
    Sentry.captureException(error);
  });

  res.json({
    status: 'redirect',
    checkoutUrl: order.redirect_url,
    orderTrackingId: order.order_tracking_id,
  });
});

export const normalizeSafaricomPhone = (phone: string) => {
  const digits = phone.replace(/\D/g, '');
  let normalized = digits;
  if (digits.startsWith('0') && digits.length === 10) normalized = `254${digits.slice(1)}`;
  else if (digits.length === 9 && (digits.startsWith('7') || digits.startsWith('1'))) normalized = `254${digits}`;
  return /^254[17]\d{8}$/.test(normalized) ? normalized : '';
};

export const mpesaBaseUrl = () =>
  process.env.MPESA_ENV === 'production' ? 'https://api.safaricom.co.ke' : 'https://sandbox.safaricom.co.ke';

let mpesaTokenCache: {token: string; expiresAt: number} | null = null;

/** Daraja requires the callback secret in the URL itself (Safaricom cannot send custom headers). */
export const mpesaCallbackUrlWithSecret = (callbackUrl: string, dedicatedSecret?: string) => {
  const secret = dedicatedSecret || process.env.MPESA_CALLBACK_SECRET;
  if (!secret) return callbackUrl;
  const url = new URL(callbackUrl);
  if (!url.searchParams.has('secret')) url.searchParams.set('secret', secret);
  return url.toString();
};

export const getMpesaAccessToken = async () => {
  const key = process.env.MPESA_CONSUMER_KEY;
  const secret = process.env.MPESA_CONSUMER_SECRET;
  if (!key || !secret) throw new Error('M-Pesa consumer credentials are not configured.');
  if (mpesaTokenCache && mpesaTokenCache.expiresAt > Date.now()) return mpesaTokenCache.token;

  const auth = Buffer.from(`${key}:${secret}`).toString('base64');
  const response = await fetch(`${mpesaBaseUrl()}/oauth/v1/generate?grant_type=client_credentials`, {
    headers: {
      Authorization: `Basic ${auth}`,
    },
  });

  if (!response.ok) {
    throw new Error(`M-Pesa OAuth failed with status ${response.status}`);
  }

  const data = (await response.json()) as {access_token?: string; expires_in?: string | number};
  if (!data.access_token) throw new Error('M-Pesa OAuth response did not include access_token.');
  // Tokens live ~3600s; refresh a minute early.
  const ttlSeconds = Number(data.expires_in) || 3599;
  mpesaTokenCache = {token: data.access_token, expiresAt: Date.now() + (ttlSeconds - 60) * 1000};
  return data.access_token;
};

/** Safaricom Daraja expects East Africa Time (UTC+3, Africa/Nairobi) regardless of server host TZ. */
export const mpesaTimestamp = (now = new Date()) => {
  const nairobi = new Date(now.getTime() + 3 * 60 * 60 * 1000);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${nairobi.getUTCFullYear()}${pad(nairobi.getUTCMonth() + 1)}${pad(nairobi.getUTCDate())}${pad(
    nairobi.getUTCHours(),
  )}${pad(nairobi.getUTCMinutes())}${pad(nairobi.getUTCSeconds())}`;
};

const stkCallbackBase = () => {
  if (process.env.MPESA_CALLBACK_URL) {
    try {
      return new URL(canonicalCallbackUrl(process.env.MPESA_CALLBACK_URL, '/api/webhooks/mpesa/stk')).origin;
    } catch {
      // fall through
    }
  }
  return (process.env.PUBLIC_API_BASE_URL || appBaseUrl).replace(/\/+$/, '');
};

export const initiateMpesaRent = asyncHandler(async (req, res) => {
  const callbackOrigin = stkCallbackBase();
  if (!callbackOrigin) {
    res.status(503).json({error: 'M-Pesa STK Push is not configured'});
    return;
  }

  const {rentPaymentId, phone} = getValidatedBody<z.infer<typeof mpesaRentSchema>>(req);
  const {payment} = await fetchPaymentContext(rentPaymentId, req.profile);

  // Rent always goes straight to the landlord: the prompt is sent with the landlord's own
  // Daraja keys to their own Till / Paybill. MyBoma's shortcode and global secret are never used.
  const recipient = await resolveRentRecipient(payment.landlordId);
  const credentials = recipient ? await getLandlordMpesaCredentials(recipient.uid) : null;
  const tillNumber = recipient?.mpesaAccountType === 'till' ? recipient.mpesaTillNumber?.trim() : '';
  const paybillNumber = recipient?.mpesaAccountType === 'paybill' ? recipient.mpesaPaybillNumber?.trim() : '';
  if (!credentials || (!tillNumber && !paybillNumber)) {
    res.status(409).json({
      error: 'Your landlord has not turned on M-Pesa prompts yet. Pay to their Till or Paybill directly and submit your M-Pesa code.',
    });
    return;
  }

  const payerPhone = normalizeSafaricomPhone(phone || req.profile?.phone || '');
  if (!payerPhone) {
    res.status(400).json({error: 'Enter a valid Kenyan Safaricom number (e.g. 0712 345 678) for M-Pesa prompts.'});
    return;
  }

  // Atomically claim a 2-minute lockout BEFORE calling Daraja so simultaneous taps cannot push
  // duplicate PIN prompts to the tenant's phone.
  const lockCutoffIso = new Date(Date.now() - 120_000).toISOString();
  const lockNowIso = new Date().toISOString();
  const claimedLock = await db
    .update(schema.rentPayments)
    .set({
      paymentMetadata: sql`coalesce(${schema.rentPayments.paymentMetadata}, '{}'::jsonb) || ${JSON.stringify({stkInitiatedAt: lockNowIso})}::jsonb`,
    })
    .where(
      and(
        eq(schema.rentPayments.id, payment.id),
        ne(schema.rentPayments.status, 'paid'),
        sql`coalesce(${schema.rentPayments.paymentMetadata} ->> 'stkInitiatedAt', '') < ${lockCutoffIso}`,
      ),
    )
    .returning({id: schema.rentPayments.id});
  if (claimedLock.length === 0) {
    res.status(409).json({error: 'An M-Pesa prompt was already sent for this invoice. Check your phone or try again in 2 minutes.'});
    return;
  }

  // Security (CRIT-02): Per-landlord callback token ensures landlord Daraja logs never see
  // MyBoma's global MPESA_CALLBACK_SECRET.
  const landlordStkToken = await ensureLandlordStkToken(recipient!.uid);
  const landlordCallbackUrl = `${callbackOrigin}/api/webhooks/mpesa/rent-stk/${landlordStkToken}`;

  // Safaricom's sandbox shortcode only accepts Paybill requests ("Invalid TransactionType" for
  // Buy Goods), so sandbox testing of a Till sends a Paybill prompt to the test shortcode.
  const sandbox = process.env.MPESA_ENV !== 'production';
  const useBuyGoods = Boolean(tillNumber) && !sandbox;
  const partyB = sandbox ? credentials.shortcode : tillNumber || paybillNumber;

  let response: globalThis.Response;
  let body: {
    ResponseCode?: string;
    ResponseDescription?: string;
    CustomerMessage?: string;
    MerchantRequestID?: string;
    CheckoutRequestID?: string;
    errorMessage?: string;
  };
  try {
    const accessToken = await getDarajaAccessToken(credentials.consumerKey, credentials.consumerSecret);
    const timestamp = mpesaTimestamp();
    const password = Buffer.from(`${credentials.shortcode}${credentials.passkey}${timestamp}`).toString('base64');

    response = await fetch(`${mpesaBaseUrl()}/mpesa/stkpush/v1/processrequest`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        // For a Till, BusinessShortCode is the store (head office) number the passkey belongs to
        // and PartyB is the Till that receives the money. For a Paybill both are the Paybill.
        BusinessShortCode: credentials.shortcode,
        Password: password,
        Timestamp: timestamp,
        TransactionType: useBuyGoods ? 'CustomerBuyGoodsOnline' : 'CustomerPayBillOnline',
        // Only what is still owed: part payments and earlier receipts reduce the prompt.
        Amount: amountInKes(invoiceBalance(payment)),
        PartyA: payerPhone,
        PartyB: partyB,
        PhoneNumber: payerPhone,
        CallBackURL: landlordCallbackUrl,
        AccountReference: (tillNumber ? `RENT-${payment.id.slice(0, 8)}` : recipient?.mpesaPaybillAccount || `RENT-${payment.id.slice(0, 8)}`).slice(0, 12),
        TransactionDesc: 'Rent payment',
      }),
    });
    body = (await response.json()) as typeof body;
  } catch (err) {
    // Release lockout on network failure so tenant can retry immediately.
    await updateRentPayment(payment.id, {paymentMetadata: {stkInitiatedAt: null}}).catch(() => {});
    throw err;
  }

  if (!response.ok || body.ResponseCode !== '0') {
    await updateRentPayment(payment.id, {paymentMetadata: {stkInitiatedAt: null}}).catch(() => {});
    // Safaricom's reason (never secrets) so failures are diagnosable from the host logs.
    console.warn('[M-Pesa] Rent STK rejected', {
      status: response.status,
      code: (body as {errorCode?: string}).errorCode ?? body.ResponseCode,
      reason: body.errorMessage || body.ResponseDescription,
      environment: sandbox ? 'sandbox' : 'production',
      transactionType: useBuyGoods ? 'CustomerBuyGoodsOnline' : 'CustomerPayBillOnline',
      rentPaymentId: payment.id,
    });
    res.status(502).json({
      error: `M-Pesa prompt failed: ${body.errorMessage || body.ResponseDescription || 'request was not accepted'}`,
      message: body.errorMessage || body.ResponseDescription || 'Payment request was not accepted',
    });
    return;
  }

  await recordPaymentAttempt({
    rentPaymentId: payment.id,
    provider: 'mpesa',
    providerReference: body.CheckoutRequestID,
    merchantReference: body.MerchantRequestID,
    amount: invoiceBalance(payment),
  });
  await updateRentPayment(
    payment.id,
    {
      paymentProvider: 'mpesa',
      providerCheckoutRequestId: body.CheckoutRequestID,
      providerMerchantRequestId: body.MerchantRequestID,
      paymentMetadata: {
        payerPhone,
        clientKind: req.clientKind,
        customerMessage: body.CustomerMessage,
        stkInitiatedAt: lockNowIso,
        paidTo: sandbox ? `sandbox:${partyB}` : tillNumber ? `till:${tillNumber}` : `paybill:${paybillNumber}`,
      },
    },
    {},
  ).catch((error) => {
    Sentry.captureException(error);
  });

  res.json({
    status: 'initiated',
    checkoutRequestId: body.CheckoutRequestID,
    customerMessage: body.CustomerMessage,
  });
});

export const callbackMetadataValue = (items: Array<{Name: string; Value?: string | number}> | undefined, name: string) =>
  items?.find((item) => item.Name === name)?.Value;

const hashStkToken = (token: string) => createHash('sha256').update(token).digest('hex');

const processRentStkCallback = async (
  callback: z.infer<typeof mpesaCallbackSchema>['Body']['stkCallback'],
  expectedRecipientUid?: string,
) => {
  const checkoutRequestId = callback.CheckoutRequestID;
  const metadataItems = callback.CallbackMetadata?.Item;
  const receiptNumber = callbackMetadataValue(metadataItems, 'MpesaReceiptNumber');

  const payment = await findRentPaymentByProviderReference(checkoutRequestId);
  if (!payment) return;

  // Enforce per-landlord scope when called via /api/webhooks/mpesa/rent-stk/:token
  if (expectedRecipientUid) {
    const recipient = await resolveRentRecipient(payment.landlordId);
    const allowedOwner = payment.landlordId === expectedRecipientUid || recipient?.uid === expectedRecipientUid;
    if (!allowedOwner) {
      Sentry.captureMessage(`M-Pesa rent STK token mismatch: tokenOwner=${expectedRecipientUid}, paymentLandlord=${payment.landlordId}`);
      return;
    }
  }

  await markPaymentAttempt(checkoutRequestId, callback.ResultCode === 0 ? 'succeeded' : 'failed');
  const rentPayment = payment as unknown as RentPaymentRecord;
  if (rentPayment.status === 'paid') {
    const settledByThisAttempt = (rentPayment.paymentMetadata as Record<string, unknown> | null)?.checkoutRequestId === checkoutRequestId;
    const callbackAmount = Number(callbackMetadataValue(metadataItems, 'Amount'));
    if (callback.ResultCode === 0 && !settledByThisAttempt && Number.isFinite(callbackAmount) && callbackAmount > 0) {
      const recorded = await recordMpesaReceipt({
        landlordId: rentPayment.landlordId,
        platformId: rentPayment.platformId ?? null,
        transId: String(receiptNumber || checkoutRequestId).toUpperCase(),
        amount: callbackAmount,
        billRefNumber: `RENT-${rentPayment.id.slice(0, 8)}`,
      });
      if (recorded) {
        await recordAudit(null, 'DUPLICATE_PAYMENT_CARRIED_FORWARD', 'rentPayment', rentPayment.id, {
          checkoutRequestId,
          mpesaReceiptNumber: receiptNumber ?? null,
        });
        await reconcilePaybillTransaction(recorded, {propertyId: rentPayment.propertyId, metadata: {source: 'stk', checkoutRequestId}});
      }
    }
    return;
  }

  const callbackAmount = Number(callbackMetadataValue(metadataItems, 'Amount'));
  if (callback.ResultCode === 0 && !(Number.isFinite(callbackAmount) && callbackAmount > 0)) {
    Sentry.captureMessage(`M-Pesa callback without a usable amount for ${rentPayment.id}`);
    await updateRentPayment(rentPayment.id, {
      paymentMetadata: {checkoutRequestId, flagged: 'amount_missing', mpesaReceiptNumber: receiptNumber, stkInitiatedAt: null},
    });
  } else if (callback.ResultCode === 0) {
    const transId = String(receiptNumber || checkoutRequestId).toUpperCase();
    const recorded = await recordMpesaReceipt({
      landlordId: rentPayment.landlordId,
      platformId: rentPayment.platformId ?? null,
      transId,
      amount: callbackAmount,
      msisdn: callbackMetadataValue(metadataItems, 'PhoneNumber') ? String(callbackMetadataValue(metadataItems, 'PhoneNumber')) : null,
      billRefNumber: `RENT-${rentPayment.id.slice(0, 8)}`,
    });
    if (recorded) {
      await reconcilePaybillTransaction(recorded, {
        propertyId: rentPayment.propertyId,
        preferredInvoiceId: rentPayment.id,
        metadata: {
          source: 'stk',
          checkoutRequestId,
          merchantRequestId: callback.MerchantRequestID,
          transactionDate: callbackMetadataValue(metadataItems, 'TransactionDate'),
          phoneNumber: callbackMetadataValue(metadataItems, 'PhoneNumber'),
        },
      });
    }
  } else {
    // Clear stkInitiatedAt on cancellation (1032), timeout (1037), or failure so tenant can retry immediately.
    await updateRentPayment(
      rentPayment.id,
      {
        paymentProvider: 'mpesa',
        paymentMetadata: {
          checkoutRequestId,
          merchantRequestId: callback.MerchantRequestID,
          resultCode: callback.ResultCode,
          resultDesc: callback.ResultDesc,
          stkInitiatedAt: null,
        },
      },
      {},
    ).catch((updateError) => {
      Sentry.captureException(updateError);
    });
  }
};

/** Per-landlord rent STK callback (`/api/webhooks/mpesa/rent-stk/:token`). Never activates subscriptions. */
export const handleMpesaRentCallback = asyncHandler(async (req, res) => {
  const owner = await findLandlordByStkTokenHash(hashStkToken(String(req.params.token ?? '')));
  if (!owner) {
    res.status(404).json({ResultCode: 1, ResultDesc: 'Unknown endpoint'});
    return;
  }
  const parsed = mpesaCallbackSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ResultCode: 1, ResultDesc: 'Invalid callback'});
    return;
  }
  await processRentStkCallback(parsed.data.Body.stkCallback, owner.landlordId);
  res.json({ResultCode: 0, ResultDesc: 'Accepted'});
});

/** Platform subscription STK callback (protected by MPESA_SUBSCRIPTION_CALLBACK_SECRET / MPESA_CALLBACK_SECRET). */
export const handleMpesaCallback = asyncHandler(async (req, res) => {
  const parsed = mpesaCallbackSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ResultCode: 1, ResultDesc: 'Invalid callback'});
    return;
  }

  const callback = parsed.data.Body.stkCallback;
  const checkoutRequestId = callback.CheckoutRequestID;
  const metadataItems = callback.CallbackMetadata?.Item;
  const receiptNumber = callbackMetadataValue(metadataItems, 'MpesaReceiptNumber');

  const subPayment = await db.query.landlordSubscriptionPayments.findFirst({
    where: eq(schema.landlordSubscriptionPayments.providerCheckoutRequestId, checkoutRequestId),
    columns: {id: true, landlordId: true, plan: true, amount: true, status: true},
  });

  if (subPayment) {
    const paidAmount = Number(callbackMetadataValue(metadataItems, 'Amount'));
    const subscriptionCovered = Number.isFinite(paidAmount) && paidAmount >= amountInKes(subPayment.amount);
    if (callback.ResultCode === 0 && subPayment.status !== 'confirmed' && !subscriptionCovered) {
      Sentry.captureMessage(`M-Pesa subscription amount ${paidAmount} below ${subPayment.amount} for ${subPayment.id}`);
    } else if (callback.ResultCode === 0 && subPayment.status !== 'confirmed') {
      const knownKey =
        parseSubscriptionPlan(subPayment.plan) !== null || parseExtraUnitsPurchase(subPayment.plan) !== null;
      if (knownKey) {
        const landlord = await db.query.users.findFirst({
          where: eq(schema.users.uid, subPayment.landlordId),
          columns: {uid: true, email: true, displayName: true},
        });

        if (landlord) {
          await activateSubscriptionPayment(
            {sendEmail, insertNotification},
            {
              subscriptionPaymentId: subPayment.id,
              planKey: subPayment.plan,
              landlordId: subPayment.landlordId,
              landlordEmail: landlord.email,
              landlordName: landlord.displayName || landlord.email,
              amount: Number(subPayment.amount),
              paymentChannel: 'M-Pesa',
              paymentReference: receiptNumber ? String(receiptNumber) : checkoutRequestId,
            },
          );
        }
      }
    } else if (callback.ResultCode !== 0 && subPayment.status !== 'confirmed') {
      await db
        .update(schema.landlordSubscriptionPayments)
        .set({status: 'rejected', paymentReference: callback.ResultDesc || 'failed'})
        .where(and(eq(schema.landlordSubscriptionPayments.id, subPayment.id), ne(schema.landlordSubscriptionPayments.status, 'confirmed')));
    }

    res.json({ResultCode: 0, ResultDesc: 'Accepted'});
    return;
  }

  // Legacy in-flight rent STK callbacks (if any were issued before per-landlord tokens)
  await processRentStkCallback(callback);
  res.json({ResultCode: 0, ResultDesc: 'Accepted'});
});

export const settleMpesaToLandlord = async ({payment, landlord}: {payment: RentPaymentRecord; landlord: UserProfileRecord}) => {
  if (process.env.MPESA_ENABLE_B2C_SETTLEMENT !== 'true') return;
  if (!landlord.mpesaSettlementPhone) return;

  const shortcode = process.env.MPESA_B2C_SHORTCODE;
  const initiatorName = process.env.MPESA_B2C_INITIATOR_NAME;
  const securityCredential = process.env.MPESA_B2C_SECURITY_CREDENTIAL;
  const resultUrl = process.env.MPESA_B2C_RESULT_URL
    ? canonicalCallbackUrl(process.env.MPESA_B2C_RESULT_URL, '/api/webhooks/mpesa/b2c-result')
    : '';
  const timeoutUrl = process.env.MPESA_B2C_TIMEOUT_URL
    ? canonicalCallbackUrl(process.env.MPESA_B2C_TIMEOUT_URL, '/api/webhooks/mpesa/b2c-timeout')
    : resultUrl;

  if (!shortcode || !initiatorName || !securityCredential || !resultUrl || !timeoutUrl) {
    throw new Error('M-Pesa B2C settlement is enabled but credentials/URLs are incomplete.');
  }

  // Claim the settlement atomically so a payout can only ever be requested once per invoice.
  const claimed = await db
    .update(schema.rentPayments)
    .set({settlementStatus: 'pending'})
    .where(and(eq(schema.rentPayments.id, payment.id), isNull(schema.rentPayments.settlementStatus)))
    .returning({id: schema.rentPayments.id});
  if (claimed.length === 0) return;

  const accessToken = await getMpesaAccessToken();
  const response = await fetch(`${mpesaBaseUrl()}/mpesa/b2c/v3/paymentrequest`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      OriginatorConversationID: `rent-${payment.id}`,
      InitiatorName: initiatorName,
      SecurityCredential: securityCredential,
      CommandID: process.env.MPESA_B2C_COMMAND_ID || 'BusinessPayment',
      Amount: amountInKes(payment.amount),
      PartyA: shortcode,
      PartyB: normalizeSafaricomPhone(landlord.mpesaSettlementPhone),
      Remarks: `MyBoma rent settlement ${payment.id}`,
      QueueTimeOutURL: mpesaCallbackUrlWithSecret(timeoutUrl),
      ResultURL: mpesaCallbackUrlWithSecret(resultUrl),
      Occasion: 'Rent settlement',
    }),
  });

  const body = (await response.json()) as {ConversationID?: string; OriginatorConversationID?: string};
  await updateRentPayment(
    payment.id,
    {
      settlementStatus: response.ok ? 'initiated' : 'failed',
      settlementReference: body.ConversationID || body.OriginatorConversationID || null,
      paymentMetadata: {
        settlementResponse: body,
      },
    },
    {},
  );
};

/**
 * Daraja B2C ResultURL / QueueTimeOutURL. Without these, settlements stayed 'initiated'
 * forever and failed payouts to landlords went unnoticed.
 */
export const handleMpesaB2cResult = (kind: 'result' | 'timeout') =>
  asyncHandler(async (req, res) => {
    const result = (req.body?.Result ?? {}) as {
      ResultCode?: number | string;
      ResultDesc?: string;
      OriginatorConversationID?: string;
      ConversationID?: string;
      TransactionID?: string;
    };
    const originator = String(result.OriginatorConversationID ?? '');
    const conversationId = String(result.ConversationID ?? '');
    const paymentId = originator.startsWith('rent-') ? originator.slice(5) : null;

    const payment = paymentId && uuidSchema.safeParse(paymentId).success
      ? await db.query.rentPayments.findFirst({where: eq(schema.rentPayments.id, paymentId)})
      : conversationId
        ? await db.query.rentPayments.findFirst({where: eq(schema.rentPayments.settlementReference, conversationId)})
        : null;

    if (payment) {
      const succeeded = kind === 'result' && Number(result.ResultCode) === 0;
      await updateRentPayment(payment.id, {
        settlementStatus: succeeded ? 'settled' : 'failed',
        settledAt: succeeded ? new Date() : null,
        settlementReference: result.TransactionID || conversationId || payment.settlementReference,
        paymentMetadata: {settlementResult: {kind, code: result.ResultCode ?? null, desc: result.ResultDesc ?? null}},
      });
      if (!succeeded) {
        Sentry.captureMessage(`M-Pesa B2C settlement ${kind} failure for rent payment ${payment.id}: ${result.ResultDesc ?? 'timeout'}`);
        await recordAudit(null, 'SETTLEMENT_FAILED', 'rentPayment', payment.id, {kind, desc: result.ResultDesc ?? null});
      }
    }

    res.json({ResultCode: 0, ResultDesc: 'Accepted'});
  });

export const stripeWebhookHandler = asyncHandler(async (req, res) => {
  if (!stripe || !process.env.STRIPE_WEBHOOK_SECRET) {
    res.status(503).send('Stripe webhook is not configured');
    return;
  }

  const signature = req.headers['stripe-signature'];
  if (!signature || Array.isArray(signature)) {
    res.status(400).send('Missing Stripe signature');
    return;
  }

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(req.body as Buffer, signature, process.env.STRIPE_WEBHOOK_SECRET);
  } catch (error: any) {
    res.status(400).send(`Webhook Error: ${error.message}`);
    return;
  }

  if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
    const session = event.data.object as Stripe.Checkout.Session;
    await fulfillStripeCheckout(session.id);
  } else if (event.type === 'checkout.session.async_payment_failed') {
    const session = event.data.object as Stripe.Checkout.Session;
    await markPaymentAttempt(session.id, 'failed');
    if (session.metadata?.subscriptionPaymentId) {
      await db
        .update(schema.landlordSubscriptionPayments)
        .set({status: 'rejected', paymentReference: 'async_payment_failed'})
        .where(
          and(
            eq(schema.landlordSubscriptionPayments.id, session.metadata.subscriptionPaymentId),
            ne(schema.landlordSubscriptionPayments.status, 'confirmed'),
          ),
        );
    }
    await recordAudit(null, 'STRIPE_ASYNC_PAYMENT_FAILED', 'payment', session.id, {
      rentPaymentId: session.metadata?.rentPaymentId ?? null,
      subscriptionPaymentId: session.metadata?.subscriptionPaymentId ?? null,
    });
  } else if (event.type === 'charge.refunded' || event.type === 'charge.dispute.created') {
    const obj = event.data.object as {id?: string; payment_intent?: string | null; amount?: number; amount_refunded?: number};
    Sentry.captureMessage(`Stripe ${event.type}: ${obj.id ?? 'unknown'} (pi=${obj.payment_intent ?? 'none'})`);
    await recordAudit(null, event.type === 'charge.refunded' ? 'STRIPE_CHARGE_REFUNDED' : 'STRIPE_DISPUTE_CREATED', 'payment', obj.id ?? null, {
      paymentIntent: obj.payment_intent ?? null,
      amount: obj.amount ?? null,
      amountRefunded: obj.amount_refunded ?? null,
    });
  }

  res.json({received: true});
});

type SubscriptionCheckoutBody = {
  paymentMethod: 'stripe' | 'mpesa' | 'pesapal' | 'paystack';
  phone?: string;
  successUrl?: string;
  cancelUrl?: string;
};

export const initiateLandlordSubscriptionCheckout = asyncHandler(async (req, res) => {
  const body = getValidatedBody<z.infer<typeof landlordSubscriptionCheckoutSchema>>(req);
  const actor = req.profile!;
  if (actor.complimentary) {
    res.status(400).json({error: 'Your plan is complimentary. Contact MyBoma support to change it.'});
    return;
  }
  const plan = await getSubscriptionPlanById(body.tier);
  if (!plan || !plan.isActive || plan.monthlyPriceKes <= 0) {
    res.status(400).json({error: 'This subscription plan is not available for paid checkout.'});
    return;
  }
  const billing = body.billing as BillingPeriod;
  // A renewal or plan change keeps the account's extra units (unless the landlord picks a new
  // number), billed for the same cycle as the plan. Plans without a unit limit drop them.
  const extraUnits = getExtraUnitMonthlyPrice(plan) === null ? 0 : (body.extraUnits ?? actor.extraUnits ?? 0);
  const amount = getDynamicPlanAmount(plan, billing) + getExtraUnitsAmount(plan, billing, extraUnits);
  if (amount <= 0) {
    res.status(400).json({error: 'Selected billing cycle has no payable amount.'});
    return;
  }

  await saveLandlordPayoutProfile(actor.uid, body);

  const pending = await createPendingSubscriptionPayment({
    landlordId: actor.uid,
    planKey: encodePlanPurchase(plan.id, billing, extraUnits),
    amount,
    paymentChannel: body.paymentMethod,
  });

  const unitsNote = extraUnits > 0 ? ` + ${extraUnits} extra ${extraUnits === 1 ? 'unit' : 'units'}` : '';
  await startSubscriptionProviderCheckout(req, res, {
    body,
    pendingId: pending.id,
    amount,
    productName: `MyBoma ${plan.label} plan${unitsNote}`,
    description: `Landlord subscription (${billing})${unitsNote}`,
    metadata: {tier: body.tier, billing: body.billing, extraUnits: String(extraUnits)},
  });
});

/**
 * Pay for extra units mid-period. Only the days left in the current billing period are
 * charged; from the next renewal the units are billed with the plan for the chosen cycle.
 */
export const initiateExtraUnitsCheckout = asyncHandler(async (req, res) => {
  const body = getValidatedBody<z.infer<typeof extraUnitsCheckoutSchema>>(req);
  const actor = req.profile!;
  if (actor.complimentary) {
    res.status(400).json({error: 'Your plan is complimentary. Contact MyBoma support to change it.'});
    return;
  }
  if (actor.trialEndsAt) {
    res.status(400).json({error: 'You are on a free trial. Choose a paid plan first; you can add units to it after.'});
    return;
  }
  const parsed = parseSubscriptionPlan(actor.subscriptionPlan ?? null);
  const expiresAt = actor.subscriptionExpiresAt ? new Date(actor.subscriptionExpiresAt) : null;
  if (!parsed || actor.subscriptionStatus !== 'active' || !expiresAt || expiresAt.getTime() <= Date.now()) {
    res.status(400).json({error: 'You need an active paid plan to add extra units. Renew or upgrade your plan first.'});
    return;
  }
  const plan = await getSubscriptionPlanById(parsed.tier);
  if (!plan || getExtraUnitMonthlyPrice(plan) === null) {
    res.status(400).json({
      error:
        plan && plan.maxListings === null
          ? 'Your plan already includes unlimited units.'
          : 'Extra units are available on paid plans. Upgrade to a paid plan first.',
    });
    return;
  }
  const amount = prorateForRemainingPeriod(getExtraUnitsAmount(plan, parsed.billing, body.units), parsed.billing, expiresAt);
  if (amount <= 0) {
    res.status(400).json({error: 'Your current period has ended. Renew your plan to add units.'});
    return;
  }

  const pending = await createPendingSubscriptionPayment({
    landlordId: actor.uid,
    planKey: encodeExtraUnitsPurchase(body.units),
    amount,
    paymentChannel: body.paymentMethod,
  });

  const unitsLabel = `${body.units} extra ${body.units === 1 ? 'unit' : 'units'}`;
  await startSubscriptionProviderCheckout(req, res, {
    body,
    pendingId: pending.id,
    amount,
    productName: `MyBoma ${unitsLabel}`,
    description: `${unitsLabel} until ${expiresAt.toLocaleDateString('en-KE')}`,
    metadata: {extraUnits: String(body.units)},
  });
});

/** Sends a pending subscription payment to the chosen provider (Stripe, Pesapal or M-Pesa STK). */
async function startSubscriptionProviderCheckout(
  req: AuthenticatedRequest,
  res: Response,
  input: {
    body: SubscriptionCheckoutBody;
    pendingId: string;
    amount: number;
    productName: string;
    description: string;
    metadata: Record<string, string>;
  },
) {
  const {body, amount} = input;
  const actor = req.profile!;
  const pending = {id: input.pendingId};

  if (body.paymentMethod === 'stripe') {
    if (!stripe) {
      res.status(503).json({error: 'Card payments are not configured. Use M-Pesa instead.'});
      return;
    }

    assertAllowedRedirectUrl(body.successUrl, allowedRedirectOrigins);
    assertAllowedRedirectUrl(body.cancelUrl, allowedRedirectOrigins);

    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      success_url:
        body.successUrl ||
        `${appBaseUrl}/?subscription_payment=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: body.cancelUrl || `${appBaseUrl}/?subscription_payment=cancelled`,
      customer_email: actor.email,
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: (process.env.STRIPE_CURRENCY || 'kes').toLowerCase(),
            unit_amount: amountInMinorUnits(amount, process.env.STRIPE_CURRENCY || 'kes'),
            product_data: {
              name: input.productName,
              description: input.description,
            },
          },
        },
      ],
      metadata: {
        subscriptionPaymentId: pending.id,
        landlordUserId: actor.uid,
        ...input.metadata,
        clientKind: req.clientKind || 'web',
      },
    });

    await db
      .update(schema.landlordSubscriptionPayments)
      .set({
        paymentProvider: 'stripe',
        providerCheckoutRequestId: session.id,
      })
      .where(eq(schema.landlordSubscriptionPayments.id, pending.id));

    res.json({
      status: 'redirect',
      checkoutUrl: session.url,
      subscriptionPaymentId: pending.id,
    });
    return;
  }

  if (body.paymentMethod === 'paystack') {
    if (!paystackConfigured()) {
      res.status(503).json({error: 'Paystack is not available right now. Please use Pesapal.'});
      return;
    }
    const reference = buildPaystackReference('SUB', pending.id);
    const transaction = await initializePaystackTransaction({
      email: actor.email,
      amountKes: amount,
      reference,
      callbackUrl: paystackCallbackUrl(),
      metadata: {subscriptionPaymentId: pending.id, landlordUserId: actor.uid, ...input.metadata},
    });
    await db
      .update(schema.landlordSubscriptionPayments)
      .set({paymentProvider: 'paystack', providerCheckoutRequestId: transaction.reference})
      .where(eq(schema.landlordSubscriptionPayments.id, pending.id));
    res.json({status: 'redirect', checkoutUrl: transaction.authorization_url, subscriptionPaymentId: pending.id});
    return;
  }

  if (body.paymentMethod === 'pesapal') {
    assertAllowedRedirectUrl(body.successUrl, allowedRedirectOrigins);
    assertAllowedRedirectUrl(body.cancelUrl, allowedRedirectOrigins);

    const merchantReference = buildPesapalReference('SUB', pending.id);
    const order = await submitPesapalOrder({
      merchantReference,
      amount,
      description: input.productName.slice(0, 100),
      customer: actor,
      cancellationUrl: body.cancelUrl || `${trimTrailingSlash(appBaseUrl)}/?subscription_payment=cancelled&provider=pesapal`,
    }).catch(err => {
      console.error('[Pesapal Order Failed]', err);
      throw err;
    });

    await db
      .update(schema.landlordSubscriptionPayments)
      .set({
        paymentProvider: 'pesapal',
        providerCheckoutRequestId: order.order_tracking_id,
        paymentReference: order.merchant_reference || merchantReference,
      })
      .where(eq(schema.landlordSubscriptionPayments.id, pending.id));

    res.json({
      status: 'redirect',
      checkoutUrl: order.redirect_url,
      subscriptionPaymentId: pending.id,
      orderTrackingId: order.order_tracking_id,
    });
    return;
  }

  const shortcode = process.env.MPESA_BUSINESS_SHORTCODE;
  const passkey = process.env.MPESA_PASSKEY;
  const callbackUrl = process.env.MPESA_CALLBACK_URL
    ? canonicalCallbackUrl(process.env.MPESA_CALLBACK_URL, '/api/webhooks/mpesa/subscription-stk')
    : '';
  const subscriptionSecret = process.env.MPESA_SUBSCRIPTION_CALLBACK_SECRET || process.env.MPESA_CALLBACK_SECRET;

  if (!shortcode || !passkey || !callbackUrl) {
    res.status(503).json({error: 'M-Pesa STK Push is not configured'});
    return;
  }

  const payerPhone = normalizeSafaricomPhone(body.phone || actor.phone || '');
  if (!payerPhone) {
    res.status(400).json({error: 'Enter a valid Kenyan Safaricom number (e.g. 0712 345 678) for M-Pesa STK Push'});
    return;
  }

  const accessToken = await getMpesaAccessToken();
  const timestamp = mpesaTimestamp();
  const password = Buffer.from(`${shortcode}${passkey}${timestamp}`).toString('base64');

  const stkResponse = await fetch(`${mpesaBaseUrl()}/mpesa/stkpush/v1/processrequest`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      BusinessShortCode: shortcode,
      Password: password,
      Timestamp: timestamp,
      TransactionType: process.env.MPESA_TRANSACTION_TYPE || 'CustomerPayBillOnline',
      Amount: amountInKes(amount),
      PartyA: payerPhone,
      PartyB: shortcode,
      PhoneNumber: payerPhone,
      CallBackURL: mpesaCallbackUrlWithSecret(callbackUrl, subscriptionSecret),
      AccountReference: `SUB-${pending.id.slice(0, 8)}`,
      TransactionDesc: 'MyBoma subscription',
    }),
  });

  const stkBody = (await stkResponse.json()) as {
    ResponseCode?: string;
    ResponseDescription?: string;
    CustomerMessage?: string;
    CheckoutRequestID?: string;
    errorMessage?: string;
  };

  if (!stkResponse.ok || stkBody.ResponseCode !== '0') {
    res.status(502).json({
      error: 'M-Pesa STK Push failed',
      message: stkBody.errorMessage || stkBody.ResponseDescription || 'Payment request was not accepted',
    });
    return;
  }

  await db
    .update(schema.landlordSubscriptionPayments)
    .set({
      paymentProvider: 'mpesa',
      providerCheckoutRequestId: stkBody.CheckoutRequestID,
    })
    .where(eq(schema.landlordSubscriptionPayments.id, pending.id));

  res.json({
    status: 'initiated',
    subscriptionPaymentId: pending.id,
    checkoutRequestId: stkBody.CheckoutRequestID,
    customerMessage: stkBody.CustomerMessage,
  });
}
