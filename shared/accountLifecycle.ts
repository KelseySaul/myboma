/**
 * Explicit finite state machines for MyBoma account onboarding, registration attribution,
 * and client screen routing. Shared between backend and frontend so every screen, gate,
 * and Super Admin analytics report agrees on the exact state of every account.
 */
import { isFreePlan } from './landlordSubscription';

/** Days an account stays archived after its owner deletes it, before it is deleted for good. */
export const ACCOUNT_DELETION_GRACE_DAYS = 30;

export type StoredRegistrationSource = 'self_registered' | 'invited' | 'admin_provisioned';
export type UserAttributionOrigin = 'self_registered' | 'created_by_me' | 'invited_by_other';

export type AccountLifecycleState =
  | 'invited_pending'
  | 'stopped_at_profile'
  | 'stopped_email_unverified'
  | 'stopped_at_plan_gate'
  | 'stopped_at_checkout'
  | 'password_reset_required'
  | 'active_free'
  | 'active_paid'
  | 'active_member'
  | 'subscription_expired'
  | 'suspended';

/** Explicit legal state transitions for the account lifecycle FSM. */
export const ACCOUNT_LIFECYCLE_TRANSITIONS: Record<AccountLifecycleState, readonly AccountLifecycleState[]> = {
  invited_pending: ['password_reset_required', 'stopped_at_plan_gate', 'active_free', 'active_paid', 'active_member'],
  stopped_at_profile: ['stopped_email_unverified', 'stopped_at_plan_gate', 'active_member', 'suspended'],
  stopped_email_unverified: ['stopped_at_plan_gate', 'active_member', 'suspended'],
  stopped_at_plan_gate: ['stopped_at_checkout', 'active_free', 'active_paid', 'suspended'],
  stopped_at_checkout: ['stopped_at_plan_gate', 'active_free', 'active_paid', 'suspended'],
  password_reset_required: ['stopped_at_plan_gate', 'active_free', 'active_paid', 'active_member', 'suspended'],
  active_free: ['stopped_at_checkout', 'active_paid', 'suspended'],
  active_paid: ['subscription_expired', 'active_free', 'suspended'],
  active_member: ['suspended'],
  subscription_expired: ['stopped_at_checkout', 'active_paid', 'active_free', 'suspended'],
  suspended: ['active_free', 'active_paid', 'active_member', 'subscription_expired', 'stopped_at_plan_gate'],
};

export function canTransitionAccountLifecycle(
  from: AccountLifecycleState,
  to: AccountLifecycleState,
): boolean {
  if (from === to) return true;
  return ACCOUNT_LIFECYCLE_TRANSITIONS[from].includes(to);
}

export const STOPPED_AT_SIGNUP_STATES: ReadonlySet<AccountLifecycleState> = new Set<AccountLifecycleState>([
  'invited_pending',
  'stopped_at_profile',
  'stopped_email_unverified',
  'stopped_at_plan_gate',
  'stopped_at_checkout',
]);

export function isStoppedAtSignupState(state: AccountLifecycleState): boolean {
  return STOPPED_AT_SIGNUP_STATES.has(state);
}

export interface AccountLifecycleMeta {
  label: string;
  shortLabel: string;
  stoppedStepLabel: string;
  description: string;
  tone: 'emerald' | 'violet' | 'amber' | 'rose' | 'sky' | 'neutral';
}

