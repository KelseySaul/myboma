import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {before, describe, it} from 'node:test';
import {applyAccountLimits, getSubscriptionFeatures, DEFAULT_SUBSCRIPTION_PLANS} from '../../shared/landlordSubscription';
import {greetingName, isPersonalRequest, resolveDefaultCoManagerOwnerId, shouldAutoActivateCoManagerInvite, workspaceDisplayProfile} from '../../shared/coManagerScope';
import type * as MiddlewareModule from '../server/http/middleware';
import {provisionUserSchema} from '../server/provisionPolicy';

// db/client.ts requires a connection string at import time; nothing here queries it.
process.env.DATABASE_URL ??= 'postgresql://test:test@localhost/test';
let isOwnerOnlyRoute: typeof MiddlewareModule.isOwnerOnlyRoute;
let isDemoLockedRoute: typeof MiddlewareModule.isDemoLockedRoute;
let DEMO_LOCKED_ROUTES: typeof MiddlewareModule.DEMO_LOCKED_ROUTES;
before(async () => {
  ({isOwnerOnlyRoute, isDemoLockedRoute, DEMO_LOCKED_ROUTES} = await import('../server/http/middleware'));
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

  it('auto-activates pending co-manager invites for verified users only', () => {
    assert.equal(
      shouldAutoActivateCoManagerInvite({
        emailVerified: true,
        userCreatedAt: '2026-12-18T10:00:00Z',
        inviteCreatedAt: '2026-12-14T10:00:00Z',
      }),
      true,
    );
    assert.equal(
      shouldAutoActivateCoManagerInvite({
        emailVerified: false,
        userCreatedAt: '2026-12-10T10:00:00Z',
        inviteCreatedAt: '2026-12-14T10:00:00Z',
      }),
      false,
    );
    // An unverified account created AFTER the invite must prove inbox ownership via link or verification.
    assert.equal(
      shouldAutoActivateCoManagerInvite({
        emailVerified: false,
        userCreatedAt: '2026-12-18T10:00:00Z',
        inviteCreatedAt: '2026-12-14T10:00:00Z',
      }),
      false,
    );
  });

  it('auto-enters the main landlord workspace for co-managers without their own portfolio', () => {
    const accounts = [
      {ownerId: 'staff-owner', displayName: 'Staff Owner', email: 's@example.com', role: 'landlord', access: 'staff' as const},
      {ownerId: 'full-owner', displayName: 'Main Landlord', email: 'm@example.com', role: 'landlord', access: 'full' as const},
    ];
    // Prefers full-access owner when user has no properties of their own.
    assert.equal(
      resolveDefaultCoManagerOwnerId({
        role: 'landlord',
        isPaywallPending: false,
        hasOwnPortfolio: false,
        actingAs: null,
        stayedInOwnAccount: false,
        impersonating: false,
        coManagedAccounts: accounts,
      }),
      'full-owner',
    );
    // Also auto-enters when behind the landlord plan paywall or signed up as hunter.
    assert.equal(
      resolveDefaultCoManagerOwnerId({
        role: 'hunter',
        isPaywallPending: false,
        hasOwnPortfolio: true,
        actingAs: null,
        stayedInOwnAccount: false,
        impersonating: false,
        coManagedAccounts: accounts,
      }),
      'full-owner',
    );
    assert.equal(
      resolveDefaultCoManagerOwnerId({
        role: 'landlord',
        isPaywallPending: true,
        hasOwnPortfolio: true,
        actingAs: null,
        stayedInOwnAccount: false,
        impersonating: false,
        coManagedAccounts: accounts,
      }),
      'full-owner',
    );
    // Stays in own account if they own properties or explicitly clicked "Back to my account".
    assert.equal(
      resolveDefaultCoManagerOwnerId({
        role: 'landlord',
        isPaywallPending: false,
        hasOwnPortfolio: true,
        actingAs: null,
        stayedInOwnAccount: false,
        impersonating: false,
        coManagedAccounts: accounts,
      }),
      null,
    );
    assert.equal(
      resolveDefaultCoManagerOwnerId({
        role: 'landlord',
        isPaywallPending: false,
        hasOwnPortfolio: false,
        actingAs: null,
        stayedInOwnAccount: true,
        impersonating: false,
        coManagedAccounts: accounts,
      }),
      null,
    );
  });
});

