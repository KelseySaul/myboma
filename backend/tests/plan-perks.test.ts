import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {
  ALL_PLAN_PERKS,
  DEFAULT_SUBSCRIPTION_PLANS,
  PLAN_PERK_MIN_RANK,
  encodeSubscriptionPlan,
  getPlanRank,
  getProfilePlanPerks,
  perksAddedAtRank,
  planGrantsAgency,
  profileHasPerk,
  resolvePlanPerks,
  type DynamicSubscriptionPlan,
} from '../../shared/landlordSubscription';

const builtIn = (id: string) => DEFAULT_SUBSCRIPTION_PLANS.find((p) => p.id === id)!;
const custom = (overrides: Partial<DynamicSubscriptionPlan>): DynamicSubscriptionPlan => ({
  ...builtIn('starter'),
  id: 'estate-50',
  label: 'Estate 50',
  isSystem: false,
  ...overrides,
});
const landlord = (tier: string, extra: Record<string, unknown> = {}) => ({
  role: 'landlord',
  subscriptionPlan: tier === 'free' ? 'free:monthly' : encodeSubscriptionPlan(tier, 'monthly'),
  ...extra,
});

describe('plan tier rank', () => {
  it('ranks built-in plans by slug: free 0, starter 1, pro 2, agency 3', () => {
    assert.equal(getPlanRank(builtIn('free')), 0);
    assert.equal(getPlanRank(builtIn('starter')), 1);
    assert.equal(getPlanRank(builtIn('pro')), 2);
    assert.equal(getPlanRank(builtIn('proplus')), 3);
    assert.equal(getPlanRank(null), 0);
  });

  it('keeps Pro at rank 2 even when its database row has agencyAccess switched on', () => {
    const livePro = {...builtIn('pro'), agencyAccess: true};
    assert.equal(getPlanRank(livePro), 2);
    assert.equal(planGrantsAgency(livePro, 'pro'), false);
    assert.equal(planGrantsAgency(builtIn('proplus'), 'proplus'), true);
    assert.equal(planGrantsAgency(null, 'proplus'), true);
    assert.equal(planGrantsAgency(null, 'starter'), false);
  });

  it('derives custom plan ranks from their flags, then price', () => {
    assert.equal(getPlanRank(custom({agencyAccess: true, caretakerAccess: true})), 3);
    assert.equal(getPlanRank(custom({agencyAccess: false, caretakerAccess: true})), 2);
    assert.equal(getPlanRank(custom({agencyAccess: false, caretakerAccess: false, monthlyPriceKes: 1500})), 1);
    assert.equal(getPlanRank(custom({agencyAccess: false, caretakerAccess: false, monthlyPriceKes: 0})), 0);
    // A plan we know nothing about counts as paid.
    assert.equal(getPlanRank({id: 'mystery'}), 1);
    assert.equal(planGrantsAgency(custom({agencyAccess: true}), 'estate-50'), true);
  });
});