export const ACCOUNT_LIFECYCLE_META: Record<AccountLifecycleState, AccountLifecycleMeta> = {
  invited_pending: {
    label: 'Invite pending',
    shortLabel: 'Invite pending',
    stoppedStepLabel: 'Invitation email not accepted yet',
    description: 'An invitation link was sent, but the user has not finished creating their password yet.',
    tone: 'sky',
  },
  stopped_at_profile: {
    label: 'Incomplete sign-up',
    shortLabel: 'Incomplete sign-up',
    stoppedStepLabel: 'Stopped during account creation',
    description: 'Auth record was created, but onboarding profile setup never finished.',
    tone: 'amber',
  },
  stopped_email_unverified: {
    label: 'Email not verified',
    shortLabel: 'Unverified email',
    stoppedStepLabel: 'Stopped before verifying email',
    description: 'Account was created via self sign-up, but the verification link was never clicked.',
    tone: 'amber',
  },
  stopped_at_plan_gate: {
    label: 'Stopped at plan gate',
    shortLabel: 'Stopped at plan',
    stoppedStepLabel: 'Stopped on plan selection (Free / Paid)',
    description: 'Signed up as a landlord or property manager and exited before confirming Free or starting Paid checkout.',
    tone: 'amber',
  },
  stopped_at_checkout: {
    label: 'Abandoned checkout',
    shortLabel: 'Stopped at payment',
    stoppedStepLabel: 'Started payment checkout and did not finish',
    description: 'Chose a paid plan and initiated checkout, but payment has not been completed.',
    tone: 'rose',
  },
  password_reset_required: {
    label: 'Password reset pending',
    shortLabel: 'Reset password',
    stoppedStepLabel: 'Needs to set a permanent password',
    description: 'Signed in with temporary credentials and must set a new password before entering.',
    tone: 'amber',
  },
  active_free: {
    label: 'Active (Free plan)',
    shortLabel: 'Active · Free',
    stoppedStepLabel: 'Completed sign-up',
    description: 'Active landlord on the Free tier (up to 2 units, 1 building).',
    tone: 'emerald',
  },
  active_paid: {
    label: 'Active (Paid plan)',
    shortLabel: 'Active · Paid',
    stoppedStepLabel: 'Completed sign-up',
    description: 'Active prepaid landlord or property manager with an unexpired subscription.',
    tone: 'violet',
  },
  active_member: {
    label: 'Active account',
    shortLabel: 'Active',
    stoppedStepLabel: 'Completed sign-up',
    description: 'Active account with workspace access.',
    tone: 'emerald',
  },
  subscription_expired: {
    label: 'Subscription expired',
    shortLabel: 'Expired',
    stoppedStepLabel: 'Needs renewal',
    description: 'Prepaid subscription term ended and requires renewal.',
    tone: 'rose',
  },
  suspended: {
    label: 'Suspended',
    shortLabel: 'Suspended',
    stoppedStepLabel: 'Account paused',
    description: 'Account access has been paused by an administrator.',
    tone: 'neutral',
  },
};

export interface DeriveAccountLifecycleInput {
  role: string;
  isAdmin?: boolean | null;
  isSuperAdmin?: boolean | null;
  status?: string | null;
  mustChangePassword?: boolean | null;
  email?: string | null;
  emailVerified?: boolean | null;
  registrationSource?: string | null;
  subscriptionPlan?: string | null;
  subscriptionStatus?: string | null;
  subscriptionExpiresAt?: string | Date | null;
  hasAbandonedCheckout?: boolean;
  now?: Date;
}

/**
 * Deterministic derivation of an existing `public.users` account's exact lifecycle state.
 * Mirrors the pre-app paywall rules in `App.tsx` and `isLandlordSubscriptionActive`.
 */
export function deriveAccountLifecycleState(input: DeriveAccountLifecycleInput): AccountLifecycleState {
  if (input.status === 'suspended') return 'suspended';
  if (input.isSuperAdmin) return 'active_member';
  if (input.mustChangePassword) return 'password_reset_required';

  const now = input.now ?? new Date();
  const isStaffAdmin = Boolean(input.isAdmin && !input.isSuperAdmin);
  const isBillingGatedRole =
    input.role === 'landlord' || (input.role === 'admin' && !isStaffAdmin);

  if (isBillingGatedRole) {
    const expiresAt = input.subscriptionExpiresAt ? new Date(input.subscriptionExpiresAt) : null;
    const isValidExpiry = Boolean(expiresAt && !Number.isNaN(expiresAt.getTime()));
    const isExpiredDate = Boolean(isValidExpiry && expiresAt!.getTime() <= now.getTime());
    const subActive =
      input.subscriptionStatus === 'active' &&
      (isFreePlan(input.subscriptionPlan) ||
        (Boolean(input.subscriptionPlan) && (!isValidExpiry || !isExpiredDate)));

    if (subActive) {
      return isFreePlan(input.subscriptionPlan) ? 'active_free' : 'active_paid';
    }

    if (
      input.subscriptionStatus === 'expired' ||
      (input.subscriptionStatus === 'active' && isExpiredDate)
    ) {
      return 'subscription_expired';
    }

    if (input.subscriptionStatus === 'pending' || input.hasAbandonedCheckout) {
      return 'stopped_at_checkout';
    }

    return 'stopped_at_plan_gate';
  }

  if (isStaffAdmin) return 'active_member';

  const normalizedEmail = (input.email || '').trim().toLowerCase();
  const isSyntheticPhoneEmail = normalizedEmail.endsWith('@phone.myboma.app');
  if (
    input.emailVerified === false &&
    !isSyntheticPhoneEmail &&
    input.registrationSource !== 'invited' &&
    input.registrationSource !== 'admin_provisioned'
  ) {
    return 'stopped_email_unverified';
  }

  return 'active_member';
}