describe('the public demo keeps People and Finance pages locked', () => {
  it('refuses the read endpoints behind the locked pages', () => {
    for (const path of [
      '/landlord/meter-readings',
      '/landlord/paybill-transactions',
      '/landlord/owner-payouts',
      '/landlord/owner-statements',
      '/landlord/owner-statements.csv',
      '/landlord/reports/summary',
      '/landlord/reports/:kind.csv',
      '/landlord/co-managers',
    ]) {
      assert.equal(isDemoLockedRoute(path), true, path);
    }
  });

  it('still serves what Overview and Properties need', () => {
    for (const path of ['/landlord/dashboard', '/session', '/notifications/unread-count', undefined]) {
      assert.equal(isDemoLockedRoute(path), false, String(path));
    }
  });

  it('only lists routes that exist, so a rename cannot quietly unlock a page', () => {
    const routesDir = new URL('../server/routes/', import.meta.url);
    const source = readdirSync(routesDir)
      .filter((file) => file.endsWith('.ts'))
      .map((file) => readFileSync(new URL(file, routesDir), 'utf8'))
      .join('\n');
    for (const path of DEMO_LOCKED_ROUTES) {
      assert.ok(source.includes(`'${path}'`), `${path} is not a registered route`);
    }
  });
});

describe('co-manager dashboard identity', () => {
  const portfolio = {
    uid: 'owner', displayName: 'Owner Name', avatarUrl: 'owner.jpg', email: 'owner@example.org',
    role: 'landlord', subscriptionPlan: 'starter:yearly', isSuperAdmin: false, phone: 'owner phone', address: 'owner address',
  };

  it('greets the member and keeps the owner portfolio, plan and permissions', () => {
    const member = {
      uid: 'member', displayName: 'Dr. Alex Smith', email: 'alex@example.org', avatarUrl: 'alex.jpg',
      role: 'hunter', isSuperAdmin: true, phone: 'member phone', address: 'member address',
    };
    const displayed = workspaceDisplayProfile(portfolio, member);
    assert.deepEqual(displayed, {...portfolio, displayName: member.displayName, email: member.email, avatarUrl: member.avatarUrl,
      phone: member.phone, address: member.address});
    assert.equal(greetingName(displayed.displayName), 'Dr. Alex');
    assert.equal(portfolio.displayName, 'Owner Name');
  });

  it('never falls back to the owner photo or name for a member with incomplete details', () => {
    const displayed = workspaceDisplayProfile(portfolio, {email: 'alex@example.org', displayName: ' '});
    assert.equal(displayed.displayName, 'alex');
    assert.equal(displayed.avatarUrl, undefined);
    assert.equal(displayed.phone, undefined);
    assert.equal(displayed.address, undefined);
    assert.equal(displayed.email, 'alex@example.org');
  });

  for (const access of ['staff', 'full']) {
    it(`uses shared plan extras and custom limits for ${access} without importing personal limits`, () => {
      const member = {access, email: 'alex@example.org', subscriptionPlan: 'free', customUnitLimit: 1, extraUnits: 100};
      for (const limits of [{extraUnits: 4}, {customUnitLimit: 35, customBuildingLimit: 0}]) {
        const owner = {...portfolio, ...limits};
        const displayed = workspaceDisplayProfile(owner, member);
        assert.deepEqual(getSubscriptionFeatures(displayed, DEFAULT_SUBSCRIPTION_PLANS),
          getSubscriptionFeatures(owner, DEFAULT_SUBSCRIPTION_PLANS));
        assert.equal(member.subscriptionPlan, 'free');
      }
    });
  }

  it('routes contact edits to the login and keeps financial and team writes scoped', () => {
    assert.ok(isPersonalRequest('/me', 'PATCH', {displayName: 'Alex', address: null, phone: '0712345678'}));
    assert.ok(isPersonalRequest('/me', 'PATCH', {avatarUrl: 'avatar.jpg'}));
    assert.ok(isPersonalRequest('/me/password-reset-complete', 'POST'));
    assert.equal(isPersonalRequest('/me', 'PATCH', {phone: '123', bankAccountNumber: '456'}), false);
    assert.equal(isPersonalRequest('/landlord/rent-destination', 'PATCH', {}), false);
    assert.equal(isPersonalRequest('/landlord/co-managers', 'POST'), false);
    assert.equal(isPersonalRequest('/me/account/delete', 'POST'), false);
  });

  it('keeps the personal account unchanged outside a shared portfolio', () => {
    assert.equal(workspaceDisplayProfile(portfolio, null), portfolio);
    assert.equal(greetingName(portfolio.displayName), 'Owner');
  });
});