describe('plan perks', () => {
  it('unlocks each perk at its tier', () => {
    const perksFor = (tier: string) => getProfilePlanPerks(landlord(tier), DEFAULT_SUBSCRIPTION_PLANS).perks;
    assert.deepEqual(perksFor('free'), []);
    assert.deepEqual(perksFor('starter').sort(), ['autoReminders', 'pdfReceipts'].sort());
    assert.deepEqual(
      perksFor('pro').sort(),
      ['autoReminders', 'pdfReceipts', 'mpesaAutoMatch', 'arrearsReports', 'caretakers'].sort(),
    );
    assert.deepEqual(perksFor('proplus').sort(), [...ALL_PLAN_PERKS].sort());
  });

  it('gives the agency perks only to the Agency tier', () => {
    for (const perk of ['agencyAccess', 'ownerStatements', 'staffSeats', 'selfBranding'] as const) {
      assert.equal(PLAN_PERK_MIN_RANK[perk], 3);
      assert.equal(profileHasPerk(landlord('pro'), perk, DEFAULT_SUBSCRIPTION_PLANS), false);
      assert.equal(profileHasPerk(landlord('proplus'), perk, DEFAULT_SUBSCRIPTION_PLANS), true);
    }
    assert.deepEqual(perksAddedAtRank(3).sort(), ['agencyAccess', 'ownerStatements', 'selfBranding', 'staffSeats']);
  });

  it('keeps the caretakers perk on the plan flag', () => {
    const starterWithCaretakers = {...builtIn('starter'), caretakerAccess: true};
    assert.equal(resolvePlanPerks({plan: starterWithCaretakers}).perks.includes('caretakers'), true);
    const proWithoutCaretakers = {...builtIn('pro'), caretakerAccess: false};
    const pro = resolvePlanPerks({plan: proWithoutCaretakers});
    assert.equal(pro.rank, 2);
    assert.equal(pro.perks.includes('caretakers'), false);
    assert.equal(pro.perks.includes('arrearsReports'), true);
  });

  it('resolves custom plans from the live plan list', () => {
    const plans = [...DEFAULT_SUBSCRIPTION_PLANS, custom({id: 'estate-50', agencyAccess: false, caretakerAccess: true})];
    const result = getProfilePlanPerks(landlord('estate-50'), plans);
    assert.equal(result.rank, 2);
    assert.equal(result.perks.includes('mpesaAutoMatch'), true);
    assert.equal(result.perks.includes('agencyAccess'), false);
  });

  it('gives platform admins every perk whatever their plan', () => {
    for (const flags of [{isAdmin: true}, {isSuperAdmin: true}]) {
      const result = getProfilePlanPerks(landlord('free', flags), DEFAULT_SUBSCRIPTION_PLANS);
      assert.equal(result.rank, 3);
      assert.deepEqual(result.perks.sort(), [...ALL_PLAN_PERKS].sort());
    }
    assert.equal(resolvePlanPerks({plan: null, isSuperAdmin: true}).perks.length, ALL_PLAN_PERKS.length);
  });

  it('lifts the demo landlord to at least Pro', () => {
    const demoFree = getProfilePlanPerks(landlord('free', {isDemo: true}), DEFAULT_SUBSCRIPTION_PLANS);
    assert.equal(demoFree.rank, 2);
    assert.equal(demoFree.perks.includes('arrearsReports'), true);
    assert.equal(demoFree.perks.includes('caretakers'), true);
    const demoAgency = getProfilePlanPerks(landlord('proplus', {isDemo: true}), DEFAULT_SUBSCRIPTION_PLANS);
    assert.equal(demoAgency.rank, 3);
  });

  it('treats an account without a plan as Free', () => {
    assert.deepEqual(getProfilePlanPerks({role: 'landlord', subscriptionPlan: null}).perks, []);
  });
});

describe('default plan highlights', () => {
  it('lists the perk that is unique to each paid tier', () => {
    assert.ok(builtIn('starter').highlights.includes('Automatic SMS & email rent reminders'));
    assert.ok(builtIn('pro').highlights.includes('Arrears aging report'));
    assert.ok(builtIn('proplus').highlights.includes('Manage other landlords'));
  });
});

describe('live plan perks (server)', () => {
  // db/client.ts requires a connection string at import time; these cases never query it.
  process.env.DATABASE_URL ??= 'postgresql://test:test@localhost/test';

  it('lets platform admins bypass every gate without a plan lookup', async () => {
    const {hasLivePlanPerk, resolveLivePlanEntitlements} = await import('../server/services/subscriptionPlans');
    const live = await resolveLivePlanEntitlements({isSuperAdmin: true, subscriptionPlan: null});
    assert.equal(live.planRank, 3);
    assert.equal(await hasLivePlanPerk({isAdmin: true}, 'arrearsReports'), true);
    assert.equal(await hasLivePlanPerk({isAdmin: true}, 'selfBranding'), true);
  });

  it('gives no perks to an expired plan', async () => {
    const {resolveLivePlanEntitlements} = await import('../server/services/subscriptionPlans');
    const live = await resolveLivePlanEntitlements({
      subscriptionPlan: encodeSubscriptionPlan('pro', 'monthly'),
      subscriptionStatus: 'active',
      subscriptionExpiresAt: new Date(Date.now() - 86_400_000),
    });
    assert.equal(live.planRank, 0);
    assert.deepEqual(live.perks, []);
  });
});
