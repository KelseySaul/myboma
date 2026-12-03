/**
 * Server-side rent invoice generation. Runs from the daily cron (/api/cron/daily) for
 * every rented unit, and as a catch-up when a landlord loads their dashboard. Inserts use
 * ON CONFLICT DO NOTHING against the one-invoice-per-tenant-per-month unique index
 * (db/schema/app.ts), so concurrent runs can never create duplicates.
 */
import {and, eq, lt} from 'drizzle-orm';
import {db, schema} from '../db/client.ts';
import {activeLeaseDueDaysByProperty, activeLeaseIdsByProperty} from './leases.ts';
import {
  addMonthsToBillingDate,
  billingDateInDays,
  billingMonthKey,
  billingToday,
  buildRentInvoicePayload,
  currentBillingDueDate,
  isRentableUnit,
  nextBillingDueDate,
  propertyHasInvoiceForMonth,
  type RentableProperty,
  type RentPaymentRow,
} from '../../shared/rentInvoices.ts';

type InvoicePayload = ReturnType<typeof buildRentInvoicePayload>;

const insertInvoices = async (rows: InvoicePayload[]) => {
  if (rows.length === 0) return 0;
  // Stamp each invoice with the tenancy it bills.
  const leaseIds = await activeLeaseIdsByProperty([...new Set(rows.map((row) => row.propertyId))]);
  const inserted = await db
    .insert(schema.rentPayments)
    .values(
      rows.map((row) => ({
        ...row,
        leaseId: leaseIds.get(row.propertyId) ?? null,
        amount: String(row.amount),
        status: row.status as 'pending' | 'overdue',
        createdAt: new Date(row.createdAt),
      })),
    )
    .onConflictDoNothing()
    .returning({id: schema.rentPayments.id});
  return inserted.length;
};

/** Flips every past-due pending invoice to overdue in one statement. */
export const refreshAllOverdueStatuses = async () => {
  const updated = await db
    .update(schema.rentPayments)
    .set({status: 'overdue'})
    .where(and(eq(schema.rentPayments.status, 'pending'), lt(schema.rentPayments.dueDate, billingToday())))
    .returning({id: schema.rentPayments.id});
  return updated.length;
};

export interface InitialAssignmentPaymentOptions {
  depositPaid?: boolean;
  requireDeposit?: boolean;
  billDepositWithFirstRent?: boolean;
  depositAmount?: number | null;
  prepaidMonths?: number;
  paymentMethod?: 'mpesa' | 'cash' | 'bank';
  paymentReference?: string;
}

/**
 * Pure planner for initial rent invoices when assigning a tenant to a unit.
 * Supports:
 *  1) Already paid advance rent & deposit -> marks paid month(s) immediately, schedules next month.
 *  2) Unpaid Kenyan move-in (deposit + 1st month rent, e.g. 10k + 10k = 20k) -> creates a single
 *     `move_in` invoice due immediately with `depositPortion` tracked separately.
 *  3) Standard first-month rent invoice due in 1 month.
 */
export const planInitialAssignmentInvoices = (
  property: RentableProperty,
  tenantId: string,
  options: InitialAssignmentPaymentOptions = {},
  todayIso = billingToday(),
) => {
  const prepaidMonths = Math.max(0, Math.min(24, Math.floor(options.prepaidMonths ?? 0)));
  const normalizedTenant = tenantId.trim().toLowerCase();
  const amount = Number(property.price || 0);
  const depositAmount = Math.max(0, Number(options.depositAmount ?? 0) || 0);
  const methodLabel =
    options.paymentMethod === 'mpesa' ? 'M-Pesa' : options.paymentMethod === 'bank' ? 'Bank transfer' : 'Cash';
  const refSuffix = options.paymentReference?.trim() ? ` · Ref: ${options.paymentReference.trim()}` : '';
  const depositSuffix =
    options.depositPaid && depositAmount > 0
      ? ` · Deposit KES ${depositAmount.toLocaleString('en-KE')} paid`
      : options.depositPaid
        ? ' · Deposit paid'
        : '';

  // Kenyan move-in billing: tenant still needs to pay Security Deposit + 1st Month Rent (e.g. 10k + 10k = 20k).
  const shouldBillMoveInCombined =
    prepaidMonths === 0 && !options.depositPaid && Boolean(options.requireDeposit || options.billDepositWithFirstRent) && depositAmount > 0;

  if (shouldBillMoveInCombined) {
    return {
      paidRows: [] as Array<{dueDate: string; amount: number; manualNote: string}>,
      nextPendingDueDate: todayIso,
      pendingMoveInInvoice: {
        dueDate: todayIso,
        amount: amount + depositAmount,
        depositPortion: depositAmount,
        invoiceType: 'move_in' as const,
        note: `Move-in invoice: KES ${depositAmount.toLocaleString('en-KE')} refundable security deposit + KES ${amount.toLocaleString('en-KE')} first month rent`,
      },
      tenantId: normalizedTenant,
      amount,
    };
  }

  if (prepaidMonths === 0) {
    const dueDate = addMonthsToBillingDate(todayIso, 1);
    return {
      paidRows: [] as Array<{dueDate: string; amount: number; manualNote: string}>,
      nextPendingDueDate: dueDate,
      pendingMoveInInvoice: null,
      tenantId: normalizedTenant,
      amount,
    };
  }

  const paidRows: Array<{dueDate: string; amount: number; manualNote: string}> = [];
  for (let i = 0; i < prepaidMonths; i += 1) {
    const dueDate = addMonthsToBillingDate(todayIso, i);
    const monthTag = prepaidMonths === 1 ? 'First month rent paid on move-in' : `Advance rent paid on move-in (month ${i + 1} of ${prepaidMonths})`;
    paidRows.push({
      dueDate,
      amount,
      manualNote: `${monthTag} · ${methodLabel}${refSuffix}${i === 0 ? depositSuffix : ''}`,
    });
  }

  const nextPendingDueDate = addMonthsToBillingDate(todayIso, prepaidMonths);
  return {
    paidRows,
    nextPendingDueDate,
    pendingMoveInInvoice: null,
    tenantId: normalizedTenant,
    amount,
  };
};

