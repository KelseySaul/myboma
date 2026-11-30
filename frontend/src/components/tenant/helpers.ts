import { downloadReceiptPdf } from '../../lib/receiptPdf';

export interface RentPayment {
  id: string;
  tenantId: string;
  propertyId: string;
  landlordId: string;
  amount: number;
  invoiceType?: 'rent' | 'deposit' | 'move_in';
  depositPortion?: number;
  status: 'paid' | 'pending' | 'overdue' | 'verifying';
  dueDate: string;
  paidAt?: string;
  receiptUrl?: string;
  providerReference?: string;
  paymentProvider?: string;
  paymentMetadata?: Record<string, unknown> | null;
}

export interface MaintenanceRequest {
  id: string;
  title: string;
  description: string;
  status: 'pending' | 'in-progress' | 'resolved';
  priority: 'low' | 'medium' | 'high' | 'urgent';
  createdAt: string;
}

export interface TenantProperty {
  id: string;
  landlordId: string;
  title: string;
  location: string;
  unitNumber?: string | null;
}

export interface TenantLandlord {
  uid: string;
  displayName: string;
  email: string;
  phone?: string;
  bankName?: string;
  bankAccountNumber?: string;
  bankAccountName?: string;
  rentPayoutMethod?: 'cash' | 'mpesa' | 'bank' | null;
  cashPayoutNotes?: string | null;
  mpesaSettlementPhone?: string | null;
  mpesaAccountType?: 'phone' | 'paybill' | 'till' | null;
  mpesaPaybillNumber?: string | null;
  mpesaPaybillAccount?: string | null;
  mpesaTillNumber?: string | null;
  rentOnlineCheckoutEnabled?: boolean;
  /** Landlord saved their own Daraja keys: an STK prompt pays their Till / Paybill directly. */
  mpesaStkEnabled?: boolean;
}

export interface TenantLease {
  id: string;
  propertyId: string;
  status: string;
  startDate: string;
  endDate?: string | null;
  rentAmount: number | string;
  depositAmount?: number | string;
  depositStatus?: 'none' | 'unpaid' | 'held' | 'partially_refunded' | 'refunded' | 'forfeited';
  depositPaidAt?: string | null;
  moveOutDeductions?: Array<{ id: string; category: string; description: string; amount: number }>;
  depositDeductionsTotal?: number | string;
  depositRefundAmount?: number | string;
  depositBalanceOwed?: number | string;
  depositRefundStatus?: 'none' | 'pending' | 'refunded' | 'settled';
  depositRefundMethod?: 'mpesa' | 'bank' | 'cash' | null;
  depositRefundReference?: string | null;
  depositRefundedAt?: string | null;
  moveOutNotes?: string | null;
}

export interface TenantNotification {
  id: string;
  title: string;
  message: string;
  type: string;
  createdAt: string;
  read: boolean;
}

export const formatMoney = (amount: number | string) => `KES ${Number(amount || 0).toLocaleString('en-KE')}`;

/** Dates from the API are either YYYY-MM-DD or ISO timestamps. */
export const parseDate = (value: string) => {
  const plain = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return plain ? new Date(Number(plain[1]), Number(plain[2]) - 1, Number(plain[3])) : new Date(value);
};

export const formatDate = (value?: string | null) =>
  value ? parseDate(value).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

/** Whole days from today until the date (negative = in the past). */
export const daysUntil = (value: string) => {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const due = parseDate(value);
  due.setHours(0, 0, 0, 0);
  return Math.round((due.getTime() - today.getTime()) / 86_400_000);
};

export const isOverdue = (payment: RentPayment) =>
  payment.status === 'overdue' || (payment.status === 'pending' && daysUntil(payment.dueDate) < 0);

export type RentState =
  | { kind: 'none' }
  | { kind: 'paid' }
  | { kind: 'verifying'; payment: RentPayment }
  | { kind: 'overdue'; payment: RentPayment; total: number; count: number; days: number }
  | { kind: 'due'; payment: RentPayment; days: number };

