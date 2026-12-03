import * as Sentry from '@sentry/node';
import {and, desc, eq, inArray, isNull, ne, sql} from 'drizzle-orm';
import {db, schema} from '../../db/client.ts';
import {
  allocatePayment,
  invoiceBalance,
  invoiceLines,
  lateFeeFor,
  roundMoney,
  sumLines,
  type Allocation,
  type InvoiceLine,
  type LateFeeType,
} from '../../../shared/billing.ts';
import {
  billingToday,
  buildRentInvoicePayload,
  daysUntilDueDate,
  invoiceStatusForDueDate,
  nextBillingDueDate,
  addMonthsToBillingDate,
  type RentableProperty,
} from '../../../shared/rentInvoices.ts';
import {activeLeaseDueDaysByProperty, activeLeaseIdsByProperty} from '../leases.ts';
import type {RentPaymentRecord} from '../types.ts';
import {fetchPaymentContext, getTenantProfileForPayment, markRentPaid} from './payments.ts';
import {insertNotification} from './notify.ts';
import {sendSms} from './sms.ts';

type Provider = 'stripe' | 'mpesa' | 'manual' | 'pesapal';

const kes = (value: number) => `KES ${value.toLocaleString('en-KE', {maximumFractionDigits: 2})}`;

/** Unpaid invoices (including ones awaiting confirmation) for one tenancy. */
export const openInvoicesForTenancy = (propertyId: string, tenantRef: string) =>
  db.query.rentPayments.findMany({
    where: and(
      eq(schema.rentPayments.propertyId, propertyId),
      sql`lower(${schema.rentPayments.tenantId}) = ${tenantRef.trim().toLowerCase()}`,
      inArray(schema.rentPayments.status, ['pending', 'overdue', 'verifying']),
    ),
  });

/** SMS to a tenant, honouring the landlord's SMS setting. Never throws. */
export const smsTenant = async (landlordId: string, tenantRef: string, message: string) => {
  try {
    const landlord = await db.query.users.findFirst({
      where: eq(schema.users.uid, landlordId),
      columns: {smsNotificationsEnabled: true},
    });
    if (landlord && landlord.smsNotificationsEnabled === false) return;
    const ref = tenantRef.trim().toLowerCase();
    const tenant = ref.includes('@')
      ? await db.query.users.findFirst({where: sql`lower(${schema.users.email}) = ${ref}`, columns: {phone: true}})
      : await db.query.users.findFirst({where: eq(schema.users.uid, ref), columns: {phone: true}});
    let phone = tenant?.phone;
    if (!phone && ref.includes('@')) {
      const invite = await db.query.invitations.findFirst({where: sql`lower(${schema.invitations.email}) = ${ref}`, columns: {phone: true}});
      phone = invite?.phone ?? null;
    }
    if (phone) await sendSms(phone, message);
  } catch (error) {
    Sentry.captureException(error);
  }
};

/**
 * Applies money received for a tenancy to its open invoices (the chosen invoice first, then
 * oldest due first). Invoices brought to zero go through markRentPaid (receipts, deposits,
 * notifications); the rest record a partial payment and stay open with a lower balance.
 */
