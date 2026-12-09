import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import type Redis from 'ioredis';
import {RedisRateLimitStore} from '../server/rateLimitStore';

/** Just enough of ioredis for the store: a MULTI of INCR / PEXPIRE NX / PTTL. */
const fakeRedis = (fail = false) => {
  const counts = new Map<string, number>();
  const expiries = new Map<string, number>();
  const multi = () => {
    const ops: Array<() => unknown> = [];
    const chain = {
      incr(key: string) {
        ops.push(() => {
          const next = (counts.get(key) ?? 0) + 1;
          counts.set(key, next);
          return next;
        });
        return chain;
      },
      pexpire(key: string, ms: number) {
        ops.push(() => (expiries.has(key) ? 0 : (expiries.set(key, ms), 1)));
        return chain;
      },
      pttl(key: string) {
        ops.push(() => expiries.get(key) ?? -1);
        return chain;
      },
      async exec() {
        if (fail) throw new Error('connection is closed');
        return ops.map((op) => [null, op()]);
      },
    };
    return chain;
  };
  return {
    counts,
    client: {
      multi,
      decr: async (key: string) => counts.set(key, (counts.get(key) ?? 0) - 1),
      del: async (key: string) => counts.delete(key),
    } as unknown as Redis,
  };
};

describe('Redis rate-limit store shared by cluster workers', () => {
  it('counts hits across calls and sets the window once', async () => {
    const {client} = fakeRedis();
    const store = new RedisRateLimitStore(client, 'sign-in');
    store.init({windowMs: 60_000} as never);
    assert.equal((await store.increment('1.2.3.4')).totalHits, 1);
    const second = await store.increment('1.2.3.4');
    assert.equal(second.totalHits, 2);
    assert.ok(second.resetTime!.getTime() > Date.now() + 59_000);
  });

  it('two workers using the same Redis share one budget', async () => {
    const {client} = fakeRedis();
    const workerA = new RedisRateLimitStore(client, 'sign-in');
    const workerB = new RedisRateLimitStore(client, 'sign-in');
    await workerA.increment('ip');
    assert.equal((await workerB.increment('ip')).totalHits, 2);
  });

  it('fails open when Redis is down', async () => {
    const {client} = fakeRedis(true);
    const store = new RedisRateLimitStore(client, 'sign-in');
    assert.equal((await store.increment('ip')).totalHits, 0);
  });

  it('decrements and resets the right key', async () => {
    const {client, counts} = fakeRedis();
    const store = new RedisRateLimitStore(client, 'otp');
    await store.increment('a');
    await store.increment('a');
    await store.decrement('a');
    assert.equal(counts.get('rl:otp:a'), 1);
    await store.resetKey('a');
    assert.equal(counts.has('rl:otp:a'), false);
  });
});
