import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ACCOUNT_LIFECYCLE_META,
  canTransitionAccountLifecycle,
  deriveAccountLifecycleState,
  isStoppedAtSignupState,
  resolveAppScreen,
  resolveUserAttribution,
} from '../../shared/accountLifecycle.ts';

test('resolveUserAttribution never attributes a self-registered user to a stale inviter', () => {
  // Mirrors the exact live bug: Inkwell self-signed up with no active invitation row,
  // even though a previously deleted account with the same email had a historical USER_PROVISION log.
  const res = resolveUserAttribution({
    uid: 'user-inkwell',
    superAdminUid: 'super-admin-1',
    userCreatedAt: '2026-11-29T08:53:56.717Z',
    registrationSource: null,
    invitedByUserId: null,
    managedByAdminId: null,
    activeInvitation: null,
  });
  assert.deepEqual(res, {origin: 'self_registered', creatorUid: null});

  // Explicit self_registered beats any lingering invitation row.
  const explicitSelf = resolveUserAttribution({
    uid: 'user-new-self',
    superAdminUid: 'super-admin-1',
    userCreatedAt: '2026-11-30T10:00:00.000Z',
    registrationSource: 'self_registered',
    invitedByUserId: null,
    managedByAdminId: null,
    activeInvitation: {landlordId: 'beatrice-1', createdAt: '2026-11-25T09:00:00.000Z'},
  });
  assert.deepEqual(explicitSelf, {origin: 'self_registered', creatorUid: null});

  // Super Admin invitation resolves to created_by_me.
  const createdBySuper = resolveUserAttribution({
    uid: 'user-invited-by-super',
    superAdminUid: 'super-admin-1',
    userCreatedAt: '2026-11-30T10:00:00.000Z',
    registrationSource: 'invited',
    invitedByUserId: 'super-admin-1',
    managedByAdminId: null,
    activeInvitation: null,
  });
  assert.deepEqual(createdBySuper, {origin: 'created_by_me', creatorUid: 'super-admin-1'});

  // Active invite from another landlord resolves to invited_by_other with that creator.
  const invitedByLandlord = resolveUserAttribution({
    uid: 'user-tenant-1',
    superAdminUid: 'super-admin-1',
    userCreatedAt: '2026-11-30T10:00:00.000Z',
    registrationSource: null,
    invitedByUserId: null,
    managedByAdminId: null,
    activeInvitation: {landlordId: 'beatrice-1', createdAt: '2026-11-30T09:50:00.000Z'},
  });
  assert.deepEqual(invitedByLandlord, {origin: 'invited_by_other', creatorUid: 'beatrice-1'});

  // Invitation created AFTER the user already self-registered is ignored for legacy accounts.
  const inviteAfterSignup = resolveUserAttribution({
    uid: 'user-before-invite',
    superAdminUid: 'super-admin-1',
    userCreatedAt: '2026-11-20T10:00:00.000Z',
    registrationSource: null,
    invitedByUserId: null,
    managedByAdminId: null,
    activeInvitation: {landlordId: 'beatrice-1', createdAt: '2026-11-25T10:00:00.000Z'},
  });
  assert.deepEqual(inviteAfterSignup, {origin: 'self_registered', creatorUid: null});
});

