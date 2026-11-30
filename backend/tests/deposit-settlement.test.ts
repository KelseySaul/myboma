import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {
  calculateMoveOutSettlement,
  extractMpesaCodeFromText,
  summarizeMoveInTotal,
} from '../../shared/depositSettlement.ts';

describe('Kenyan security deposit & move-out settlement', () => {
  it('calculates move-in total (10k deposit + 10k first month = 20k)', () => {
    const res = summarizeMoveInTotal({monthlyRent: 10000, depositAmount: 10000, rentMonths: 1});
    assert.equal(res.deposit, 10000);
    assert.equal(res.rentTotal, 10000);
    assert.equal(res.grandTotal, 20000);
  });

  it('refunds full 10k deposit when there are no move-out damages or arrears', () => {
    const res = calculateMoveOutSettlement(10000, []);
    assert.equal(res.depositHeld, 10000);
    assert.equal(res.totalDeductions, 0);
    assert.equal(res.refundDue, 10000);
    assert.equal(res.tenantOwes, 0);
    assert.equal(res.resultingDepositStatus, 'refunded');
  });

  it('calculates partial refund after damage and utility deductions', () => {
    const res = calculateMoveOutSettlement(10000, [
      {amount: 2500}, // broken window
      {amount: 1000}, // unpaid water bill
    ]);
    assert.equal(res.totalDeductions, 3500);
    assert.equal(res.refundDue, 6500);
    assert.equal(res.tenantOwes, 0);
    assert.equal(res.resultingDepositStatus, 'partially_refunded');
  });

  it('calculates balance owed by tenant when deductions exceed held deposit', () => {
    const res = calculateMoveOutSettlement(10000, [
      {amount: 8000}, // damages
      {amount: 4500}, // unpaid rent arrears
    ]);
    assert.equal(res.totalDeductions, 12500);
    assert.equal(res.refundDue, 0);
    assert.equal(res.tenantOwes, 2500);
    assert.equal(res.resultingDepositStatus, 'forfeited');
  });
});

describe('M-Pesa confirmation code extraction', () => {
  it('accepts bare M-Pesa confirmation codes', () => {
    assert.equal(extractMpesaCodeFromText('skl4abc123'), 'SKL4ABC123');
    assert.equal(extractMpesaCodeFromText('  TKA92B7XY1 '), 'TKA92B7XY1');
  });

  it('extracts M-Pesa code from a full pasted Safaricom confirmation SMS', () => {
    const sms =
      'SKL4ABC123 Confirmed. Ksh20,000.00 sent to JANE WANJIKU 0712345678 on 30/11/26 at 10:15 AM. New M-PESA balance is Ksh5,200.00.';
    assert.equal(extractMpesaCodeFromText(sms), 'SKL4ABC123');
  });

  it('rejects plain words without digits or too-short inputs', () => {
    assert.equal(extractMpesaCodeFromText('CONFIRMED'), null);
    assert.equal(extractMpesaCodeFromText('1234'), null);
    assert.equal(extractMpesaCodeFromText(''), null);
  });
});
