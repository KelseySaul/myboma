/**
 * Pure billing rules shared by the server and the apps: invoice line items, balances,
 * payment allocation, Paybill account matching, late fees, metered utilities and
 * arrears ageing. No I/O here so every rule is unit-tested in isolation.
 */

export const CHARGE_KINDS = ['rent', 'deposit', 'water', 'electricity', 'service_charge', 'garbage', 'security', 'parking', 'penalty', 'other'] as const;
export type ChargeKind = (typeof CHARGE_KINDS)[number];

export const CHARGE_LABELS: Record<ChargeKind, string> = {
  rent: 'Rent',
  deposit: 'Security deposit',
  water: 'Water',
  electricity: 'Electricity',
  service_charge: 'Service charge',
  garbage: 'Garbage collection',
  security: 'Security',
  parking: 'Parking',
  penalty: 'Late payment penalty',
  other: 'Other',
};

export interface InvoiceLine {
  kind: ChargeKind;
  description: string;
  amount: number;
  /** Set on metered lines so a reading is never billed twice. */
  meterReadingId?: string;
}

export const RECURRING_CHARGE_KINDS = ['water', 'electricity', 'service_charge', 'garbage', 'security', 'parking', 'other'] as const;

/** A fixed monthly charge configured on a unit (service charge, garbage, parking…). */
export interface RecurringCharge {
  kind: (typeof RECURRING_CHARGE_KINDS)[number];
  description?: string;
  amount: number;
}

export const roundMoney = (value: number) => Math.round(value * 100) / 100;

export const sumLines = (lines: Pick<InvoiceLine, 'amount'>[]) => roundMoney(lines.reduce((total, line) => total + Number(line.amount || 0), 0));

/**
 * Lines for an invoice. Invoices created before line items existed carry only `amount`;
 * they read back as a single rent line so totals always agree with the stored amount.
 */
export const invoiceLines = (invoice: {amount: number | string; lineItems?: unknown; invoiceType?: string | null}): InvoiceLine[] => {
  const stored = Array.isArray(invoice.lineItems) ? (invoice.lineItems as InvoiceLine[]) : [];
  if (stored.length > 0) return stored.map((line) => ({...line, amount: Number(line.amount)}));
  return [{kind: 'rent', description: invoice.invoiceType && invoice.invoiceType !== 'rent' ? 'Move-in charges' : 'Rent', amount: Number(invoice.amount)}];
};

/** Lines for a new monthly invoice: rent plus the unit's recurring charges. */
export const monthlyInvoiceLines = (rent: number, recurring: RecurringCharge[] | null | undefined): InvoiceLine[] => [
  {kind: 'rent', description: 'Rent', amount: roundMoney(rent)},
  ...(recurring ?? [])
    .filter((charge) => Number(charge.amount) > 0)
    .map((charge) => ({
      kind: charge.kind,
      description: charge.description?.trim() || CHARGE_LABELS[charge.kind] || 'Charge',
      amount: roundMoney(Number(charge.amount)),
    })),
];

export const invoiceBalance = (invoice: {amount: number | string; amountPaid?: number | string | null}) =>
  Math.max(0, roundMoney(Number(invoice.amount) - Number(invoice.amountPaid ?? 0)));

/** Refundable security deposit portion carried on an invoice (trust liability, never rental income). */
export const invoiceDepositPortion = (invoice: {
  amount?: number | string | null;
  depositPortion?: number | string | null;
  invoiceType?: string | null;
}) => {
  const total = Math.max(0, Number(invoice.amount ?? 0));
  if (invoice.invoiceType === 'deposit') return roundMoney(total);
  return roundMoney(Math.max(0, Math.min(total, Number(invoice.depositPortion ?? 0))));
};

/** Rental/service income billed on an invoice, excluding refundable security deposits. */
export const nonDepositBilled = (invoice: {
  amount?: number | string | null;
  depositPortion?: number | string | null;
  invoiceType?: string | null;
}) => Math.max(0, roundMoney(Number(invoice.amount ?? 0) - invoiceDepositPortion(invoice)));

/** Rental/service cash collected on an invoice, protecting refundable deposits first. */
export const nonDepositCollected = (invoice: {
  amount?: number | string | null;
  amountPaid?: number | string | null;
  depositPortion?: number | string | null;
  invoiceType?: string | null;
}) => {
  const paid = Math.max(0, Number(invoice.amountPaid ?? 0));
  if (invoice.invoiceType === 'deposit') return 0;
  const deposit = Math.max(0, Number(invoice.depositPortion ?? 0));
  return Math.max(0, roundMoney(paid - Math.min(deposit, paid)));
};

export interface AllocatableInvoice {
  id: string;
  dueDate: string;
  amount: number | string;
  amountPaid?: number | string | null;
  status: string;
}

export interface Allocation {
  invoiceId: string;
  applied: number;
  /** True when this allocation brings the invoice's balance to zero. */
  settles: boolean;
}

/**
 * Applies a payment to a tenant's open invoices, oldest due date first (how Kenyan
 * landlords expect arrears to clear). A preferred invoice — the one the tenant chose to
 * pay — is filled first. Whatever is left over is returned as credit.
 */