/** What the tenant needs to know right now about their rent. */
export function rentState(payments: RentPayment[]): RentState {
  if (payments.length === 0) return { kind: 'none' };
  const unpaid = payments
    .filter((p) => p.status === 'pending' || p.status === 'overdue')
    .sort((a, b) => parseDate(a.dueDate).getTime() - parseDate(b.dueDate).getTime());
  const overdue = unpaid.filter(isOverdue);
  if (overdue.length) {
    return {
      kind: 'overdue',
      payment: overdue[0],
      total: overdue.reduce((sum, p) => sum + Number(p.amount || 0), 0),
      count: overdue.length,
      days: Math.abs(daysUntil(overdue[0].dueDate)),
    };
  }
  if (unpaid.length) return { kind: 'due', payment: unpaid[0], days: daysUntil(unpaid[0].dueDate) };
  const verifying = payments.find((p) => p.status === 'verifying');
  if (verifying) return { kind: 'verifying', payment: verifying };
  return { kind: 'paid' };
}

export const dueLabel = (days: number) =>
  days === 0 ? 'Due today' : days === 1 ? 'Due tomorrow' : days > 1 ? `Due in ${days} days` : `${Math.abs(days)} days late`;

export const STATUS_LABELS: Record<RentPayment['status'], string> = {
  paid: 'Paid',
  pending: 'Unpaid',
  overdue: 'Overdue',
  verifying: 'Being checked',
};

export const PRIORITY_LABELS: Record<MaintenanceRequest['priority'], string> = {
  low: 'Can wait',
  medium: 'Soon',
  high: 'Urgent',
  urgent: 'Emergency',
};

export const REPAIR_STATUS_LABELS: Record<MaintenanceRequest['status'], string> = {
  pending: 'Reported',
  'in-progress': 'Being fixed',
  resolved: 'Fixed',
};

const receiptReference = (payment: RentPayment) =>
  payment.providerReference?.toLowerCase().startsWith('manual-')
    ? `MANUAL-${payment.providerReference.split('-').pop()}`
    : payment.providerReference || payment.id;

/** Downloads a branded MyBoma PDF receipt itemising what the tenant paid for. */
export function downloadRentReceipt(payment: RentPayment, tenantName: string, tenantEmail: string, propertyTitle?: string) {
  const home = propertyTitle || 'Your home';
  const deposit = Math.max(0, Math.min(Number(payment.depositPortion) || 0, payment.amount));
  const month = new Date(payment.dueDate).toLocaleDateString('en-KE', { month: 'long', year: 'numeric' });
  const items =
    payment.invoiceType === 'deposit'
      ? [{ description: 'Security deposit', detail: home, amount: payment.amount }]
      : deposit > 0
        ? [
            { description: `Rent — ${month}`, detail: home, amount: payment.amount - deposit },
            { description: 'Security deposit', detail: home, amount: deposit },
          ]
        : [{ description: `Rent — ${month}`, detail: home, amount: payment.amount }];
  return downloadReceiptPdf({
    title: 'Rent receipt',
    receiptNumber: receiptReference(payment),
    issuedAt: payment.paidAt,
    status: 'Paid',
    billedTo: { name: tenantName, email: tenantEmail, extra: [home] },
    items,
    meta: [
      ['Due date', formatDate(payment.dueDate)],
      ['Paid on', formatDate(payment.paidAt)],
      ['Paid with', payment.paymentProvider || 'Not recorded'],
      ['Reference', receiptReference(payment)],
    ],
    fileName: `MyBoma-receipt-${receiptReference(payment)}`,
  });
}

/** Payment providers redirect back here; native apps use the public site. */
export const returnUrl = (query: string, isNative: boolean) =>
  `${isNative ? 'https://myboma.org' : window.location.origin}/?${query}`;
