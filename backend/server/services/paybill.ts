import {createHash, randomBytes} from 'node:crypto';
import * as Sentry from '@sentry/node';
import {and, eq, inArray, or, sql} from 'drizzle-orm';
import type {Request, Response} from 'express';
import {z} from 'zod';
import {db, schema} from '../../db/client.ts';
import {matchPaybillReference, normalizeAccountRef, parseDarajaTime, roundMoney, type PaybillCandidate} from '../../../shared/billing.ts';
import type {RentableProperty} from '../../../shared/rentInvoices.ts';
import {appBaseUrl} from '../http/config.ts';
import {
  findLandlordByC2bTokenHash,
  getDarajaAccessToken,
  getLandlordMpesaCredentials,
  mpesaBaseUrl,
  saveC2bRegistration,
} from './landlordMpesa.ts';
import {applyReceivedPayment, chargeableInvoiceFor} from './ledger.ts';
import {insertNotification} from './notify.ts';

type PaybillTransaction = typeof schema.paybillTransactions.$inferSelect;

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/**
 * Public base for Safaricom callbacks. Daraja rejects URLs containing words such as
 * "mpesa" or "safaricom", so the C2B routes live under /api/hooks/c2b/.
 */
const callbackBase = () => (process.env.C2B_CALLBACK_BASE_URL || process.env.PUBLIC_API_BASE_URL || appBaseUrl).replace(/\/+$/, '');

/**
 * Registers the landlord's Paybill/Till confirmation URL with Safaricom so every payment to
 * it (not only STK prompts) reaches MyBoma. A fresh secret is minted per registration; the
 * old URL stops working as soon as the new one is saved.
 */
