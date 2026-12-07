import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {matchPaybillReference} from '../../shared/billing';
import {
  detectColumns,
  escalatedRent,
  matchNarration,
  nextEscalationAfter,
  ownerStatement,
  parseCsv,
  parseStatementDate,
  statementRows,
} from '../../shared/ownerStatement';
import {clampDueDay, currentBillingDueDate, dueDateForMonth, nextBillingDueDate} from '../../shared/rentInvoices';

describe('ownerStatement', () => {
  const base = {
    from: '2026-11-01',
    to: '2026-11-30',
    feePercentFor: (propertyId: string) => (propertyId === 'b-unit' ? 5 : 10),
  };

  it('nets collections against the management fee, expenses and payouts', () => {
    const totals = ownerStatement({
      ...base,
      invoices: [
        {propertyId: 'a-unit', dueDate: '2026-11-05', amount: 20000, amountPaid: 20000},
        {propertyId: 'b-unit', dueDate: '2026-11-05', amount: 10000, amountPaid: 4000},
      ],
      expenses: [{propertyId: 'a-unit', expenseDate: '2026-11-10', amount: 1500}],
      payouts: [{paidOn: '2026-11-20', amount: 15000}],
    });
    assert.deepEqual(totals, {
      opening: 0,
      billed: 30000,
      collected: 24000,
      commission: 2200, // 10% of 20,000 + 5% of 4,000
      expenses: 1500,
      net: 20300,
      payouts: 15000,
      closing: 5300,
    });
  });

  it('carries unpaid balances from before the period as the opening balance', () => {
    const totals = ownerStatement({
      ...base,
      invoices: [
        {propertyId: 'a-unit', dueDate: '2026-10-05', amount: 10000, amountPaid: 10000},
        {propertyId: 'a-unit', dueDate: '2026-11-05', amount: 10000, amountPaid: 0},
      ],
      expenses: [],
      payouts: [{paidOn: '2026-10-25', amount: 4000}],
    });
    assert.equal(totals.opening, 5000); // 10,000 − 1,000 fee − 4,000 paid out
    assert.equal(totals.closing, 5000);
  });
});

describe('lease due days and escalation', () => {
  it('bills on the lease due day, clamped to 1–28', () => {
    assert.equal(dueDateForMonth(2026, 10, 15), '2026-11-15');
    assert.equal(dueDateForMonth(2026, 1, 31), '2026-02-28');
    assert.equal(clampDueDay(0), 1);
    assert.equal(clampDueDay(undefined), 1);
    const ref = new Date('2026-11-20T09:00:00Z');
    assert.equal(currentBillingDueDate(ref, 5), '2026-11-05');
    assert.equal(nextBillingDueDate(ref, 5), '2026-12-05');
    assert.equal(currentBillingDueDate(ref), '2026-11-01');
  });

  it('raises rent by the percentage and schedules the next step', () => {
    assert.equal(escalatedRent(25000, 7.5), 26875);
    assert.equal(escalatedRent(25000, 0), 25000);
    assert.equal(nextEscalationAfter('2026-01-31', 12), '2027-01-31');
    assert.equal(nextEscalationAfter('2026-08-31', 6), '2027-02-28');
  });
});

describe('statement import', () => {
  const MPESA_ORG = [
    '"Receipt No.","Completion Time","Initiation Time","Details","Transaction Status","Paid In","Withdrawn","Balance","Balance Confirmed","Reason Type","Other Party Info","Linked Transaction ID","A/C No."',
    '"SLK4H7XQ2P","01-12-2026 08:30:15","01-12-2026 08:30:15","Pay Bill from 2547****678 - JANE DOE Acc. A1","Completed","15,000.00","","15,000.00","true","Pay Bill Online","254712***678 - JANE DOE","","A1"',
    '"SLK4H7XQ2Q","01-12-2026 09:00:00","01-12-2026 09:00:00","Business Charges","Completed","","50.00","14,950.00","true","Pay Bill Charge","","",""',
  ].join('\r\n');

  it('detects M-Pesa organisation statement columns and keeps money-in rows only', () => {
    const [header, ...rows] = parseCsv(MPESA_ORG);
    const columns = detectColumns(header);
    assert.ok(columns);
    assert.deepEqual(statementRows(rows, columns!), [
      {reference: 'SLK4H7XQ2P', date: '2026-12-01', amount: 15000, accountRef: 'A1', payerName: 'JANE DOE', narration: 'Pay Bill from 2547****678 - JANE DOE Acc. A1'},
    ]);
  });

  it('parses quoted cells with commas and escaped quotes', () => {
    assert.deepEqual(parseCsv('a,"b, c","say ""hi"""\n1,2,3\n'), [['a', 'b, c', 'say "hi"'], ['1', '2', '3']]);
  });

  it('reads common statement date formats', () => {
    assert.equal(parseStatementDate('2026-12-01 10:00'), '2026-12-01');
    assert.equal(parseStatementDate('01/12/2026'), '2026-12-01');
    assert.equal(parseStatementDate('nonsense'), null);
  });

  it('finds the account number inside a bank narration, but never guesses', () => {
    const candidates = [
      {propertyId: 'a1', refs: ['A1']},
      {propertyId: 'b2', refs: ['B2']},
    ];
    assert.deepEqual(matchNarration('MPS 0712000000 A1 JANE DOE', candidates, matchPaybillReference), {kind: 'matched', propertyId: 'a1'});
    assert.equal(matchNarration('RENT A1 AND B2', candidates, matchPaybillReference).kind, 'ambiguous');
    assert.equal(matchNarration('SALARY DECEMBER', candidates, matchPaybillReference).kind, 'unmatched');
  });
});