/**
 * Records any move-in prepaid rent months (marked `paid`), or creates a combined unpaid
 * Kenyan move-in invoice (deposit + 1st month rent), and schedules the next unpaid invoice.
 */
export const recordInitialAssignmentInvoices = async (
  property: RentableProperty,
  tenantId: string,
  leaseId: string | null,
  existingPayments: RentPaymentRow[],
  options: InitialAssignmentPaymentOptions = {},
) => {
  if (!isRentableUnit({...property, tenantId})) {
    return {paidCreated: 0, nextDueDate: null as string | null};
  }

  const plan = planInitialAssignmentInvoices(property, tenantId, options);
  const now = new Date();
  let paidCreated = 0;

  if (plan.pendingMoveInInvoice) {
    const inv = plan.pendingMoveInInvoice;
    const monthKey = billingMonthKey(inv.dueDate);
    if (!propertyHasInvoiceForMonth(existingPayments, property.id, monthKey)) {
      await db
        .insert(schema.rentPayments)
        .values({
          landlordId: property.landlordId,
          platformId: property.platformId ?? null,
          leaseId,
          tenantId: plan.tenantId,
          propertyId: property.id,
          amount: String(inv.amount),
          lineItems: [
            {kind: 'rent', description: 'First month rent', amount: plan.amount},
            {kind: 'deposit', description: 'Security deposit (refundable)', amount: inv.depositPortion},
          ],
          invoiceType: inv.invoiceType,
          depositPortion: String(inv.depositPortion),
          dueDate: inv.dueDate,
          status: 'pending',
          paymentMetadata: {
            note: inv.note,
            rentPortion: plan.amount,
            depositPortion: inv.depositPortion,
          },
          createdAt: now,
        })
        .onConflictDoNothing();
    }
    return {paidCreated: 0, nextDueDate: inv.dueDate};
  }

  for (let idx = 0; idx < plan.paidRows.length; idx += 1) {
    const row = plan.paidRows[idx];
    const monthKey = billingMonthKey(row.dueDate);
    if (propertyHasInvoiceForMonth(existingPayments, property.id, monthKey)) continue;
    const deposit = idx === 0 && (options.depositPaid || options.requireDeposit || options.billDepositWithFirstRent)
      ? Number(options.depositAmount ?? 0) : 0;
    const total = row.amount + deposit;
    const collected = row.amount + (options.depositPaid ? deposit : 0);
    const settled = collected >= total;
    const inserted = await db
      .insert(schema.rentPayments)
      .values({
        landlordId: property.landlordId,
        platformId: property.platformId ?? null,
        leaseId,
        tenantId: plan.tenantId,
        propertyId: property.id,
        amount: String(total),
        amountPaid: String(collected),
        invoiceType: deposit > 0 ? 'move_in' : 'rent',
        depositPortion: String(deposit),
        lineItems: [
          {kind: 'rent', description: 'Advance rent', amount: row.amount},
          ...(deposit > 0 ? [{kind: 'deposit' as const, description: 'Security deposit (refundable)', amount: deposit}] : []),
        ],
        dueDate: row.dueDate,
        status: settled ? 'paid' : 'pending',
        paidAt: settled ? now : null,
        paymentProvider: 'manual',
        providerReference: options.paymentReference?.trim() || 'MOVE-IN-PREPAID',
        paymentMetadata: {
          note: row.manualNote,
          moveInPrepaid: true,
          paymentMethod: options.paymentMethod ?? 'cash',
          depositPaid: Boolean(options.depositPaid),
          depositAmount: options.depositPaid ? (options.depositAmount ?? null) : null,
        },
        createdAt: now,
      })
      .onConflictDoNothing()
      .returning({id: schema.rentPayments.id});
    if (inserted.length > 0) {
      if (settled) paidCreated += 1;
      existingPayments.push({
        id: inserted[0].id,
        propertyId: property.id,
        tenantId: plan.tenantId,
        dueDate: row.dueDate,
        status: settled ? 'paid' : 'pending',
      });
    }
  }

  const nextMonthKey = billingMonthKey(plan.nextPendingDueDate);
  if (!propertyHasInvoiceForMonth(existingPayments, property.id, nextMonthKey)) {
    const payload = buildRentInvoicePayload(property, plan.tenantId, plan.nextPendingDueDate);
    payload.status = 'pending';
    await insertInvoices([payload]);
  }

  return {paidCreated, nextDueDate: plan.nextPendingDueDate};
};

