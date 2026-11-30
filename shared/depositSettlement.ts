/**
 * Pure Kenyan tenancy deposit, move-in billing, move-out damage deduction,
 * and M-Pesa confirmation-code parsing helpers shared between backend and frontend.
 */

export type MpesaAccountType = 'phone' | 'paybill' | 'till';

export type DepositStatus =
  | 'none'
  | 'unpaid'
  | 'held'
  | 'partially_refunded'
  | 'refunded'
  | 'forfeited';

export type DepositRefundStatus = 'none' | 'pending' | 'refunded' | 'settled';

export type InvoiceType = 'rent' | 'deposit' | 'move_in';

export type DeductionCategory =
  | 'damages'
  | 'repairs'
  | 'cleaning'
  | 'utilities'
  | 'unpaid_rent'
  | 'other';

export interface MoveOutDeduction {
  id: string;
  category: DeductionCategory;
  description: string;
  amount: number;
}

export const DEDUCTION_CATEGORY_LABELS: Record<DeductionCategory, string> = {
  damages: 'Property damages',
  repairs: 'Repairs & replacements',
  cleaning: 'Painting & deep cleaning',
  utilities: 'Unpaid water / electricity',
  unpaid_rent: 'Unpaid rent arrears',
  other: 'Other deduction',
};

export interface MoveOutSettlementSummary {
  depositHeld: number;
  totalDeductions: number;
  refundDue: number;
  tenantOwes: number;
  resultingDepositStatus: DepositStatus;
}

const roundMoney = (value: number) => Math.max(0, Math.round((Number(value) || 0) * 100) / 100);

/**
 * Calculates the net security deposit settlement at move-out after itemized
 * damage/repair/utility/arrears deductions.
 *
 * Example (Kenya standard):
 *   depositHeld = 10,000, deductions = [2,500 broken lock, 1,000 unpaid water]
 *   -> totalDeductions = 3,500, refundDue = 6,500, tenantOwes = 0, status = 'partially_refunded'
 */
export function calculateMoveOutSettlement(
  depositHeldRaw: number,
  deductions: ReadonlyArray<{ amount: number }>,
): MoveOutSettlementSummary {
  const depositHeld = roundMoney(depositHeldRaw);
  const totalDeductions = roundMoney(
    deductions.reduce((sum, item) => sum + roundMoney(item.amount), 0),
  );
  const refundDue = roundMoney(Math.max(0, depositHeld - totalDeductions));
  const tenantOwes = roundMoney(Math.max(0, totalDeductions - depositHeld));

  let resultingDepositStatus: DepositStatus = 'none';
  if (depositHeld > 0) {
    if (totalDeductions <= 0) {
      resultingDepositStatus = 'refunded';
    } else if (refundDue > 0) {
      resultingDepositStatus = 'partially_refunded';
    } else {
      resultingDepositStatus = 'forfeited';
    }
  }

  return {
    depositHeld,
    totalDeductions,
    refundDue,
    tenantOwes,
    resultingDepositStatus,
  };
}

/**
 * Extracts a Safaricom M-Pesa confirmation code (typically 10 uppercase alphanumeric
 * characters, e.g. `SKL4ABC123`) from either a bare code or a full pasted M-Pesa SMS
 * like `"SKL4ABC123 Confirmed. Ksh10,000.00 sent to JANE DOE..."`.
 */
export function extractMpesaCodeFromText(raw: string): string | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;

  // Bare code entered directly (8–12 uppercase letters/digits with at least one digit & letter)
  const compact = trimmed.toUpperCase().replace(/\s+/g, '');
  if (/^[A-Z0-9]{8,12}$/.test(compact) && /[A-Z]/.test(compact) && /\d/.test(compact)) {
    return compact;
  }

  // Standard Safaricom SMS starts with the transaction code before "Confirmed"
  const smsStart = trimmed.match(/\b([A-Z0-9]{8,12})\s+confirmed\b/i);
  if (smsStart?.[1]) {
    const candidate = smsStart[1].toUpperCase();
    if (/[A-Z]/.test(candidate) && /\d/.test(candidate)) return candidate;
  }

  // Fallback: first standalone 10-character alphanumeric token containing both letters and digits
  const tokens = trimmed.toUpperCase().match(/\b[A-Z0-9]{10}\b/g) ?? [];
  for (const token of tokens) {
    if (/[A-Z]/.test(token) && /\d/.test(token)) return token;
  }

  return null;
}

/**
 * Formats a clear Kenyan move-in breakdown (e.g. Deposit KES 10,000 + 1st month rent KES 10,000 = KES 20,000).
 */
export function summarizeMoveInTotal(input: {
  monthlyRent: number;
  depositAmount: number;
  rentMonths?: number;
}) {
  const rent = roundMoney(input.monthlyRent);
  const deposit = roundMoney(input.depositAmount);
  const months = Math.max(0, Math.floor(Number(input.rentMonths ?? 1) || 0));
  const rentTotal = roundMoney(rent * months);
  const grandTotal = roundMoney(deposit + rentTotal);
  return {
    deposit,
    rentTotal,
    months,
    grandTotal,
  };
}