export const applyReceivedPayment = async (input: {
  propertyId: string;
  tenantRef: string;
  amount: number;
  provider: Provider;
  providerReference: string;
  preferredInvoiceId?: string;
  metadata?: Record<string, unknown>;
}): Promise<{allocations: Allocation[]; credit: number}> => {
  const open = await openInvoicesForTenancy(input.propertyId, input.tenantRef);
  const result = allocatePayment(
    input.amount,
    open.map((invoice) => ({...invoice, dueDate: String(invoice.dueDate)})),
    input.preferredInvoiceId,
  );
  const receivedAt = new Date().toISOString();

  for (const allocation of result.allocations) {
    const invoice = open.find((row) => row.id === allocation.invoiceId)!;
    const receipt = {provider: input.provider, reference: input.providerReference, amount: allocation.applied, receivedAt};

    if (allocation.settles) {
      const {landlord, property} = await fetchPaymentContext(invoice.id);
      const tenant = await getTenantProfileForPayment(invoice as unknown as RentPaymentRecord);
      await markRentPaid({
        payment: invoice as unknown as RentPaymentRecord,
        landlord,
        tenant,
        property,
        provider: input.provider,
        providerReference: input.providerReference,
        metadata: {...(input.metadata ?? {}), lastReceipt: receipt},
      });
      continue;
    }

    await db
      .update(schema.rentPayments)
      .set({
        amountPaid: sql`least(${schema.rentPayments.amount}, ${schema.rentPayments.amountPaid} + ${allocation.applied})`,
        // Money arriving resolves a tenant's "I paid" submission back to an ordinary open invoice.
        status: invoiceStatusForDueDate(String(invoice.dueDate)),
        paymentMetadata: sql`coalesce(${schema.rentPayments.paymentMetadata}, '{}'::jsonb)
          || jsonb_build_object('receipts', coalesce(${schema.rentPayments.paymentMetadata} -> 'receipts', '[]'::jsonb) || ${JSON.stringify([receipt])}::jsonb)`,
      })
      .where(and(eq(schema.rentPayments.id, invoice.id), ne(schema.rentPayments.status, 'paid')));

    const remaining = roundMoney(invoiceBalance(invoice) - allocation.applied);
    await notifyPartialPayment(invoice as unknown as RentPaymentRecord, allocation.applied, remaining, input.providerReference);
  }

  return result;
};

const notifyPartialPayment = async (invoice: RentPaymentRecord, applied: number, remaining: number, reference: string) => {
  try {
    const {landlord, property} = await fetchPaymentContext(invoice.id);
    const tenant = await getTenantProfileForPayment(invoice);
    const unit = property?.title || property?.unitNumber || 'your unit';
    const tenantEmail = (tenant?.email || invoice.tenantId).toLowerCase();
    const message = `We received ${kes(applied)} for ${unit} (ref ${reference}). Balance remaining: ${kes(remaining)}.`;
    await Promise.allSettled([
      tenantEmail.includes('@')
        ? insertNotification({recipientEmail: tenantEmail, platformId: invoice.platformId ?? null, type: 'payment', title: 'Part payment received', message, propertyId: invoice.propertyId})
        : Promise.resolve(),
      landlord?.email
        ? insertNotification({
            recipientEmail: landlord.email.toLowerCase(),
            platformId: invoice.platformId ?? null,
            type: 'payment',
            title: 'Part payment received',
            message: `${tenant?.displayName || tenantEmail} paid ${kes(applied)} for ${unit}. ${kes(remaining)} still outstanding.`,
            propertyId: invoice.propertyId,
          })
        : Promise.resolve(),
      smsTenant(invoice.landlordId, invoice.tenantId, `MyBoma: ${message}`),
    ]);
  } catch (error) {
    Sentry.captureException(error);
  }
};

/**
 * Appends a charge to an open invoice and raises its total. Optimistic on the current amount
 * so two concurrent charges can't overwrite each other's line.
 */
export const addLineToInvoice = async (invoiceId: string, line: InvoiceLine) => {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const invoice = await db.query.rentPayments.findFirst({where: eq(schema.rentPayments.id, invoiceId)});
    if (!invoice || invoice.status === 'paid') return null;
    const lines = [...invoiceLines(invoice), {...line, amount: roundMoney(line.amount)}];
    const [updated] = await db
      .update(schema.rentPayments)
      .set({lineItems: lines, amount: String(sumLines(lines))})
      .where(and(eq(schema.rentPayments.id, invoiceId), eq(schema.rentPayments.amount, invoice.amount), ne(schema.rentPayments.status, 'paid')))
      .returning();
    if (updated) return updated;
  }
  throw new Error('Invoice changed while adding a charge; please retry');
};

/**
 * The invoice a new charge for this tenancy should land on: the latest unpaid one, or else
 * next month's (issued now if needed, since this month's is already paid).
 */
