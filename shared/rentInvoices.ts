import type {RentPaymentStatus} from './rentUtils';
import {monthlyInvoiceLines, sumLines, type RecurringCharge} from './billing';

export interface RentableProperty {
  id: string;
  landlordId: string;
  platformId?: string | null;
  tenantId?: string | null;
  price: number | string;
  status: string;
  type: string;
  recurringCharges?: RecurringCharge[] | null;
  /** Day of the month rent falls due under the active lease (1–28). Defaults to the 1st. */
  dueDay?: number | null;
}

export interface RentPaymentRow {
  id: string;
  propertyId: string;
  tenantId: string;
  dueDate: string;
  status: string;
}

/** Billing runs on Kenyan calendar days regardless of the server's timezone (Vercel is UTC). */
export const BILLING_TIME_ZONE = 'Africa/Nairobi';

const pad = (value: number) => String(value).padStart(2, '0');

/** Calendar parts of `date` as seen in Nairobi. */
export const billingCalendarParts = (date = new Date()) => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: BILLING_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return {year: get('year'), monthIndex: get('month') - 1, day: get('day')};
};

/** Today's date (YYYY-MM-DD) in Nairobi. */
export const billingToday = (date = new Date()) => {
  const {year, monthIndex, day} = billingCalendarParts(date);
  return `${year}-${pad(monthIndex + 1)}-${pad(day)}`;
};

export const billingMonthKey = (dueDate: string) => String(dueDate).slice(0, 7);

/**
 * First day of the given month as YYYY-MM-DD. Built as a string on purpose: the old
 * `new Date(y, m, 1).toISOString()` shifted to the previous day in any timezone ahead
 * of UTC (e.g. Nairobi), dating November invoices October 31.
 */
export const dueDateForMonth = (year: number, monthIndex: number, dueDay = 1) => {
  const normalizedYear = year + Math.floor(monthIndex / 12);
  const normalizedMonth = ((monthIndex % 12) + 12) % 12;
  return `${normalizedYear}-${pad(normalizedMonth + 1)}-${pad(clampDueDay(dueDay))}`;
};

/** Leases allow due days 1–28 so every month has one. */
export const clampDueDay = (dueDay: number | null | undefined) =>
  Number.isInteger(dueDay) ? Math.min(28, Math.max(1, Number(dueDay))) : 1;

export const currentBillingDueDate = (reference = new Date(), dueDay = 1) => {
  const {year, monthIndex} = billingCalendarParts(reference);
  return dueDateForMonth(year, monthIndex, dueDay);
};

export const nextBillingDueDate = (reference = new Date(), dueDay = 1) => {
  const {year, monthIndex} = billingCalendarParts(reference);
  return dueDateForMonth(year, monthIndex + 1, dueDay);
};

/** YYYY-MM-DD that is `days` after today in Nairobi. */
export const billingDateInDays = (days: number, reference = new Date()) => {
  const {year, monthIndex, day} = billingCalendarParts(reference);
  const date = new Date(Date.UTC(year, monthIndex, day + days));
  return date.toISOString().split('T')[0];
};

/**
 * Adds `monthsOffset` calendar months to a YYYY-MM-DD date while keeping the same day of month
 * (clamped to the target month's last day, e.g., Jan 31 + 1 month -> Feb 28/29).
 */
export const addMonthsToBillingDate = (isoDate: string, monthsOffset: number): string => {
  const [y, m, d] = isoDate.split('-').map(Number);
  const totalMonths = y * 12 + (m - 1) + monthsOffset;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonthIndex = ((totalMonths % 12) + 12) % 12;
  const lastDayOfTargetMonth = new Date(Date.UTC(targetYear, targetMonthIndex + 1, 0)).getUTCDate();
  const clampedDay = Math.min(d || 1, lastDayOfTargetMonth);
  return `${targetYear}-${pad(targetMonthIndex + 1)}-${pad(clampedDay)}`;
};

/** Signed whole-day difference `dueDate - today` (e.g., 2 when rent is due in 2 days, -1 when 1 day overdue). */
export const daysUntilDueDate = (dueDate: string, today = billingToday()): number => {
  const [dy, dm, dd] = String(dueDate).slice(0, 10).split('-').map(Number);
  const [ty, tm, td] = String(today).slice(0, 10).split('-').map(Number);
  const dueUtc = Date.UTC(dy, dm - 1, dd);
  const todayUtc = Date.UTC(ty, tm - 1, td);
  return Math.round((dueUtc - todayUtc) / 86_400_000);
};

export const invoiceStatusForDueDate = (dueDate: string, today = billingToday()): RentPaymentStatus =>
  dueDate < today ? 'overdue' : 'pending';

export const propertyHasInvoiceForMonth = (
  payments: RentPaymentRow[],
  propertyId: string,
  monthKey: string,
) => payments.some((p) => p.propertyId === propertyId && billingMonthKey(p.dueDate) === monthKey);

export const isRentableUnit = (property: RentableProperty) =>
  property.status === 'rented' && Boolean(property.tenantId) && property.type !== 'bnb';

/**
 * The invoice always belongs to the property's owner and platform. Taking these from the
 * caller (the old signature) let a manager or admin who loaded the dashboard first become
 * the invoice's landlord — and therefore the Stripe/M-Pesa payout destination.
 */
export const buildRentInvoicePayload = (property: RentableProperty, tenantId: string, dueDate: string) => {
  // Rent plus the unit's fixed monthly charges (service charge, garbage…), itemised.
  const lineItems = monthlyInvoiceLines(Number(property.price || 0), property.recurringCharges);
  return {
    landlordId: property.landlordId,
    platformId: property.platformId ?? null,
    tenantId: tenantId.trim().toLowerCase(),
    propertyId: property.id,
    amount: sumLines(lineItems),
    lineItems,
    dueDate,
    status: invoiceStatusForDueDate(dueDate),
    createdAt: new Date().toISOString(),
  };
};
