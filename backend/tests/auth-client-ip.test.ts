import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {getIP} from '@better-auth/core/utils/ip';
import {CLIENT_IP_HEADER} from '../server/http/rateLimits';

// Better Auth's limiter keys sign-ins (and the session check right after) on the client IP.
// Behind Cloudflare + the reverse proxy X-Forwarded-For holds several hops, which it refuses
// to trust, so every visitor shared one bucket and sign-ins were intermittently refused.
describe('Better Auth client IP', () => {
  const options = {advanced: {ipAddress: {ipAddressHeaders: [CLIENT_IP_HEADER]}}} as Parameters<typeof getIP>[1];

  it('resolves each visitor from the header app.ts stamps', () => {
    const a = getIP(new Headers({[CLIENT_IP_HEADER]: '41.90.1.2', 'x-forwarded-for': '41.90.1.2, 172.70.1.1'}), options);
    const b = getIP(new Headers({[CLIENT_IP_HEADER]: '102.0.0.9', 'x-forwarded-for': '102.0.0.9, 172.70.1.1'}), options);
    assert.equal(a, '41.90.1.2');
    assert.equal(b, '102.0.0.9');
    assert.notEqual(a, b);
  });

  it('would not trust a multi-hop X-Forwarded-For on its own', () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      assert.equal(getIP(new Headers({'x-forwarded-for': '41.90.1.2, 172.70.1.1'}), {} as Parameters<typeof getIP>[1]), null);
    } finally {
      process.env.NODE_ENV = previous;
    }
  });
});