export const allocatePayment = (amount: number, invoices: AllocatableInvoice[], preferredInvoiceId?: string) => {
  let remaining = roundMoney(amount);
  const open = invoices
    .filter((invoice) => invoice.status !== 'paid' && invoiceBalance(invoice) > 0)
    .sort((a, b) => {
      if (a.id === preferredInvoiceId) return -1;
      if (b.id === preferredInvoiceId) return 1;
      return a.dueDate.localeCompare(b.dueDate);
    });
  const allocations: Allocation[] = [];
  for (const invoice of open) {
    if (remaining <= 0) break;
    const balance = invoiceBalance(invoice);
    const applied = roundMoney(Math.min(balance, remaining));
    remaining = roundMoney(remaining - applied);
    allocations.push({invoiceId: invoice.id, applied, settles: applied >= balance});
  }
  return {allocations, credit: Math.max(0, remaining)};
};

/** Upper-case, no spaces, dashes, slashes or dots: "a-1 " and "A1" are the same account. */
export const normalizeAccountRef = (value: string | null | undefined) =>
  String(value ?? '')
    .toUpperCase()
    .replace(/[\s\-_/\\.#]+/g, '');

export interface PaybillCandidate {
  propertyId: string;
  /** Every reference a tenant might type for this unit: account ref, unit number, phone. */
  refs: Array<string | null | undefined>;
}

export type PaybillMatch =
  | {kind: 'matched'; propertyId: string}
  | {kind: 'ambiguous'; propertyIds: string[]}
  | {kind: 'unmatched'};

/**
 * Resolves the account number a tenant typed on the Paybill to one of the landlord's let
 * units. Exact matches only: guessing would put money on the wrong tenant's ledger, so
 * anything ambiguous goes to the landlord's unmatched queue instead.
 */
export const matchPaybillReference = (billRef: string | null | undefined, candidates: PaybillCandidate[]): PaybillMatch => {
  const wanted = normalizeAccountRef(billRef);
  if (!wanted) return {kind: 'unmatched'};
  const phoneTail = /^(?:\+?254|0)?([17]\d{8})$/.exec(wanted)?.[1];
  const hits = new Set<string>();
  for (const candidate of candidates) {
    for (const ref of candidate.refs) {
      const normalized = normalizeAccountRef(ref);
      if (!normalized) continue;
      if (normalized === wanted) hits.add(candidate.propertyId);
      else if (phoneTail && normalized.endsWith(phoneTail)) hits.add(candidate.propertyId);
    }
  }
  if (hits.size === 1) return {kind: 'matched', propertyId: [...hits][0]};
  if (hits.size > 1) return {kind: 'ambiguous', propertyIds: [...hits]};
  return {kind: 'unmatched'};
};

/** Daraja TransTime is YYYYMMDDHHmmss in Nairobi time (UTC+3, no DST). */
export const parseDarajaTime = (value?: string) => {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(value ?? '');
  if (!m) return null;
  return new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}+03:00`);
};

export const LATE_FEE_TYPES = ['none', 'flat', 'percent'] as const;
export type LateFeeType = (typeof LATE_FEE_TYPES)[number];

export interface LateFeePolicy {
  type: LateFeeType;
  /** KES for flat fees, percent of the unpaid rent for percent fees. */
  value: number;
  graceDays: number;
}

/**
 * The one-off penalty for an invoice that is still unpaid `graceDays` after its due date.
 * Charged on the unpaid balance (excluding earlier penalties), never on a paid invoice.
 */
export const lateFeeFor = (
  policy: LateFeePolicy | null | undefined,
  invoice: {
    amount: number | string;
    amountPaid?: number | string | null;
    depositPortion?: number | string | null;
    invoiceType?: string | null;
    status: string;
    dueDate: string;
    lineItems?: unknown;
  },
  daysOverdue: number,
) => {
  if (!policy || policy.type === 'none' || !(policy.value > 0)) return 0;
  if (invoice.status === 'paid' || invoice.invoiceType === 'deposit' || daysOverdue <= Math.max(0, policy.graceDays)) return 0;
  const lines = invoiceLines(invoice);
  if (lines.some((line) => line.kind === 'penalty')) return 0;
  const balance = invoiceBalance(invoice);
  if (balance <= 0) return 0;
  if (policy.type === 'flat') return roundMoney(policy.value);
  // Never penalize refundable security deposits on move-in invoices.
  const deposit = Math.max(0, Number(invoice.depositPortion ?? 0));
  const penaltyBase = Math.max(0, roundMoney(balance - deposit));
  if (penaltyBase <= 0) return 0;
  return roundMoney((penaltyBase * Math.min(policy.value, 100)) / 100);
};

/** Units consumed and the amount billed for a meter reading. Meter roll-backs are rejected. */
export const meterCharge = (previousReading: number, currentReading: number, ratePerUnit: number) => {
  if (!Number.isFinite(previousReading) || !Number.isFinite(currentReading) || currentReading < previousReading) {
    throw new Error('The new reading must be greater than or equal to the previous reading');
  }
  const units = roundMoney(currentReading - previousReading);
  return {units, amount: roundMoney(units * Math.max(0, ratePerUnit))};
};

export const AGING_BUCKETS = ['current', '1-30', '31-60', '61-90', '90+'] as const;
export type AgingBucket = (typeof AGING_BUCKETS)[number];

export const agingBucket = (daysOverdue: number): AgingBucket => {
  if (daysOverdue <= 0) return 'current';
  if (daysOverdue <= 30) return '1-30';
  if (daysOverdue <= 60) return '31-60';
  if (daysOverdue <= 90) return '61-90';
  return '90+';
};

/** RFC 4180 CSV. Cells that start with = + - @ are prefixed so spreadsheets don't run them as formulas. */
export const toCsv = (header: string[], rows: Array<Array<string | number | null | undefined>>) => {
  const cell = (value: string | number | null | undefined) => {
    if (value === null || value === undefined) return '';
    let text = String(value);
    if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return [header, ...rows].map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
};
