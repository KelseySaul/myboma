import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {
  invoiceDepositPortion,
  lateFeeFor,
  nonDepositBilled,
  nonDepositCollected,
} from '../../shared/billing';
import {ownerStatement, parseAmount, parseStatementDate} from '../../shared/ownerStatement';
import {phoneSchema} from '../server/http/schemas';
import {normalizePhoneNumber} from '../server/services/firebaseAuth';
import {verifyMpesaCallback} from '../server/helpers';

// Allow importing pure payment helper functions without opening any database connection.
process.env.DATABASE_URL ??= 'postgres://test:test@127.0.0.1:5432/myboma_unit_test';

describe('CRIT-09: Refundable security deposit exclusion from revenue & agency commission', () => {
  it('excludes deposit portion from billed and collected rent helpers', () => {
    const moveIn = {
      amount: 50000,
      amountPaid: 50000,
      depositPortion: 25000,
      invoiceType: 'move_in',
    };
    assert.equal(invoiceDepositPortion(moveIn), 25000);
    assert.equal(nonDepositBilled(moveIn), 25000);
    assert.equal(nonDepositCollected(moveIn), 25000);

    // Partial move-in payment protects refundable deposit first before recognizing rent income
    const partialMoveIn = {...moveIn, amountPaid: 20000};
    assert.equal(nonDepositCollected(partialMoveIn), 0);

    const partialWithRent = {...moveIn, amountPaid: 35000};
    assert.equal(nonDepositCollected(partialWithRent), 10000);

    // Pure deposit invoice is never counted as rent income
    const pureDeposit = {amount: 25000, amountPaid: 25000, invoiceType: 'deposit'};
    assert.equal(invoiceDepositPortion(pureDeposit), 25000);
    assert.equal(nonDepositBilled(pureDeposit), 0);
    assert.equal(nonDepositCollected(pureDeposit), 0);
  });

  it('ownerStatement charges management commission only on non-deposit rent collected', () => {
    const totals = ownerStatement({
      from: '2026-11-01',
      to: '2026-11-30',
      invoices: [
        {
          propertyId: 'unit-1',
          dueDate: '2026-11-01',
          amount: 50000,
          amountPaid: 50000,
          depositPortion: 25000,
          invoiceType: 'move_in',
        },
        {
          propertyId: 'unit-2',
          dueDate: '2026-11-01',
          amount: 20000,
          amountPaid: 20000,
          depositPortion: 0,
          invoiceType: 'rent',
        },
        {
          propertyId: 'unit-3',
          dueDate: '2026-11-05',
          amount: 30000,
          amountPaid: 30000,
          invoiceType: 'deposit',
        },
      ],
      expenses: [],
      payouts: [],
      feePercentFor: () => 10,
    });

    // Billed = 25,000 + 20,000 + 0 = 45,000; Collected = 45,000; 10% commission = 4,500 (not 10,000!)
    assert.equal(totals.billed, 45000);
    assert.equal(totals.collected, 45000);
    assert.equal(totals.commission, 4500);
    assert.equal(totals.net, 40500);
  });

  it('lateFeeFor excludes refundable deposit portion from percentage penalties and skips deposit invoices', () => {
    const policy = {type: 'percent' as const, value: 10, graceDays: 5};
    // Combined KES 50,000 move-in (25k deposit + 25k rent): 10% applies only to 25k rent = 2,500
    assert.equal(
      lateFeeFor(
        policy,
        {amount: 50000, amountPaid: 0, depositPortion: 25000, invoiceType: 'move_in', status: 'overdue', dueDate: '2026-11-01'},
        10,
      ),
      2500,
    );
    // Standalone deposit invoice is never penalized
    assert.equal(
      lateFeeFor(
        policy,
        {amount: 25000, amountPaid: 0, invoiceType: 'deposit', status: 'overdue', dueDate: '2026-11-01'},
        10,
      ),
      0,
    );
  });
});

describe('P2 #15: International CSV amount & statement date parsing', () => {
  it('parses Kenyan, US, and European decimal/thousands number formats', () => {
    assert.equal(parseAmount('15,000.00'), 15000);
    assert.equal(parseAmount('KES 25,500'), 25500);
    assert.equal(parseAmount('850,00'), 850);
    assert.equal(parseAmount('1.250,50'), 1250.5);
    assert.equal(parseAmount('€ 1.250,75'), 1250.75);
    assert.equal(parseAmount('$1,250.75'), 1250.75);
  });

  it('parses ISO, Kenyan DD/MM/YYYY, and unambiguous US MM/DD/YYYY dates', () => {
    assert.equal(parseStatementDate('2026-11-28'), '2026-11-28');
    assert.equal(parseStatementDate('28/11/2026'), '2026-11-28');
    assert.equal(parseStatementDate('11/28/2026'), '2026-11-28');
    assert.equal(parseStatementDate('13-02-2026'), '2026-02-13');
    assert.equal(parseStatementDate('02-28-2026'), '2026-02-28');
  });
});

