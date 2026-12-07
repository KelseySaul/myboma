import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {before, describe, it} from 'node:test';
import type * as PaystackModule from '../server/services/paystack';

// db/client.ts requires a connection string at import time; nothing here queries it.
process.env.DATABASE_URL ??= 'postgresql://test:test@localhost/test';
process.env.PAYSTACK_SECRET_KEY = 'sk_test_unit';
let paystack: typeof PaystackModule;
before(async () => {
  paystack = await import('../server/services/paystack');
});

describe('paystack', () => {
  const body = Buffer.from(JSON.stringify({event: 'charge.success', data: {reference: 'MB-SUB-X'}}));
  const sign = (raw: Buffer, key = 'sk_test_unit') => createHmac('sha512', key).update(raw).digest('hex');

  it('accepts only webhooks signed with our secret key', () => {
    assert.equal(paystack.isValidPaystackSignature(body, sign(body)), true);
    assert.equal(paystack.isValidPaystackSignature(body, sign(body, 'sk_test_other')), false);
    assert.equal(paystack.isValidPaystackSignature(Buffer.from(body.toString() + ' '), sign(body)), false);
    assert.equal(paystack.isValidPaystackSignature(body, undefined), false);
    assert.equal(paystack.isValidPaystackSignature(body, 'short'), false);
  });

  it('sends amounts in subunits and builds unique references', () => {
    assert.equal(paystack.toPaystackAmount(1000), 100000);
    assert.equal(paystack.toPaystackAmount(97.5), 9750);
    const ref = paystack.buildPaystackReference('SUB', '7f1c2d3e-aaaa-bbbb-cccc-1234567890ab');
    assert.match(ref, /^MB-SUB-[A-Z0-9]+-[A-Z0-9]+$/);
  });
});