export const registerPaybillMatching = async (landlordId: string) => {
  const credentials = await getLandlordMpesaCredentials(landlordId);
  if (!credentials) throw Object.assign(new Error('Save your Daraja API keys first.'), {status: 409});

  const token = randomBytes(24).toString('base64url');
  const base = `${callbackBase()}/api/hooks/c2b/${token}`;
  const production = process.env.MPESA_ENV === 'production';
  const accessToken = await getDarajaAccessToken(credentials.consumerKey, credentials.consumerSecret);
  const response = await fetch(`${mpesaBaseUrl()}/mpesa/c2b/${production ? 'v2' : 'v1'}/registerurl`, {
    method: 'POST',
    headers: {Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json'},
    body: JSON.stringify({
      ShortCode: credentials.shortcode,
      // Completed: if MyBoma is ever unreachable Safaricom still completes the payment.
      ResponseType: 'Completed',
      ConfirmationURL: `${base}/confirmation`,
      ValidationURL: `${base}/validation`,
    }),
  });
  const body = (await response.json().catch(() => ({}))) as {ResponseCode?: string; ResponseDescription?: string; errorMessage?: string};
  const accepted = response.ok && (body.ResponseCode === '0' || body.ResponseCode === '00000000' || /success/i.test(body.ResponseDescription ?? ''));
  if (!accepted) {
    console.warn('[C2B] URL registration rejected', {status: response.status, reason: body.errorMessage || body.ResponseDescription});
    throw Object.assign(new Error(`Safaricom did not accept the registration: ${body.errorMessage || body.ResponseDescription || response.status}`), {status: 502});
  }
  await saveC2bRegistration(landlordId, hashToken(token));
  return {shortcode: credentials.shortcode};
};

/** Records an M-Pesa receipt exactly once. Returns null when the receipt was already recorded. */
export const recordMpesaReceipt = async (input: {
  landlordId: string;
  platformId?: string | null;
  transId: string;
  amount: number;
  transTime?: Date | null;
  shortCode?: string | null;
  billRefNumber?: string | null;
  msisdn?: string | null;
  payerName?: string | null;
  source?: 'mpesa' | 'mpesa_statement' | 'bank';
}) => {
  const [row] = await db
    .insert(schema.paybillTransactions)
    .values({
      source: input.source ?? 'mpesa',
      landlordId: input.landlordId,
      platformId: input.platformId ?? null,
      transId: input.transId,
      amount: String(roundMoney(input.amount)),
      transTime: input.transTime ?? null,
      shortCode: input.shortCode ?? null,
      billRefNumber: input.billRefNumber ?? null,
      msisdn: input.msisdn ?? null,
      payerName: input.payerName ?? null,
    })
    .onConflictDoNothing()
    .returning();
  return row ?? null;
};

/**
 * Let units whose rent can land in this account: the owner's own, landlords who named them
 * rent recipient, and landlords their agency manages.
 */
export const paybillCandidates = async (paybillOwnerId: string) => {
  const landlords = await db
    .select({uid: schema.users.uid})
    .from(schema.users)
    .where(
      or(
        eq(schema.users.uid, paybillOwnerId),
        eq(schema.users.rentRecipientId, paybillOwnerId),
        eq(schema.users.managedByAdminId, paybillOwnerId),
      ),
    );
  const landlordIds = landlords.map((row) => row.uid);
  if (landlordIds.length === 0) return {properties: [], candidates: [] as PaybillCandidate[]};

  const properties = await db.query.properties.findMany({
    where: and(inArray(schema.properties.landlordId, landlordIds), eq(schema.properties.status, 'rented')),
  });
  const tenantRefs = [...new Set(properties.map((p) => p.tenantId?.toLowerCase()).filter((ref): ref is string => Boolean(ref)))];
  const tenants = tenantRefs.length
    ? await db
        .select({uid: schema.users.uid, email: schema.users.email, phone: schema.users.phone})
        .from(schema.users)
        .where(or(inArray(sql`lower(${schema.users.email})`, tenantRefs), inArray(sql`${schema.users.uid}::text`, tenantRefs)))
    : [];
  const invitePhones = tenantRefs.length
    ? await db
        .select({email: schema.invitations.email, phone: schema.invitations.phone})
        .from(schema.invitations)
        .where(inArray(sql`lower(${schema.invitations.email})`, tenantRefs))
    : [];
  const phoneFor = (ref: string | null) => {
    const key = ref?.toLowerCase();
    return (
      tenants.find((t) => t.email.toLowerCase() === key || t.uid === key)?.phone ??
      invitePhones.find((i) => i.email.toLowerCase() === key)?.phone ??
      null
    );
  };
  const candidates = properties.map((p) => ({
    propertyId: p.id,
    refs: [p.accountRef, p.unitNumber, phoneFor(p.tenantId)],
  }));
  return {properties, candidates};
};

/**
 * Matches a recorded receipt to a unit (or uses the one given), applies it to that tenancy's
 * invoices, and carries any overpayment forward onto the next invoices as prepaid rent.
 */
export const reconcilePaybillTransaction = async (
  transaction: PaybillTransaction,
  options: {propertyId?: string; preferredInvoiceId?: string; resolvedById?: string; metadata?: Record<string, unknown>; silent?: boolean} = {},
) => {
  let propertyId = options.propertyId;
  let property: typeof schema.properties.$inferSelect | undefined;

  if (!propertyId) {
    // STK prompts to a Paybill fall back to RENT-<invoice> as the account number.
    const invoicePrefix = /^RENT([0-9A-F]{8})$/.exec(normalizeAccountRef(transaction.billRefNumber))?.[1]?.toLowerCase();
    const {properties, candidates} = await paybillCandidates(transaction.landlordId);
    if (invoicePrefix) {
      const invoice = await db.query.rentPayments.findFirst({
        where: and(
          sql`${schema.rentPayments.id}::text like ${`${invoicePrefix}%`}`,
          inArray(schema.rentPayments.propertyId, properties.map((p) => p.id).concat('00000000-0000-0000-0000-000000000000')),
        ),
      });
      if (invoice) {
        propertyId = invoice.propertyId;
        options = {...options, preferredInvoiceId: invoice.id};
      }
    }
    if (!propertyId) {
      const match = matchPaybillReference(transaction.billRefNumber, candidates);
      if (match.kind === 'matched') propertyId = match.propertyId;
    }
    // Buy Goods Till payments carry blank BillRefNumber: fall back to matching unmasked MSISDN
    // against tenant phone numbers when available (HIGH-05).
    if (!propertyId && transaction.msisdn && /^\+?\d{9,15}$/.test(transaction.msisdn.replace(/\s+/g, ''))) {
      const phoneMatch = matchPaybillReference(transaction.msisdn, candidates);
      if (phoneMatch.kind === 'matched') propertyId = phoneMatch.propertyId;
    }
  }

  if (propertyId) property = await db.query.properties.findFirst({where: eq(schema.properties.id, propertyId)});
  if (!property?.tenantId) {
    if (!options.silent) await notifyUnmatched(transaction);
    return {status: 'unmatched' as const};
  }

  // Security (CRIT-05): Atomically claim the unmatched row BEFORE allocating any money so
  // concurrent /assign clicks or retries can never double-credit the tenant.
  const [claimed] = await db
    .update(schema.paybillTransactions)
    .set({
      status: 'matched',
      propertyId: property.id,
      landlordId: property.landlordId,
      platformId: property.platformId,
      tenantRef: property.tenantId.toLowerCase(),
      resolvedById: options.resolvedById ?? null,
      resolvedAt: new Date(),
    })
    .where(and(eq(schema.paybillTransactions.id, transaction.id), eq(schema.paybillTransactions.status, 'unmatched')))
    .returning({id: schema.paybillTransactions.id});

  if (!claimed) {
    return {status: 'already_matched' as const};
  }

  const tenantRef = property.tenantId;
  const amount = Number(transaction.amount);
  // Bank money is receipted as a manual payment; M-Pesa (prompt, Paybill or statement) as M-Pesa.
  const provider = transaction.source === 'bank' ? ('manual' as const) : ('mpesa' as const);
  const metadata = {
    ...(options.metadata ?? {}),
    mpesaReceiptNumber: transaction.transId,
    billRefNumber: transaction.billRefNumber,
    paybillTransactionId: transaction.id,
  };

  let allocations: Array<{invoiceId: string; applied: number}> = [];
  let credit = 0;
  try {
    const first = await applyReceivedPayment({
      propertyId: property.id,
      tenantRef,
      amount,
      provider,
      providerReference: transaction.transId,
      preferredInvoiceId: options.preferredInvoiceId,
      metadata,
      receivedAt: transaction.transTime ?? undefined,
    });
    allocations = first.allocations.map(({invoiceId, applied}) => ({invoiceId, applied}));
    credit = first.credit;

    // Overpayment: issue the next month(s) now and prepay them.
    for (let month = 0; credit > 0 && month < 3; month += 1) {
      const next = await chargeableInvoiceFor(property as unknown as RentableProperty, tenantRef);
      if (!next) break;
      const carried = await applyReceivedPayment({
        propertyId: property.id,
        tenantRef,
        amount: credit,
        provider,
        providerReference: transaction.transId,
        preferredInvoiceId: next.id,
        metadata: {...metadata, carriedForward: true},
        receivedAt: transaction.transTime ?? undefined,
      });
      if (carried.allocations.length === 0) break;
      allocations.push(...carried.allocations.map(({invoiceId, applied}) => ({invoiceId, applied})));
      credit = carried.credit;
    }
  } catch (error) {
    // Roll back the claim if allocation failed before anything was applied.
    if (allocations.length === 0) {
      await db
        .update(schema.paybillTransactions)
        .set({status: 'unmatched', resolvedById: null, resolvedAt: null})
        .where(eq(schema.paybillTransactions.id, transaction.id))
        .catch(() => {});
    }
    throw error;
  }

  await db
    .update(schema.paybillTransactions)
    .set({
      allocations,
      creditAmount: String(roundMoney(credit)),
    })
    .where(eq(schema.paybillTransactions.id, transaction.id));

  return {status: 'matched' as const, propertyId: property.id, allocations, credit};
};

const notifyUnmatched = async (transaction: PaybillTransaction) => {
  try {
    const owner = await db.query.users.findFirst({where: eq(schema.users.uid, transaction.landlordId), columns: {email: true, platformId: true}});
    if (!owner?.email) return;
    await insertNotification({
      recipientEmail: owner.email.toLowerCase(),
      platformId: owner.platformId ?? null,
      type: 'payment',
      title: 'Payment needs matching',
      message: `KES ${Number(transaction.amount).toLocaleString('en-KE')} from ${transaction.payerName || 'a payer'} (account "${transaction.billRefNumber || 'blank'}", ref ${transaction.transId}) did not match a unit. Open Rent & payments to assign it.`,
    });
  } catch (error) {
    Sentry.captureException(error);
  }
};

const c2bConfirmationSchema = z
  .object({
    TransactionType: z.string().optional(),
    TransID: z.string().min(4).max(40),
    TransTime: z.string().optional(),
    TransAmount: z.union([z.string(), z.number()]),
    BusinessShortCode: z.union([z.string(), z.number()]).optional(),
    BillRefNumber: z.string().max(100).optional().nullable(),
    MSISDN: z.union([z.string(), z.number()]).optional().nullable(),
    FirstName: z.string().max(100).optional().nullable(),
    MiddleName: z.string().max(100).optional().nullable(),
    LastName: z.string().max(100).optional().nullable(),
  })
  .passthrough();

/** Accept valid per-landlord payments; reject unknown tokens so unauthenticated probes get 404. */
export const handleC2bValidation = async (req: Request, res: Response) => {
  const owner = await findLandlordByC2bTokenHash(hashToken(String(req.params.token ?? '')));
  if (!owner) {
    res.status(404).json({ResultCode: '1', ResultDesc: 'Unknown endpoint'});
    return;
  }
  res.json({ResultCode: '0', ResultDesc: 'Accepted'});
};

export const handleC2bConfirmation = async (req: Request, res: Response) => {
  const owner = await findLandlordByC2bTokenHash(hashToken(String(req.params.token ?? '')));
  if (!owner) {
    res.status(404).json({ResultCode: '1', ResultDesc: 'Unknown endpoint'});
    return;
  }
  const parsed = c2bConfirmationSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ResultCode: '1', ResultDesc: 'Invalid confirmation'});
    return;
  }
  const body = parsed.data;
  if (
    body.BusinessShortCode !== undefined &&
    owner.shortcode &&
    String(body.BusinessShortCode).trim() !== String(owner.shortcode).trim()
  ) {
    res.status(400).json({ResultCode: '1', ResultDesc: 'Shortcode mismatch'});
    return;
  }
  const amount = Number(body.TransAmount);
  // Always acknowledge once the payload is understood; Safaricom retries otherwise.
  try {
    if (Number.isFinite(amount) && amount > 0) {
      const landlord = await db.query.users.findFirst({where: eq(schema.users.uid, owner.landlordId), columns: {platformId: true}});
      const recorded = await recordMpesaReceipt({
        landlordId: owner.landlordId,
        platformId: landlord?.platformId ?? null,
        transId: body.TransID.trim().toUpperCase(),
        amount,
        transTime: parseDarajaTime(body.TransTime),
        shortCode: body.BusinessShortCode ? String(body.BusinessShortCode) : owner.shortcode,
        billRefNumber: body.BillRefNumber?.trim() || null,
        // Safaricom now masks or hashes MSISDN; keep whatever arrives for the landlord's records.
        msisdn: body.MSISDN ? String(body.MSISDN).slice(0, 80) : null,
        payerName: [body.FirstName, body.MiddleName, body.LastName].filter(Boolean).join(' ').trim() || null,
      });
      if (recorded) await reconcilePaybillTransaction(recorded, {metadata: {source: 'c2b'}});
    }
  } catch (error) {
    console.error('[C2B] Failed to process confirmation', body.TransID, error);
    Sentry.captureException(error);
  }
  res.json({ResultCode: '0', ResultDesc: 'Accepted'});
};
