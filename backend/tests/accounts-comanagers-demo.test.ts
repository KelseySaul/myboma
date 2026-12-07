import assert from 'node:assert/strict';
import {before, describe, it} from 'node:test';
import {applyAccountLimits, getSubscriptionFeatures, DEFAULT_SUBSCRIPTION_PLANS} from '../../shared/landlordSubscription';
import type * as MiddlewareModule from '../server/http/middleware';
import {provisionUserSchema} from '../server/provisionPolicy';

// db/client.ts requires a connection string at import time; nothing here queries it.
process.env.DATABASE_URL ??= 'postgresql://test:test@localhost/test';
let isOwnerOnlyRoute: typeof MiddlewareModule.isOwnerOnlyRoute;
before(async () => {
  ({isOwnerOnlyRoute} = await import('../server/http/middleware'));
});

const plan = {maxListings: 10, maxBuildings: 2};

describe('complimentary accounts and custom limits', () => {
  it('uses the plan limits plus extra units when no override is set', () => {
    assert.deepEqual(applyAccountLimits(plan, {}), plan);
    assert.deepEqual(applyAccountLimits(plan, {extraUnits: 3}), {maxListings: 13, maxBuildings: 2});
  });

  it('lets a super admin override limits exactly, with 0 meaning unlimited', () => {
    assert.deepEqual(applyAccountLimits(plan, {customUnitLimit: 50, customBuildingLimit: 0, extraUnits: 3}), {
      maxListings: 50,
      maxBuildings: null,
    });
    assert.deepEqual(applyAccountLimits({maxListings: null, maxBuildings: null}, {customUnitLimit: 5}), {
      maxListings: 5,
      maxBuildings: null,
    });
  });

  it('applies overrides in the shared feature check the app uses', () => {
    const features = getSubscriptionFeatures(
      {subscriptionPlan: 'starter:yearly', customUnitLimit: 40, customBuildingLimit: 6},
      DEFAULT_SUBSCRIPTION_PLANS,
    );
    assert.equal(features.maxListings, 40);
    assert.equal(features.maxBuildings, 6);
  });

  it('accepts the super admin options on account creation', () => {
    const parsed = provisionUserSchema.parse({
      email: 'agency@example.com',
      displayName: 'Agency',
      role: 'landlord',
      propertyManager: true,
      complimentary: true,
      customUnitLimit: 0,
      customBuildingLimit: 12,
    });
    assert.equal(parsed.propertyManager, true);
    assert.equal(parsed.customUnitLimit, 0);
  });
});

describe('co-managers stay out of account-level routes', () => {
  const owner = '11111111-1111-4111-8111-111111111111';
  it('blocks profile, password, payout credentials, billing, branding and the team list', () => {
    for (const path of [
      '/me',
      '/me/mpesa-stk',
      '/me/password-reset-complete',
      '/landlord/subscription/checkout',
      '/landlord/subscription/extra-units/checkout',
      '/landlord/co-managers',
      '/landlord/co-managers/abc',
      '/co-managers/accept',
      '/platforms/p1/branding',
      `/users/${owner}`,
      `/users/${owner}/status`,
    ]) {
      assert.equal(isOwnerOnlyRoute(path, owner), true, path);
    }
  });

  it('allows day-to-day portfolio work', () => {
    for (const path of [
      '/landlord/properties',
      '/landlord/tenants/assign',
      '/landlord/rent-payments/x/record-payment',
      '/landlord/expenses',
      '/landlord/maintenance-requests/x',
      '/notifications/remind-rent',
      '/uploads',
      '/users/provision',
      '/merchants',
    ]) {
      assert.equal(isOwnerOnlyRoute(path, owner), false, path);
    }
  });
});
