import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {
  agingBucket,
  allocatePayment,
  invoiceBalance,
  invoiceLines,
  lateFeeFor,
  matchPaybillReference,
  meterCharge,
  monthlyInvoiceLines,
  normalizeAccountRef,
  parseDarajaTime,
  sumLines,
  toCsv,
} from '../../shared/billing';
import {buildRentInvoicePayload} from '../../shared/rentInvoices';
import {normalizeKenyanMobile} from '../server/services/sms';

describe('invoice line items', () => {
  it('itemises rent plus the unit recurring charges and totals them', () => {
    const payload = buildRentInvoicePayload(
      {
        id: 'p1',
        landlordId: 'l1',
        tenantId: 't@x.com',
        price: '20000',
        status: 'rented',
        type: 'residential',
        recurringCharges: [
          {kind: 'service_charge', amount: 1500},
          {kind: 'garbage', description: 'Garbage (county)', amount: 300},
          {kind: 'parking', amount: 0},
        ],
      },
      't@x.com',
      '2099-01-01',
    );
    assert.deepEqual(
      payload.lineItems.map((l) => [l.kind, l.description, l.amount]),
      [
        ['rent', 'Rent', 20000],
        ['service_charge', 'Service charge', 1500],
        ['garbage', 'Garbage (county)', 300],
      ],
    );
    assert.equal(payload.amount, 21800);
  });

  it('reads legacy invoices (no line items) as one rent line matching the stored amount', () => {
    assert.deepEqual(invoiceLines({amount: '15000', lineItems: []}), [{kind: 'rent', description: 'Rent', amount: 15000}]);
    assert.equal(sumLines([{amount: 0.1}, {amount: 0.2}]), 0.3);
  });

  it('computes the balance from amount paid and never goes negative', () => {
    assert.equal(invoiceBalance({amount: '10000', amountPaid: '2500'}), 7500);
    assert.equal(invoiceBalance({amount: 10000, amountPaid: 12000}), 0);
    assert.equal(invoiceBalance({amount: 10000}), 10000);
  });
});

describe('allocatePayment', () => {
  const invoices = [
    {id: 'nov', dueDate: '2026-11-01', amount: 10000, amountPaid: 4000, status: 'overdue'},
    {id: 'dec', dueDate: '2026-12-01', amount: 10000, amountPaid: 0, status: 'pending'},
    {id: 'oct', dueDate: '2026-10-01', amount: 10000, amountPaid: 10000, status: 'paid'},
  ];

  it('clears the oldest arrears first and reports partial settlement', () => {
    const {allocations, credit} = allocatePayment(9000, invoices);
    assert.deepEqual(allocations, [
      {invoiceId: 'nov', applied: 6000, settles: true},
      {invoiceId: 'dec', applied: 3000, settles: false},
    ]);
    assert.equal(credit, 0);
  });

  it('fills the invoice the tenant chose to pay first', () => {
    const {allocations} = allocatePayment(10000, invoices, 'dec');
    assert.deepEqual(allocations, [{invoiceId: 'dec', applied: 10000, settles: true}]);
  });

  it('returns overpayment as credit and skips paid invoices', () => {
    const {allocations, credit} = allocatePayment(20000, invoices);
    assert.equal(allocations.length, 2);
    assert.equal(credit, 4000);
  });
});

describe('matchPaybillReference', () => {
  const candidates = [
    {propertyId: 'a1', refs: ['A1', 'A1', '+254712345678']},
    {propertyId: 'b1', refs: ['BLK-B1', 'B1', null]},
    {propertyId: 'b1-other-building', refs: [null, 'B1', null]},
  ];

  it('normalises case, spaces and dashes', () => {
    assert.equal(normalizeAccountRef(' blk-b 1 '), 'BLKB1');
    assert.deepEqual(matchPaybillReference('a 1', candidates), {kind: 'matched', propertyId: 'a1'});
    assert.deepEqual(matchPaybillReference('blk b1', candidates), {kind: 'matched', propertyId: 'b1'});
  });

  it('matches the tenant phone number in any Kenyan format', () => {
    assert.deepEqual(matchPaybillReference('0712345678', candidates), {kind: 'matched', propertyId: 'a1'});
    assert.deepEqual(matchPaybillReference('254712345678', candidates), {kind: 'matched', propertyId: 'a1'});
  });

  it('refuses to guess when two units share a reference, or nothing matches', () => {
    assert.equal(matchPaybillReference('B1', candidates).kind, 'ambiguous');
    assert.equal(matchPaybillReference('Z9', candidates).kind, 'unmatched');
    assert.equal(matchPaybillReference('', candidates).kind, 'unmatched');
  });
});

describe('lateFeeFor', () => {
  const invoice = {amount: 10000, amountPaid: 2000, status: 'overdue', dueDate: '2026-11-01'};

  it('waits out the grace period', () => {
    assert.equal(lateFeeFor({type: 'flat', value: 500, graceDays: 5}, invoice, 5), 0);
    assert.equal(lateFeeFor({type: 'flat', value: 500, graceDays: 5}, invoice, 6), 500);
  });

  it('charges a percentage of the unpaid balance', () => {
    assert.equal(lateFeeFor({type: 'percent', value: 10, graceDays: 0}, invoice, 1), 800);
  });

  it('never charges twice, on paid invoices, or with no policy', () => {
    const penalised = {...invoice, lineItems: [{kind: 'rent', description: 'Rent', amount: 10000}, {kind: 'penalty', description: 'Late', amount: 500}]};
    assert.equal(lateFeeFor({type: 'flat', value: 500, graceDays: 0}, penalised, 10), 0);
    assert.equal(lateFeeFor({type: 'flat', value: 500, graceDays: 0}, {...invoice, status: 'paid'}, 10), 0);
    assert.equal(lateFeeFor({type: 'none', value: 500, graceDays: 0}, invoice, 10), 0);
  });
});

describe('meterCharge', () => {
  it('bills consumption at the rate', () => {
    assert.deepEqual(meterCharge(120.5, 134, 150), {units: 13.5, amount: 2025});
  });

  it('rejects a reading lower than the previous one', () => {
    assert.throws(() => meterCharge(200, 150, 100), /greater than or equal/);
  });
});

describe('reports helpers', () => {
  it('buckets arrears by age', () => {
    assert.deepEqual([0, 1, 30, 31, 61, 91].map(agingBucket), ['current', '1-30', '1-30', '31-60', '61-90', '90+']);
  });

  it('escapes CSV cells and neutralises spreadsheet formulas', () => {
    assert.equal(toCsv(['a', 'b'], [['x, y', '=SUM(A1)'], [5, null]]), 'a,b\r\n"x, y",\'=SUM(A1)\r\n5,\r\n');
  });
});

describe('M-Pesa and SMS formats', () => {
  it('parses Daraja TransTime as Nairobi time', () => {
    assert.equal(parseDarajaTime('20261201083015')?.toISOString(), '2026-12-01T05:30:15.000Z');
    assert.equal(parseDarajaTime('garbage'), null);
  });

  it('normalises Kenyan mobile numbers to E.164', () => {
    assert.equal(normalizeKenyanMobile('0712 345 678'), '+254712345678');
    assert.equal(normalizeKenyanMobile('+254 110 000 000'), '+254110000000');
    assert.equal(normalizeKenyanMobile('12345'), null);
  });
});