export interface ResolveAttributionInput {
  uid: string;
  superAdminUid: string;
  userCreatedAt: Date | string;
  registrationSource?: string | null;
  invitedByUserId?: string | null;
  managedByAdminId?: string | null;
  /** Live row from `invitations` table (never stale historical audit_logs). */
  activeInvitation?: {
    landlordId?: string | null;
    createdAt?: Date | string | null;
  } | null;
}

export interface ResolvedAttribution {
  origin: UserAttributionOrigin;
  creatorUid: string | null;
}

const INVITE_TIMESTAMP_GRACE_MS = 5 * 60 * 1000;

/**
 * Pure, deterministic registration-origin resolver.
 * Fixes misattribution caused by stale historical `USER_PROVISION` audit logs from previously
 * deleted accounts matching a later self-signup with the same email.
 */
export function resolveUserAttribution(input: ResolveAttributionInput): ResolvedAttribution {
  if (input.uid === input.superAdminUid) {
    return { origin: 'self_registered', creatorUid: null };
  }

  if (input.registrationSource === 'self_registered') {
    return { origin: 'self_registered', creatorUid: null };
  }

  const userCreatedMs = new Date(input.userCreatedAt).getTime();
  const validInvitation = (() => {
    if (!input.activeInvitation?.landlordId) return null;
    if (!input.activeInvitation.createdAt) return input.activeInvitation;
    const invMs = new Date(input.activeInvitation.createdAt).getTime();
    if (Number.isNaN(invMs) || Number.isNaN(userCreatedMs)) return input.activeInvitation;
    // Only attribute an existing invitation row if it was created before (or within 5 min of) account creation.
    return invMs <= userCreatedMs + INVITE_TIMESTAMP_GRACE_MS ? input.activeInvitation : null;
  })();

  if (input.registrationSource === 'invited' || input.registrationSource === 'admin_provisioned') {
    const creatorUid =
      input.invitedByUserId ||
      input.managedByAdminId ||
      validInvitation?.landlordId ||
      null;
    if (creatorUid === input.superAdminUid) return { origin: 'created_by_me', creatorUid };
    return { origin: 'invited_by_other', creatorUid };
  }

  // Legacy accounts created before `registrationSource` column existed:
  // Trust ONLY a live `invitations` row or explicit `managedByAdminId` — NEVER historical audit logs.
  const legacyCreatorUid = validInvitation?.landlordId || input.managedByAdminId || null;
  if (!legacyCreatorUid) {
    return { origin: 'self_registered', creatorUid: null };
  }
  return {
    origin: legacyCreatorUid === input.superAdminUid ? 'created_by_me' : 'invited_by_other',
    creatorUid: legacyCreatorUid,
  };
}

/* Explicit App Shell Screen State Machine --------------------------------- */

export type AppScreenState =
  | 'boot_loading'
  | 'invite_page'
  | 'contact_page'
  | 'public_page'
  | 'profile_loading'
  | 'profile_error'
  | 'force_password_reset'
  | 'landlord_plan_gate'
  | 'workspace';

export interface AppScreenContext {
  pathname: string;
  loading: boolean;
  sessionPending: boolean;
  hadSession: boolean;
  hasAuthUser: boolean;
  hasProfile: boolean;
  hasProfileError: boolean;
  isImpersonating: boolean;
  mustChangePassword: boolean;
  landlordNeedsSubscription: boolean;
}

/**
 * Single explicit state machine determining which top-level screen `App.tsx` renders.
 * Eliminates implicit overlapping boolean guards across boot, public routes, paywall, and workspace.
 */
export function resolveAppScreen(ctx: AppScreenContext): AppScreenState {
  if (ctx.loading && (ctx.hasAuthUser || (ctx.sessionPending && ctx.hadSession))) {
    return 'boot_loading';
  }
  // Invitation links must work even while another account is signed in on the same device.
  if (ctx.pathname === '/invite') {
    return 'invite_page';
  }
  // Public Contact Us guided flow works whether signed in or logged out.
  if (ctx.pathname === '/contact') {
    return 'contact_page';
  }
  if (!ctx.hasAuthUser) {
    return 'public_page';
  }
  if (!ctx.hasProfile) {
    return ctx.hasProfileError ? 'profile_error' : 'profile_loading';
  }
  if (ctx.mustChangePassword && !ctx.isImpersonating) {
    return 'force_password_reset';
  }
  if (ctx.landlordNeedsSubscription && !ctx.isImpersonating) {
    return 'landlord_plan_gate';
  }
  return 'workspace';
}
