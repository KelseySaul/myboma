import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {
  DEFAULT_SUBSCRIPTION_PLANS,
  encodeExtraUnitsPurchase,
  encodePlanPurchase,
  getExtraUnitMonthlyPrice,
  getExtraUnitsAmount,
  getSubscriptionFeatures,
  parseExtraUnitsPurchase,
  parsePlanPurchaseExtraUnits,
  parseSubscriptionPlan,
  prorateForRemainingPeriod,
} from '../../shared/landlordSubscription';
import {buildSubscriptionReminderContent, formatSubscriptionPlanLabel} from '../server/subscriptionReminderPolicy';

const plan = (id: string) => DEFAULT_SUBSCRIPTION_PLANS.find((p) => p.id === id)!;

describe('extra units on top of a plan', () => {
  it('prices one extra unit from the plan, rounded up to KSh 10, and never for free or unlimited plans', () => {
    assert.equal(getExtraUnitMonthlyPrice(plan('starter')), Math.ceil(plan('starter').monthlyPriceKes / 10 / 10) * 10);
    assert.equal(getExtraUnitMonthlyPrice({monthlyPriceKes: 2900, maxListings: 30}), 100);
    assert.equal(getExtraUnitMonthlyPrice(plan('free')), null);
    assert.equal(getExtraUnitMonthlyPrice({monthlyPriceKes: 10000, maxListings: null}), null);
    assert.equal(getExtraUnitMonthlyPrice({monthlyPriceKes: 1000, maxListings: 10, extraUnitPriceKes: 150}), 150);
  });

  it('bills extra units per cycle with the same quarterly and yearly discount as plans', () => {
    const p = {monthlyPriceKes: 1000, maxListings: 10};
    assert.equal(getExtraUnitsAmount(p, 'monthly', 3), 300);
    assert.equal(getExtraUnitsAmount(p, 'quarterly', 3), 810);
    assert.equal(getExtraUnitsAmount(p, 'yearly', 3), 3000);
    assert.equal(getExtraUnitsAmount(p, 'monthly', 0), 0);
  });

  it('charges a mid-period purchase only for the time left in the period', () => {
    const end = new Date('2026-12-31T00:00:00Z');
    const start = new Date('2026-12-01T00:00:00Z');
    const half = new Date((start.getTime() + end.getTime()) / 2);
    assert.equal(prorateForRemainingPeriod(300, 'monthly', end, half), 150);
    assert.equal(prorateForRemainingPeriod(300, 'monthly', end, start), 300);
    assert.equal(prorateForRemainingPeriod(300, 'monthly', end, end), 0);
    // After an early renewal the units cover both stacked periods, so both are charged.
    const stackedEnd = new Date('2027-01-31T00:00:00Z');
    assert.ok(prorateForRemainingPeriod(300, 'monthly', stackedEnd, start) > 300);
    // Never rounds a payable remainder down to nothing.
    assert.equal(prorateForRemainingPeriod(100, 'yearly', end, new Date(end.getTime() - 60_000)), 1);
  });

  it('encodes purchases so plan keys still parse and unit purchases never parse as a plan', () => {
    const key = encodePlanPurchase('starter', 'quarterly', 4);
    assert.equal(key, 'starter:quarterly:+4');
    assert.deepEqual(parseSubscriptionPlan(key), {tier: 'starter', billing: 'quarterly'});
    assert.equal(parsePlanPurchaseExtraUnits(key), 4);
    assert.equal(encodePlanPurchase('starter', 'monthly', 0), 'starter:monthly');
    assert.equal(parsePlanPurchaseExtraUnits('starter:monthly'), 0);

    const unitsKey = encodeExtraUnitsPurchase(3);
    assert.equal(parseSubscriptionPlan(unitsKey), null);
    assert.equal(parseExtraUnitsPurchase(unitsKey), 3);
    assert.equal(parseExtraUnitsPurchase('starter:monthly'), null);
  });

  it('raises the unit limit by the extra units, but leaves unlimited plans unlimited', () => {
    const starter = getSubscriptionFeatures({subscriptionPlan: 'starter:monthly', extraUnits: 5}, DEFAULT_SUBSCRIPTION_PLANS);
    assert.equal(starter.maxListings, (plan('starter').maxListings ?? 0) + 5);
    const unlimited = getSubscriptionFeatures({subscriptionPlan: 'proplus:monthly', extraUnits: 5}, DEFAULT_SUBSCRIPTION_PLANS);
    assert.equal(unlimited.maxListings, null);
  });

  it('labels receipts and renewal reminders with the extra units', () => {
    assert.equal(formatSubscriptionPlanLabel('extra-units:1'), '1 extra unit');
    assert.match(formatSubscriptionPlanLabel('starter:monthly:+3'), /\+ 3 extra units$/);
    const content = buildSubscriptionReminderContent({
      displayName: 'Wanjiru',
      accountType: 'landlord',
      planKey: 'starter:monthly',
      expiryDate: new Date('2026-12-31T00:00:00Z'),
      daysLeft: 7,
      extraUnits: 2,
    });
    const renewal = plan('starter').monthlyPriceKes + 2 * (getExtraUnitMonthlyPrice(plan('starter')) ?? 0);
    assert.match(content.message + JSON.stringify(content.template), new RegExp(renewal.toLocaleString('en-KE')));
  });
});
