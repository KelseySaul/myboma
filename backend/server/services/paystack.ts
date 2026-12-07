/**
 * Paystack: an extra online checkout next to Pesapal for landlord plan and extra-unit payments.
 *
 * Flow: initialize a transaction (redirect to Paystack) → the payer returns to
 * /api/payments/paystack/callback?reference=… and Paystack also POSTs charge events to
 * /api/webhooks/paystack. Both paths re-verify the transaction with Paystack's API before
 * anything is activated, so neither the redirect nor an unsigned request can grant a plan.
 */
import {createHmac, timingSafeEqual} from 'node:crypto';
import * as Sentry from '@sentry/node';
import {and, eq, ne} from 'drizzle-orm';
import {type Request, type Response} from 'express';
import {db, schema} from '../../db/client.ts';
import {appBaseUrl} from '../http/config.ts';
import {asyncHandler} from '../http/middleware.ts';
import {activateSubscriptionPayment} from '../landlordSubscriptionHandlers.ts';
import {insertNotification, sendEmail} from './notify.ts';

const PAYSTACK_API = 'https://api.paystack.co';
const secretKey = () => process.env.PAYSTACK_SECRET_KEY?.trim() || '';
export const paystackConfigured = () => Boolean(secretKey());
export const paystackCurrency = () => (process.env.PAYSTACK_CURRENCY || 'KES').toUpperCase();

type PaystackEnvelope<T> = {status: boolean; message: string; data: T};
export type PaystackTransaction = {
  id: number;
  status: 'success' | 'failed' | 'abandoned' | 'reversed' | 'ongoing' | 'pending' | 'processing' | 'queued' | string;
  reference: string;
  amount: number;
  currency: string;
  channel?: string;
  gateway_response?: string;
};

const paystackFetch = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
  if (!paystackConfigured()) throw Object.assign(new Error('Paystack is not configured.'), {statusCode: 503});
  const response = await fetch(`${PAYSTACK_API}${path}`, {
    ...init,
    headers: {Authorization: `Bearer ${secretKey()}`, 'Content-Type': 'application/json', ...(init.headers || {})},
  });
  const body = (await response.json().catch(() => null)) as PaystackEnvelope<T> | null;
  if (!response.ok || !body?.status) {
    throw Object.assign(new Error(body?.message || `Paystack request failed (${response.status})`), {statusCode: 502});
  }
  return body.data;
};

/** Paystack wants amounts in the currency's subunit (cents for KES). */
export const toPaystackAmount = (kes: number) => Math.round(Number(kes) * 100);

/** Unique per attempt: Paystack rejects a reused reference. */
export const buildPaystackReference = (prefix: 'SUB', id: string) =>
  `MB-${prefix}-${id.replace(/[^A-Za-z0-9]/g, '').slice(0, 20)}-${Date.now().toString(36)}`.toUpperCase();

export const initializePaystackTransaction = (input: {
  email: string;
  amountKes: number;
  reference: string;
  callbackUrl: string;
  metadata: Record<string, string>;
}) =>
  paystackFetch<{authorization_url: string; access_code: string; reference: string}>('/transaction/initialize', {
    method: 'POST',
    body: JSON.stringify({
      email: input.email,
      amount: toPaystackAmount(input.amountKes),
      currency: paystackCurrency(),
      reference: input.reference,
      callback_url: input.callbackUrl,
      metadata: input.metadata,
    }),
  });

export const verifyPaystackTransaction = (reference: string) =>
  paystackFetch<PaystackTransaction>(`/transaction/verify/${encodeURIComponent(reference)}`);

export const paystackCallbackUrl = () => `${appBaseUrl.replace(/\/+$/, '')}/api/payments/paystack/callback`;

/** Verifies a reference with Paystack and activates or rejects the matching subscription payment. */
export const processPaystackReference = async (reference: string) => {
  const transaction = await verifyPaystackTransaction(reference);
  const completed = transaction.status === 'success';
  const rejected = ['failed', 'abandoned', 'reversed'].includes(transaction.status);

  const subPayment = await db.query.landlordSubscriptionPayments.findFirst({
    where: and(
      eq(schema.landlordSubscriptionPayments.providerCheckoutRequestId, transaction.reference),
      eq(schema.landlordSubscriptionPayments.paymentProvider, 'paystack'),
    ),
    columns: {id: true, landlordId: true, plan: true, amount: true, status: true},
  });
  if (!subPayment) return {kind: 'unknown' as const, completed, rejected};

  if (completed && subPayment.status !== 'confirmed') {
    // Fails closed: wrong currency or an amount short of what was charged never activates.
    const paidKes = Number(transaction.amount) / 100;
    if (transaction.currency?.toUpperCase() !== paystackCurrency() || paidKes + 0.5 < Number(subPayment.amount)) {
      Sentry.captureMessage(
        `Paystack amount/currency mismatch for ${subPayment.id}: paid=${paidKes} ${transaction.currency}, expected=${subPayment.amount} ${paystackCurrency()}`,
      );
      return {kind: 'subscription' as const, completed: false, rejected: false};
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
        paymentChannel: `Paystack${transaction.channel ? ` (${transaction.channel})` : ''}`,
        paymentReference: transaction.reference,
      },
    );
  } else if (rejected && subPayment.status !== 'confirmed') {
    await db
      .update(schema.landlordSubscriptionPayments)
      .set({status: 'rejected', paymentReference: transaction.gateway_response || transaction.status})
      .where(
        and(
          eq(schema.landlordSubscriptionPayments.id, subPayment.id),
          ne(schema.landlordSubscriptionPayments.status, 'confirmed'),
        ),
      );
  }
  return {kind: 'subscription' as const, completed, rejected};
};

/** Paystack signs the raw body with the secret key (HMAC-SHA512, x-paystack-signature). */
export const isValidPaystackSignature = (rawBody: Buffer, signature: string | undefined) => {
  if (!signature || !paystackConfigured()) return false;
  const expected = createHmac('sha512', secretKey()).update(rawBody).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
};

/** POST /api/webhooks/paystack (raw body). Acknowledges fast; activation re-verifies with Paystack. */
export const handlePaystackWebhook = asyncHandler(async (req: Request, res: Response) => {
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
  if (!isValidPaystackSignature(raw, req.header('x-paystack-signature'))) {
    res.status(401).json({error: 'Invalid signature'});
    return;
  }
  let event: {event?: string; data?: {reference?: string}} = {};
  try {
    event = JSON.parse(raw.toString('utf8'));
  } catch {
    res.status(400).json({error: 'Invalid payload'});
    return;
  }
  res.sendStatus(200);
  const reference = event.data?.reference;
  if (event.event === 'charge.success' && reference) {
    await processPaystackReference(reference).catch((error) => Sentry.captureException(error));
  }
});

/** GET /api/payments/paystack/callback?reference=… — where Paystack sends the payer back. */
export const handlePaystackCallback = asyncHandler(async (req: Request, res: Response) => {
  const params = new URLSearchParams({provider: 'paystack'});
  const reference = String(req.query.reference || req.query.trxref || '');
  try {
    if (!reference) throw new Error('Missing Paystack reference');
    const result = await processPaystackReference(reference);
    params.set('subscription_payment', result.completed ? 'success' : result.rejected ? 'cancelled' : 'processing');
  } catch (error) {
    Sentry.captureException(error);
    params.set('subscription_payment', 'processing');
  }
  res.redirect(303, `${appBaseUrl.replace(/\/+$/, '')}/?${params.toString()}`);
});