describe('HIGH-11: Kenyan & international phone validation and normalization', () => {
  it('normalizes 9-digit, 0-prefixed, and international phone numbers to E.164', () => {
    assert.equal(normalizePhoneNumber('712345678'), '+254712345678');
    assert.equal(normalizePhoneNumber('112345678'), '+254112345678');
    assert.equal(normalizePhoneNumber('0712 345 678'), '+254712345678');
    assert.equal(normalizePhoneNumber('+254 (712) 345-678'), '+254712345678');
    assert.equal(normalizePhoneNumber('+1 (555) 234-5678'), '+15552345678');
    assert.equal(normalizePhoneNumber('+44 20 7946 0958'), '+442079460958');
  });

  it('phoneSchema accepts formatted Kenyan and international numbers and rejects garbage', () => {
    assert.equal(phoneSchema.safeParse('+254 712 345 678').success, true);
    assert.equal(phoneSchema.safeParse('+1 (555) 234-5678').success, true);
    assert.equal(phoneSchema.safeParse('+44-20-7946-0958').success, true);
    assert.equal(phoneSchema.safeParse('0712 345 678').success, true);
    assert.equal(phoneSchema.safeParse('').success, true);
    assert.equal(phoneSchema.safeParse('abc-not-a-phone').success, false);
    assert.equal(phoneSchema.safeParse('123').success, false);
  });
});

describe('CRIT-02 & HIGH-06: Payment helper hardening (Safaricom, EAT timestamp, Stripe minor units)', () => {
  it('strictly validates Safaricom phone numbers and formats EAT timestamp', async () => {
    const {normalizeSafaricomPhone, mpesaTimestamp, amountInMinorUnits} = await import(
      '../server/services/payments.ts'
    );

    assert.equal(normalizeSafaricomPhone('0712 345 678'), '254712345678');
    assert.equal(normalizeSafaricomPhone('0112 345 678'), '254112345678');
    assert.equal(normalizeSafaricomPhone('712345678'), '254712345678');
    assert.equal(normalizeSafaricomPhone('+254712345678'), '254712345678');
    // Reject non-Kenyan or malformed numbers
    assert.equal(normalizeSafaricomPhone('+15552345678'), '');
    assert.equal(normalizeSafaricomPhone('0712345'), '');
    assert.equal(normalizeSafaricomPhone('254912345678'), '');

    // 2026-10-31T22:30:05Z -> 2026-11-01 01:30:05 EAT (UTC+3)
    assert.equal(mpesaTimestamp(new Date('2026-10-31T22:30:05Z')), '20261101013005');

    // ISO-4217 minor-unit exponents
    assert.equal(amountInMinorUnits(25000, 'kes'), 2500000);
    assert.equal(amountInMinorUnits(120.5, 'usd'), 12050);
    assert.equal(amountInMinorUnits(50000, 'ugx'), 50000);
    assert.equal(amountInMinorUnits(15000, 'rwf'), 15000);
    assert.equal(amountInMinorUnits(1000, 'jpy'), 1000);
    assert.equal(amountInMinorUnits(10.5, 'kwd'), 10500);
  });

  it('verifyMpesaCallback supports dedicated subscription callback secret independently', () => {
    const prevSub = process.env.MPESA_SUBSCRIPTION_CALLBACK_SECRET;
    const prevGlobal = process.env.MPESA_CALLBACK_SECRET;
    const invoke = (secretQuery: string) => {
      let nextCalled = false;
      let statusCode = 200;
      const mw = verifyMpesaCallback(true, 'MPESA_SUBSCRIPTION_CALLBACK_SECRET');
      mw(
        {query: {secret: secretQuery}, headers: {}} as any,
        {
          status(code: number) {
            statusCode = code;
            return {json: () => undefined};
          },
        } as any,
        () => {
          nextCalled = true;
        },
      );
      return {nextCalled, statusCode};
    };
    try {
      process.env.MPESA_SUBSCRIPTION_CALLBACK_SECRET = 'sub-secret-xyz';
      process.env.MPESA_CALLBACK_SECRET = 'global-secret-abc';
      assert.deepEqual(invoke('sub-secret-xyz'), {nextCalled: true, statusCode: 200});
      assert.deepEqual(invoke('global-secret-abc'), {nextCalled: false, statusCode: 401});
    } finally {
      if (prevSub === undefined) delete process.env.MPESA_SUBSCRIPTION_CALLBACK_SECRET;
      else process.env.MPESA_SUBSCRIPTION_CALLBACK_SECRET = prevSub;
      if (prevGlobal === undefined) delete process.env.MPESA_CALLBACK_SECRET;
      else process.env.MPESA_CALLBACK_SECRET = prevGlobal;
    }
  });
});