test('deriveAccountLifecycleState classifies stopped signups and active accounts explicitly', () => {
  const now = new Date('2026-11-30T10:00:00.000Z');

  // Self-registered landlord who closed browser at paywall
  const atPlanGate = deriveAccountLifecycleState({
    role: 'landlord',
    subscriptionStatus: 'none',
    subscriptionPlan: null,
    email: 'newlandlord@example.com',
    emailVerified: false,
    now,
  });
  assert.equal(atPlanGate, 'stopped_at_plan_gate');
  assert.equal(isStoppedAtSignupState(atPlanGate), true);

  // Landlord who initiated checkout and abandoned payment
  const atCheckout = deriveAccountLifecycleState({
    role: 'landlord',
    subscriptionStatus: 'pending',
    subscriptionPlan: 'starter:monthly',
    email: 'payer@example.com',
    emailVerified: true,
    hasAbandonedCheckout: true,
    now,
  });
  assert.equal(atCheckout, 'stopped_at_checkout');
  assert.equal(isStoppedAtSignupState(atCheckout), true);

  // Self-registered house hunter who never verified email
  const unverifiedHunter = deriveAccountLifecycleState({
    role: 'hunter',
    email: 'hunter@example.com',
    emailVerified: false,
    registrationSource: 'self_registered',
    now,
  });
  assert.equal(unverifiedHunter, 'stopped_email_unverified');
  assert.equal(isStoppedAtSignupState(unverifiedHunter), true);

  // Phone-only house hunter (synthetic @phone.myboma.app email) is active
  const phoneHunter = deriveAccountLifecycleState({
    role: 'hunter',
    email: '254712345678@phone.myboma.app',
    emailVerified: false,
    registrationSource: 'self_registered',
    now,
  });
  assert.equal(phoneHunter, 'active_member');
  assert.equal(isStoppedAtSignupState(phoneHunter), false);

  // Active free landlord
  assert.equal(
    deriveAccountLifecycleState({
      role: 'landlord',
      subscriptionStatus: 'active',
      subscriptionPlan: 'free',
      email: 'free@example.com',
      emailVerified: true,
      now,
    }),
    'active_free',
  );

  // Active paid landlord
  assert.equal(
    deriveAccountLifecycleState({
      role: 'landlord',
      subscriptionStatus: 'active',
      subscriptionPlan: 'starter:monthly',
      subscriptionExpiresAt: '2026-12-25T00:00:00.000Z',
      email: 'paid@example.com',
      emailVerified: true,
      now,
    }),
    'active_paid',
  );

  // Expired paid landlord
  assert.equal(
    deriveAccountLifecycleState({
      role: 'landlord',
      subscriptionStatus: 'active',
      subscriptionPlan: 'pro:monthly',
      subscriptionExpiresAt: '2026-11-01T00:00:00.000Z',
      email: 'expired@example.com',
      emailVerified: true,
      now,
    }),
    'subscription_expired',
  );

  // Suspended overrides everything
  assert.equal(
    deriveAccountLifecycleState({
      role: 'landlord',
      status: 'suspended',
      subscriptionStatus: 'active',
      subscriptionPlan: 'free',
      now,
    }),
    'suspended',
  );

  // Legal transition checks
  assert.equal(canTransitionAccountLifecycle('stopped_at_plan_gate', 'stopped_at_checkout'), true);
  assert.equal(canTransitionAccountLifecycle('stopped_at_checkout', 'active_paid'), true);
  assert.equal(canTransitionAccountLifecycle('active_member', 'stopped_at_plan_gate'), false);
  assert.ok(ACCOUNT_LIFECYCLE_META.stopped_at_plan_gate.label.length > 0);
});

test('resolveAppScreen resolves top-level screen deterministically without implicit overlap', () => {
  const base = {
    pathname: '/',
    loading: false,
    sessionPending: false,
    hadSession: false,
    hasAuthUser: false,
    hasProfile: false,
    hasProfileError: false,
    isImpersonating: false,
    mustChangePassword: false,
    landlordNeedsSubscription: false,
  };

  assert.equal(resolveAppScreen({...base, loading: true, sessionPending: true, hadSession: true}), 'boot_loading');
  assert.equal(resolveAppScreen({...base, pathname: '/invite', hasAuthUser: true, hasProfile: true}), 'invite_page');
  assert.equal(resolveAppScreen({...base, pathname: '/contact', hasAuthUser: true, hasProfile: true}), 'contact_page');
  assert.equal(resolveAppScreen({...base}), 'public_page');
  assert.equal(resolveAppScreen({...base, hasAuthUser: true}), 'profile_loading');
  assert.equal(resolveAppScreen({...base, hasAuthUser: true, hasProfileError: true}), 'profile_error');
  assert.equal(
    resolveAppScreen({...base, hasAuthUser: true, hasProfile: true, mustChangePassword: true}),
    'force_password_reset',
  );
  assert.equal(
    resolveAppScreen({...base, hasAuthUser: true, hasProfile: true, landlordNeedsSubscription: true}),
    'landlord_plan_gate',
  );
  // Super Admin impersonating a landlord bypasses paywall & password reset gates.
  assert.equal(
    resolveAppScreen({
      ...base,
      hasAuthUser: true,
      hasProfile: true,
      landlordNeedsSubscription: true,
      mustChangePassword: true,
      isImpersonating: true,
    }),
    'workspace',
  );
});