export const chargeableInvoiceFor = async (property: RentableProperty, tenantRef: string) => {
  const open = await openInvoicesForTenancy(property.id, tenantRef);
  const latest = open.sort((a, b) => String(b.dueDate).localeCompare(String(a.dueDate)))[0];
  if (latest) return latest;

  const dueDay = property.dueDay ?? (await activeLeaseDueDaysByProperty([property.id])).get(property.id) ?? 1;
  let dueDate = nextBillingDueDate(new Date(), dueDay);
  for (let month = 0; month < 3; month += 1, dueDate = addMonthsToBillingDate(dueDate, 1)) {
    const payload = buildRentInvoicePayload(property, tenantRef, dueDate);
    const leaseIds = await activeLeaseIdsByProperty([property.id]);
    await db
      .insert(schema.rentPayments)
      .values({
        ...payload,
        leaseId: leaseIds.get(property.id) ?? null,
        amount: String(payload.amount),
        status: 'pending',
        createdAt: new Date(payload.createdAt),
      })
      .onConflictDoNothing();
    const issued = await db.query.rentPayments.findFirst({
      where: and(
        eq(schema.rentPayments.propertyId, property.id),
        sql`lower(${schema.rentPayments.tenantId}) = ${tenantRef.trim().toLowerCase()}`,
        sql`date_trunc('month', ${schema.rentPayments.dueDate}::timestamp) = date_trunc('month', ${dueDate}::timestamp)`,
      ),
      orderBy: desc(schema.rentPayments.createdAt),
    });
    if (issued && issued.status !== 'paid') return issued;
  }
  return null;
};

/**
 * Daily: adds the landlord's late fee to invoices still unpaid after the grace period.
 * Once per invoice (lateFeeAppliedAt), never on paid invoices.
 */
export const applyLateFees = async (today = billingToday()) => {
  const rows = await db
    .select({
      invoice: schema.rentPayments,
      lateFeeType: schema.users.lateFeeType,
      lateFeeValue: schema.users.lateFeeValue,
      lateFeeGraceDays: schema.users.lateFeeGraceDays,
      propertyTitle: schema.properties.title,
    })
    .from(schema.rentPayments)
    .innerJoin(schema.users, eq(schema.users.uid, schema.rentPayments.landlordId))
    .innerJoin(schema.properties, eq(schema.properties.id, schema.rentPayments.propertyId))
    .where(
      and(
        eq(schema.rentPayments.status, 'overdue'),
        isNull(schema.rentPayments.lateFeeAppliedAt),
        ne(schema.users.lateFeeType, 'none'),
        eq(schema.users.status, 'active'),
      ),
    );

  let applied = 0;
  for (const row of rows) {
    const invoice = {...row.invoice, dueDate: String(row.invoice.dueDate)};
    const fee = lateFeeFor(
      {type: row.lateFeeType as LateFeeType, value: Number(row.lateFeeValue), graceDays: row.lateFeeGraceDays},
      invoice,
      -daysUntilDueDate(invoice.dueDate, today),
    );
    if (fee <= 0) continue;
    const lines: InvoiceLine[] = [...invoiceLines(invoice), {kind: 'penalty', description: 'Late payment penalty', amount: fee}];
    const [updated] = await db
      .update(schema.rentPayments)
      .set({lineItems: lines, amount: String(sumLines(lines)), lateFeeAppliedAt: new Date()})
      .where(and(eq(schema.rentPayments.id, invoice.id), isNull(schema.rentPayments.lateFeeAppliedAt), eq(schema.rentPayments.amount, row.invoice.amount)))
      .returning({id: schema.rentPayments.id});
    if (!updated) continue;
    applied += 1;

    const message = `A late payment penalty of ${kes(fee)} was added to your rent for ${row.propertyTitle || 'your unit'}. New balance: ${kes(roundMoney(invoiceBalance(invoice) + fee))}.`;
    const tenantRef = invoice.tenantId.toLowerCase();
    await Promise.allSettled([
      tenantRef.includes('@')
        ? insertNotification({recipientEmail: tenantRef, platformId: invoice.platformId, type: 'reminder', title: 'Late payment penalty added', message, propertyId: invoice.propertyId})
        : Promise.resolve(),
      smsTenant(invoice.landlordId, invoice.tenantId, `MyBoma: ${message}`),
    ]);
  }
  return applied;
};