export const ensureRentInvoiceForProperty = async (
  property: RentableProperty,
  tenantId: string,
  _landlordId: string,
  _platformId: string | null | undefined,
  existingPayments: RentPaymentRow[],
  initialAssignment = false,
) => {
  if (!isRentableUnit({...property, tenantId})) return {created: false as const};

  // A new tenancy's first invoice is due 30 days out; regular invoices on the 1st.
  const dueDate = initialAssignment ? billingDateInDays(30) : currentBillingDueDate();
  const monthKey = billingMonthKey(dueDate);
  if (propertyHasInvoiceForMonth(existingPayments, property.id, monthKey)) {
    return {created: false as const};
  }

  const payload = buildRentInvoicePayload(property, tenantId, dueDate);
  if (initialAssignment) payload.status = 'pending';
  const created = await insertInvoices([payload]);
  return created > 0 ? {created: true as const, dueDate} : {created: false as const};
};

/**
 * Ensures every rented (non-BnB) unit has an invoice for the current billing month, and
 * pre-issues next month's once the current one is paid. Each invoice is attributed to its
 * own property's owner and platform.
 */
export const syncAutomaticRentInvoices = async (properties: RentableProperty[], existingPayments: RentPaymentRow[]) => {
  const today = billingToday();
  const stale = existingPayments.filter((p) => p.status === 'pending' && p.dueDate < today);
  const overdueUpdated = stale.length ? await refreshAllOverdueStatuses() : 0;

  const currentMonthKey = billingMonthKey(currentBillingDueDate());
  const nextMonthKey = billingMonthKey(nextBillingDueDate());
  const rentable = properties.filter(isRentableUnit);
  // Each tenancy's invoices fall due on its lease's due day (the 1st without a lease).
  const dueDays = await activeLeaseDueDaysByProperty(rentable.map((p) => p.id));

  const inserts: InvoicePayload[] = [];

  for (const property of rentable) {
    const tenantId = String(property.tenantId);
    const dueDay = property.dueDay ?? dueDays.get(property.id) ?? 1;
    const currentDueDate = currentBillingDueDate(new Date(), dueDay);
    const nextDueDate = nextBillingDueDate(new Date(), dueDay);
    const forProperty = existingPayments.filter((p) => p.propertyId === property.id);
    const hasCurrent = propertyHasInvoiceForMonth(forProperty, property.id, currentMonthKey);
    const hasFuture = forProperty.some((p) => p.dueDate > today);

    if (!hasCurrent && !hasFuture) {
      inserts.push(buildRentInvoicePayload(property, tenantId, currentDueDate));
    }

    const currentInvoice = forProperty.find((p) => billingMonthKey(p.dueDate) === currentMonthKey);
    const hasNext = propertyHasInvoiceForMonth(forProperty, property.id, nextMonthKey);
    if (currentInvoice?.status === 'paid' && !hasNext) {
      inserts.push(buildRentInvoicePayload(property, tenantId, nextDueDate));
    }
  }

  const created = await insertInvoices(inserts);
  return {created, overdueUpdated};
};

/** Cron entry point: invoices for every rented unit on the platform, independent of logins. */
export const syncAllRentInvoices = async () => {
  const properties = await db.query.properties.findMany({where: eq(schema.properties.status, 'rented')});
  const rentable = properties.filter((p) => isRentableUnit(p as unknown as RentableProperty));
  if (rentable.length === 0) return {created: 0, overdueUpdated: await refreshAllOverdueStatuses()};

  const today = billingToday();
  const windowStart = `${billingMonthKey(currentBillingDueDate())}-01`;
  // Only this month's and later invoices matter for the sync decision.
  const payments = await db.query.rentPayments.findMany({
    where: (rp, {gte}) => gte(rp.dueDate, windowStart),
    columns: {id: true, propertyId: true, tenantId: true, dueDate: true, status: true},
  });

  const result = await syncAutomaticRentInvoices(rentable as unknown as RentableProperty[], payments as RentPaymentRow[]);
  const overdueUpdated = result.overdueUpdated || (await refreshAllOverdueStatuses());
  return {created: result.created, overdueUpdated, today};
};
