/**
 * Pure rules for agencies and lease terms: owner statements (collections − management fee −
 * expenses − payouts), rent escalation, and parsing imported M-Pesa / bank statements.
 */
import {addMonthsToBillingDate} from './rentInvoices';
import {
  nonDepositBilled,
  nonDepositCollected,
  normalizeAccountRef,
  roundMoney,
  type PaybillCandidate,
  type PaybillMatch,
} from './billing';

export interface StatementInvoice {
  propertyId: string;
  dueDate: string;
  amount: number | string;
  amountPaid: number | string;
  depositPortion?: number | string | null;
  invoiceType?: string | null;
}
export interface StatementExpense {
  propertyId?: string | null;
  expenseDate: string;
  amount: number | string;
}
export interface StatementPayout {
  paidOn: string;
  amount: number | string;
}

export interface OwnerStatementTotals {
  /** What the owner was owed before `from` and had not been paid. */
  opening: number;
  billed: number;
  collected: number;
  commission: number;
  expenses: number;
  /** collected − commission − expenses for the period. */
  net: number;
  payouts: number;
  /** opening + net − payouts: still to remit to the owner. */
  closing: number;
}

const sum = (values: number[]) => roundMoney(values.reduce((total, value) => total + value, 0));

/**
 * One owner's statement for [from, to]. Collections are counted on invoices due in the
 * period (as the reports do); the management fee is charged on what was collected, at the
 * unit's building rate when set, otherwise the landlord's rate.
 */
export const ownerStatement = (input: {
  from: string;
  to: string;
  invoices: StatementInvoice[];
  expenses: StatementExpense[];
  payouts: StatementPayout[];
  feePercentFor: (propertyId: string) => number;
}): OwnerStatementTotals => {
  const inPeriod = (date: string) => date >= input.from && date <= input.to;
  const before = (date: string) => date < input.from;
  // Security/Accounting (CRIT-09): Refundable security deposits are trust liabilities,
  // never rental income, so agency commission % is charged strictly on non-deposit rent collected.
  const collectedOf = (invoice: StatementInvoice) => nonDepositCollected(invoice);
  const billedOf = (invoice: StatementInvoice) => nonDepositBilled(invoice);
  const fee = (invoice: StatementInvoice) => (collectedOf(invoice) * Math.max(0, Math.min(100, input.feePercentFor(invoice.propertyId)))) / 100;

  const netOf = (invoices: StatementInvoice[], expenses: StatementExpense[]) =>
    sum(invoices.map((i) => collectedOf(i) - fee(i))) - sum(expenses.map((e) => Number(e.amount)));

  const earlierInvoices = input.invoices.filter((i) => before(String(i.dueDate)));
  const earlierExpenses = input.expenses.filter((e) => before(String(e.expenseDate)));
  const earlierPayouts = input.payouts.filter((p) => before(String(p.paidOn)));
  const opening = roundMoney(netOf(earlierInvoices, earlierExpenses) - sum(earlierPayouts.map((p) => Number(p.amount))));

  const invoices = input.invoices.filter((i) => inPeriod(String(i.dueDate)));
  const expenses = input.expenses.filter((e) => inPeriod(String(e.expenseDate)));
  const payouts = sum(input.payouts.filter((p) => inPeriod(String(p.paidOn))).map((p) => Number(p.amount)));
  const collected = sum(invoices.map(collectedOf));
  const commission = sum(invoices.map(fee));
  const expenseTotal = sum(expenses.map((e) => Number(e.amount)));
  const net = roundMoney(collected - commission - expenseTotal);
  return {
    opening,
    billed: sum(invoices.map(billedOf)),
    collected,
    commission,
    expenses: expenseTotal,
    net,
    payouts,
    closing: roundMoney(opening + net - payouts),
  };
};

/** Rent after one escalation step, rounded to the nearest shilling. */
export const escalatedRent = (rent: number, percent: number) => Math.round(rent * (1 + Math.max(0, percent) / 100));

/** The escalation date after `date`, `intervalMonths` later (same day of month, clamped). */
export const nextEscalationAfter = (date: string, intervalMonths: number) => addMonthsToBillingDate(date, Math.max(1, Math.floor(intervalMonths)));

/* Statement import ----------------------------------------------------------- */

export interface StatementRow {
  reference: string;
  date: string | null;
  amount: number;
  accountRef: string | null;
  payerName: string | null;
  narration: string;
}

/** RFC 4180-ish CSV parser (quoted cells, escaped quotes, CRLF). */
export const parseCsv = (text: string): string[][] => {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const input = text.replace(/^﻿/, '');
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quoted) {
      if (ch === '"' && input[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && input[i + 1] === '\n') i += 1;
      row.push(cell);
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
};

/** Parses KES/USD/GBP/EUR formatted numbers including "15,000.00", "1.250,50", and "850,00". */
export const parseAmount = (value: string | undefined) => {
  const raw = String(value ?? '').replace(/[^\d.,\-]/g, '').trim();
  if (!raw) return 0;
  let normalized = raw;
  const lastComma = raw.lastIndexOf(',');
  const lastDot = raw.lastIndexOf('.');
  if (lastComma > -1 && lastDot > -1) {
    // Whichever appears last is the decimal separator (e.g. "1.250,50" vs "1,250.50")
    normalized = lastComma > lastDot ? raw.replace(/\./g, '').replace(',', '.') : raw.replace(/,/g, '');
  } else if (lastComma > -1) {
    // Single comma with 1-2 trailing digits -> European decimal (e.g. "850,00" -> "850.00"); otherwise thousands separator
    const decimals = raw.slice(lastComma + 1);
    const commaCount = (raw.match(/,/g) || []).length;
    normalized = commaCount === 1 && decimals.length >= 1 && decimals.length <= 2 ? raw.replace(',', '.') : raw.replace(/,/g, '');
  }
  const amount = Number(normalized);
  return Number.isFinite(amount) ? amount : 0;
};

/** dd/mm/yyyy, mm/dd/yyyy (when day > 12), dd-mm-yyyy, yyyy-mm-dd → YYYY-MM-DD. */
export const parseStatementDate = (value: string | undefined) => {
  const text = String(value ?? '').trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(text);
  if (m) {
    const month = Number(m[2]);
    const day = Number(m[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    }
    return null;
  }
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/.exec(text);
  if (m) {
    const first = Number(m[1]);
    const second = Number(m[2]);
    let day = first;
    let month = second;
    // Handle US MM/DD/YYYY unambiguously when the second field is > 12 and the first is a valid month
    if (second > 12 && first >= 1 && first <= 12) {
      month = first;
      day = second;
    }
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${m[3]}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
    return null;
  }
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
};

export interface ColumnMap {
  reference: number;
  date: number;
  amount: number;
  accountRef?: number;
  payerName?: number;
  narration?: number;
}

const findColumn = (header: string[], ...patterns: RegExp[]) => {
  for (const pattern of patterns) {
    const index = header.findIndex((h) => pattern.test(h.trim()));
    if (index >= 0) return index;
  }
  return -1;
};

/**
 * Guesses the columns of an M-Pesa organisation-portal statement ("Receipt No.",
 * "Completion Time", "Paid In", "A/C No.", "Other Party Info") or a typical bank export.
 */
export const detectColumns = (header: string[]): ColumnMap | null => {
  const reference = findColumn(header, /^receipt\s*no/i, /transaction\s*(id|ref)/i, /^ref/i, /reference/i);
  const date = findColumn(header, /completion\s*time/i, /^(transaction|value|posting)?\s*date/i, /date/i);
  const amount = findColumn(header, /^paid\s*in/i, /^(credit|cr|deposit|money\s*in)/i, /amount/i);
  if (reference < 0 || date < 0 || amount < 0) return null;
  const accountRef = findColumn(header, /^a\/?c\s*no/i, /account\s*(no|number|ref)/i, /bill\s*ref/i);
  const payerName = findColumn(header, /other\s*party/i, /payer|customer|name/i);
  const narration = findColumn(header, /^details$/i, /narration|description|particulars|remarks/i);
  return {
    reference,
    date,
    amount,
    ...(accountRef >= 0 ? {accountRef} : {}),
    ...(payerName >= 0 ? {payerName} : {}),
    ...(narration >= 0 ? {narration} : {}),
  };
};

/** "254712***678 - JANE DOE" → "JANE DOE". */
const cleanPayer = (value: string) => value.replace(/^[\d*+\s]+-\s*/, '').trim();

/** Money-in rows of a statement. Rows without a positive amount or reference are skipped. */
export const statementRows = (rows: string[][], columns: ColumnMap): StatementRow[] =>
  rows
    .map((cells) => {
      const amount = parseAmount(cells[columns.amount]);
      const reference = String(cells[columns.reference] ?? '').trim().toUpperCase();
      return {
        reference,
        date: parseStatementDate(cells[columns.date]),
        amount: roundMoney(amount),
        accountRef: columns.accountRef !== undefined ? String(cells[columns.accountRef] ?? '').trim() || null : null,
        payerName: columns.payerName !== undefined ? cleanPayer(String(cells[columns.payerName] ?? '')) || null : null,
        narration: columns.narration !== undefined ? String(cells[columns.narration] ?? '').trim() : '',
      };
    })
    .filter((row) => row.amount > 0 && row.reference.length >= 4);

/**
 * Bank narrations bury the account number in free text ("MPS 0712345678 A12 JANE"). Each
 * word is tried as an account number; only a single unit matching is accepted.
 */
export const matchNarration = (narration: string, candidates: PaybillCandidate[], match: (ref: string, c: PaybillCandidate[]) => PaybillMatch): PaybillMatch => {
  const hits = new Set<string>();
  for (const token of narration.split(/[\s,;:|]+/)) {
    if (normalizeAccountRef(token).length < 2) continue;
    const result = match(token, candidates);
    if (result.kind === 'matched') hits.add(result.propertyId);
    if (result.kind === 'ambiguous') result.propertyIds.forEach((id) => hits.add(id));
  }
  if (hits.size === 1) return {kind: 'matched', propertyId: [...hits][0]};
  if (hits.size > 1) return {kind: 'ambiguous', propertyIds: [...hits]};
  return {kind: 'unmatched'};
};
