import {canEditRentDestination, policyPath, staffRestriction} from '../staffAccess.ts';
import * as Sentry from '@sentry/node';
import {isRlsEnabled} from '../../db/requestContext.ts';
import {runInRlsScope} from '../../db/rlsScope.ts';
import {and, eq} from 'drizzle-orm';
import {type NextFunction, type Request, type Response} from 'express';
import {makeLimiter as limiter} from './rateLimits.ts';
import {fromNodeHeaders} from 'better-auth/node';
import {type ZodSchema} from 'zod';
import {auth} from '../auth.ts';
import {db, schema} from '../../db/client.ts';
import {isSuperAdminEmail} from '../../config/superAdmin.ts';
import {syncSuperAdminFromEnv} from '../adminHandlers.ts';
import {applyAccountLimits, isFreePlan, parseSubscriptionPlan, SUBSCRIPTION_TIERS} from '../../../shared/landlordSubscription.ts';
import type {AuthenticatedRequest, UserProfileRecord} from '../types.ts';
import {uuidSchema} from './schemas.ts';

export type ClientKind = 'web' | 'mobile';

/** Read endpoints behind the demo's locked pages (Rent & payments, co-managers). */
export const DEMO_LOCKED_ROUTES: ReadonlySet<string> = new Set([
  '/landlord/meter-readings',
  '/landlord/paybill-transactions',
  '/landlord/owner-payouts',
  '/landlord/owner-statements',
  '/landlord/owner-statements.csv',
  '/landlord/reports/summary',
  '/landlord/reports/:kind.csv',
  '/landlord/co-managers',
]);

export const isDemoLockedRoute = (routePath: unknown) => typeof routePath === 'string' && DEMO_LOCKED_ROUTES.has(routePath);

export function asyncHandler(
  handler: (req: AuthenticatedRequest, res: Response, next: NextFunction) => Promise<void>,
) {
  return (req: Request, res: Response, next: NextFunction) => {
    handler(req as AuthenticatedRequest, res, next).catch(next);
  };
}

export const sanitizeString = (value: string) =>
  value
    .normalize('NFKC')
    .replace(/<[^>]*>/g, '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim();

export const sanitizeInput = (value: unknown, keyName?: string): unknown => {
  // Never sanitize passwords
  if (keyName?.toLowerCase().includes('password')) return value;
  
  if (typeof value === 'string') return sanitizeString(value);
  if (Array.isArray(value)) return value.map((item) => sanitizeInput(item, keyName));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, entry]) => [key, sanitizeInput(entry, key)]),
    );
  }
  return value;
};

export const validateBody =
  <T>(schema: ZodSchema<T>) =>
  (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const parsed = schema.safeParse(sanitizeInput(req.body));
    if (!parsed.success) {
      console.error('[Validation Failed]', parsed.error.issues);
      return res.status(400).json({
        error: 'Invalid request body',
        details: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      });
    }

    req.validatedBody = parsed.data;
    next();
  };

/**
 * Server-written audit trail. Client-posted audit entries (/audit-logs) are only a
 * convenience; security-relevant events are recorded here, where they can't be skipped.
 */
export const recordAudit = async (
  actor: {uid: string; email: string; platformId?: string | null} | null,
  action: string,
  resource: string | null,
  resourceId: string | null,
  metadata?: Record<string, unknown>,
) => {
  try {
    // Savepoint: a failed audit insert must not abort the request's RLS transaction.
    await db.transaction((tx) => tx.insert(schema.auditLogs).values({
      userId: actor?.uid ?? null,
      userEmail: actor?.email ?? null,
      platformId: actor?.platformId ?? null,
      action,
      resource,
      resourceId,
      metadata: {...(metadata ?? {}), source: 'server'},
    }));
  } catch (error) {
    console.error('[Audit] Failed to record', action, error);
    Sentry.captureException(error);
  }
};

export const getClientKind = (req: Request): ClientKind => (req.baseUrl.includes('/mobile') ? 'mobile' : 'web');

/** Server-side source of truth for "is this landlord paid up" — the UI gate is cosmetic. */
export const hasActiveSubscription = (profile: UserProfileRecord) =>
  profile.subscriptionStatus === 'active' &&
  (!profile.subscriptionExpiresAt || new Date(profile.subscriptionExpiresAt).getTime() > Date.now());

/** Pro Plus / Agency "property manager": role 'admin' earned by an active paid agency plan (not a staff admin). */
export const isAgencyAdmin = (profile: UserProfileRecord) =>
  profile.role === 'admin' &&
  !profile.isAdmin &&
  !profile.isSuperAdmin &&
  !isFreePlan(profile.subscriptionPlan) &&
  hasActiveSubscription(profile);

/** Unit limit for the caller's plan; null = unlimited. Platform admins are unlimited. */
export const unitLimitFor = (profile: UserProfileRecord): number | null => {
  if (profile.isSuperAdmin || profile.isAdmin) return null;
  const parsed = parseSubscriptionPlan(profile.subscriptionPlan);
  if (!parsed || !hasActiveSubscription(profile)) return 0;
  const builtIn = SUBSCRIPTION_TIERS[parsed.tier as keyof typeof SUBSCRIPTION_TIERS];
  if (!builtIn) return null;
  return applyAccountLimits(builtIn.features, profile).maxListings;
};

/** Building limit for the caller's plan; null = unlimited. Platform admins are unlimited. */
export const buildingLimitFor = (profile: UserProfileRecord): number | null => {
  if (profile.isSuperAdmin || profile.isAdmin) return null;
  const parsed = parseSubscriptionPlan(profile.subscriptionPlan);
  if (!parsed || !hasActiveSubscription(profile)) return 0;
  const builtIn = SUBSCRIPTION_TIERS[parsed.tier as keyof typeof SUBSCRIPTION_TIERS];
  return builtIn ? applyAccountLimits(builtIn.features, profile).maxBuildings : null;
};

/** Free-plan landlords get up to 2 units and 1 building. Platform admins never are. */
export const isOnFreePlan = (profile: UserProfileRecord) =>
  !profile.isSuperAdmin && !profile.isAdmin && isFreePlan(profile.subscriptionPlan);

export const FREE_PLAN_BUILDING_ERROR = 'Your current plan building limit has been reached. Upgrade your plan to add more buildings.';

/** Routes a co-manager may not use on the owner's behalf (account-level, not portfolio). */
const OWNER_ONLY_ROUTE = /^\/(me(\/|$)|landlord\/subscription|landlord\/co-managers|co-managers|platforms\/[^/]+\/branding)/;
export const isOwnerOnlyRoute = (path: string, ownerUid: string) => {
  path = policyPath(path);
  if (OWNER_ONLY_ROUTE.test(path) || path === '/admin/agency/branding') return true;
  const user = /^\/users\/([^/]+)/.exec(path);
  if (!user) return false;
  try {
    return decodeURIComponent(user[1]).toLowerCase() === ownerUid.toLowerCase();
  } catch {
    return true;
  }
};

/** The one route an account archived for deletion may still call. */
export const ACCOUNT_RESTORE_PATH = '/me/account/restore';

export const requireAuth = asyncHandler(async (req, res, next) => {
  // Native clients send `Authorization: Bearer <token>` (resolved by the bearer
  // plugin); web clients send the Better-Auth session cookie instead — both are
  // present on req.headers, so getSession alone determines whether either is valid.
  const session = await auth.api.getSession({headers: fromNodeHeaders(req.headers)});

  if (!session?.user) {
    res.status(401).json({error: 'Not authenticated'});
    return;
  }

  const profileRow = await db.query.users.findFirst({
    where: eq(schema.users.uid, session.user.id),
  });

  if (!profileRow) {
    res.status(403).json({error: 'User profile is not provisioned'});
    return;
  }

  // Old Supabase Auth enforced suspension via `ban_duration` at the auth-provider
  // level; there is no equivalent here, so it's enforced at this single chokepoint
  // instead (server/adminHandlers.ts's handleSuspendUser only flips this DB column).
  if (profileRow.status === 'suspended') {
    res.status(403).json({error: 'This account has been suspended'});
    return;
  }

  // Archived for deletion (routes/users.ts): the only thing the owner can do is restore it.
  if (profileRow.deletionScheduledFor && req.path !== ACCOUNT_RESTORE_PATH) {
    res.status(403).json({
      error: 'This account is scheduled for deletion.',
      code: 'account_pending_deletion',
      deletionScheduledFor: profileRow.deletionScheduledFor,
    });
    return;
  }

  let profile = profileRow as unknown as UserProfileRecord;
  // Only a verified mailbox may claim an env-listed super admin address; otherwise
  // whoever registers that address first would inherit full platform control.
  if (session.user.emailVerified) {
    profile = await syncSuperAdminFromEnv(profile, isSuperAdminEmail);
  }

  // Support impersonation: a super admin may view the app AS another user by sending
  // X-Impersonate-User. It is read-only (GET only) so support staff can't act on the
  // user's behalf, and the start of every session is audited server-side.
  const impersonateUid = req.headers['x-impersonate-user'];
  if (typeof impersonateUid === 'string' && impersonateUid && impersonateUid !== profile.uid) {
    if (!profile.isSuperAdmin) {
      res.status(403).json({error: 'Impersonation requires super admin'});
      return;
    }
    if (req.method !== 'GET') {
      res.status(403).json({error: 'Impersonation is read-only. Exit impersonation to make changes.'});
      return;
    }
    if (!uuidSchema.safeParse(impersonateUid).success) {
      res.status(400).json({error: 'Invalid impersonation user ID'});
      return;
    }
    const target = await db.query.users.findFirst({where: eq(schema.users.uid, impersonateUid)});
    if (!target) {
      res.status(404).json({error: 'Impersonated user not found'});
      return;
    }
    if (target.isSuperAdmin) {
      res.status(403).json({error: 'Super admin accounts cannot be impersonated.'});
      return;
    }
    req.impersonator = profile;
    profile = target as unknown as UserProfileRecord;
  }

  // Co-managers: someone a landlord invited (e.g. a spouse) acts as that landlord by sending
  // X-Act-As: <owner uid>. Everything then runs as the owner (scoping, RLS), except
  // account-level routes that stay with the owner: profile/password/payout credentials,
  // billing, branding and the co-manager list itself.
  // Also allowed during read-only super-admin impersonation (GET already enforced above)
  // so support can verify the exact shared portfolio the impersonated co-manager sees.
  const actAsUid = req.headers['x-act-as'];
  if (typeof actAsUid === 'string' && actAsUid && actAsUid !== profile.uid) {
    if (!uuidSchema.safeParse(actAsUid).success) {
      res.status(400).json({error: 'Invalid account ID'});
      return;
    }
    const grant = await db.query.coManagers.findFirst({
      where: and(
        eq(schema.coManagers.ownerId, actAsUid),
        eq(schema.coManagers.memberId, profile.uid),
        eq(schema.coManagers.status, 'active'),
      ),
      columns: {id: true, access: true, canEditRentDestination: true},
    });
    if (!grant) {
      res.status(403).json({error: 'You no longer have access to this account.', code: 'co_manager_revoked'});
      return;
    }
    const sharedRead = req.method === 'GET' && (
      req.route?.path === '/co-managers/accounts' || req.route?.path === '/platforms/:id/branding'
    );
    if (!sharedRead && isOwnerOnlyRoute(req.path, actAsUid)) {
      res.status(403).json({error: 'Only the account owner can change this.'});
      return;
    }
    const access = grant.access === 'full' ? 'full' : 'staff';
    req.canEditRentDestination = canEditRentDestination(grant);
    const restriction = staffRestriction(access, req.method, req.path, req.body);
    if (restriction) {
      res.status(403).json({error: restriction, code: 'staff_restricted'});
      return;
    }
    req.coManagerAccess = access;
    const owner = await db.query.users.findFirst({where: eq(schema.users.uid, actAsUid)});
    if (!owner || owner.status === 'suspended' || owner.deletionScheduledFor) {
      res.status(403).json({error: 'This account is not available.'});
      return;
    }
    req.coManager = profile;
    // Platform privileges belong to the signed-in administrator alone.
    profile = {...owner, isSuperAdmin: false, isAdmin: false} as unknown as UserProfileRecord;
  }

  // The shared demo account is strictly read-only.
  if (profile.isDemo && req.method !== 'GET') {
    res.status(403).json({error: 'This is a read-only demo. Create a free account to make changes.', code: 'demo_read_only'});
    return;
  }
  // ...and cannot read the People and Finance & operations pages at all; the app shows
  // them locked, and this keeps them locked for anyone calling the API directly.
  if (profile.isDemo && isDemoLockedRoute(req.route?.path)) {
    res.status(403).json({error: 'Create a free account to view this page.', code: 'demo_locked'});
    return;
  }

  // Security (HIGH-01): Enforce role boundaries on /landlord/* so tenants and hunters
  // cannot call landlord-only mutations (e.g. statement-import, expenses, billing setup).
  const routePath = req.route?.path;
  if (typeof routePath === 'string' && routePath.startsWith('/landlord/')) {
    const isAdminOrLandlord = Boolean(profile.isSuperAdmin || profile.isAdmin || profile.role === 'landlord' || profile.role === 'admin');
    if (!isAdminOrLandlord) {
      const allowedCaretaker = profile.role === 'caretaker' && routePath === '/landlord/meter-readings';
      const allowedHunterUpgrade = profile.role === 'hunter' && routePath.startsWith('/landlord/subscription/');
      if (!allowedCaretaker && !allowedHunterUpgrade) {
        res.status(403).json({error: 'Landlord access required'});
        return;
      }
    }
  }
  req.authUser = {
    id: session.user.id,
    email: session.user.email,
    emailVerified: Boolean(session.user.emailVerified),
    createdAt: (session.user as {createdAt?: Date | string | null}).createdAt ?? null,
  };
  req.profile = profile;
  req.clientKind = getClientKind(req);
  // Strict per-user cache isolation: never allow browsers or proxies to reuse an
  // authenticated API response across accounts or sessions.
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('Vary', 'Cookie, Authorization');
  Sentry.setUser({id: session.user.id});

  // Database-enforced tenant boundary (backend/migrations/08-row-level-security.sql): the rest
  // of the request runs in one transaction scoped to this user's identity. When
  // impersonating, the scope is the target user's (read-only, see above).
  if (isRlsEnabled()) {
    await runInRlsScope(
      {
        uid: profile.uid,
        email: profile.email,
        platformId: profile.platformId ?? null,
        isAdmin: Boolean(profile.isAdmin),
        isSuperAdmin: Boolean(profile.isSuperAdmin),
      },
      res,
      next,
    );
    return;
  }
  next();
});

export const requireAdmin = asyncHandler(async (req, res, next) => {
  // Platform admin rights come only from the isAdmin/isSuperAdmin flags, which only super
  // admins can grant. The Pro Plus "agency admin" (role === 'admin') is honoured only
  // while a paid, unexpired Pro Plus plan backs it — `role` alone is never trusted.
  const profile = req.profile;
  if (!profile?.isSuperAdmin && !profile?.isAdmin && !(profile && isAgencyAdmin(profile))) {
    res.status(403).json({error: 'Admin access required'});
    return;
  }
  next();
});

export const requireSuperAdmin = asyncHandler(async (req, res, next) => {
  if (!req.profile?.isSuperAdmin) {
    res.status(403).json({error: 'Super admin access required'});
    return;
  }
  next();
});

export const getValidatedBody = <T>(req: AuthenticatedRequest) => req.validatedBody as T;

/*
 * Rate limits. Every /api request passes apiLimiter first; the rest stack on top.
 * "session" keys use a hash of the session cookie or bearer token (falls back to IP when
 * signed out), so people on one shared network/NAT do not throttle each other.
 *
 * | Limiter            | Applies to                                         | Limit             | Key          |
 * |--------------------|----------------------------------------------------|-------------------|--------------|
 * | apiLimiter         | every /api request (webhooks excluded)             | 300 / min         | session / IP |
 * | credentialLimiter  | sign-in, sign-up, password reset, verify email     | 10 failed / 5 min | IP           |
 * | publicLimiter      | public reads: listings, legal, files               | 600 / 15 min      | IP           |
 * | writeLimiter       | every signed-in POST/PUT/PATCH/DELETE              | 60 / min          | session      |
 * | uploadLimiter      | POST /uploads                                      | 20 / 10 min       | session      |
 * | paymentLimiter     | rent + subscription checkout, STK push             | 12 / min          | session      |
 * | inviteSendLimiter  | inviting / provisioning users and platforms        | 20 / hour         | session      |
 * | enquiryLimiter     | POST /api/public/enquiries (2 emails each)         | 10 / hour         | IP           |
 * | waitlistLimiter    | waitlist join / unsubscribe                        | 20 / 15 min       | IP           |
 * | cronLimiter        | /api/cron/daily (also needs CRON_SECRET)           | 10 / hour         | IP           |
 * | webhookLimiter     | M-Pesa, Pesapal, Stripe callbacks                  | 180 / min         | IP           |
 *
 * Better Auth also applies its own short-window limits on /api/auth (e.g. 3 sign-ins per
 * 10 s per IP). Blocked requests get 429 {error} plus Retry-After / RateLimit headers.
 */

const MINUTE = 60 * 1000;

/** Payment providers retry failed callbacks, but never let our own limiter drop them. */
const isProviderCallback = (req: Request) => /^\/(webhooks\/|hooks\/c2b\/|payments\/pesapal\/callback)/.test(req.path);

export const apiLimiter = limiter('apiLimiter', {
  windowMs: MINUTE,
  limit: 300,
  key: 'session',
  error: 'Too many requests. Please slow down and try again in a minute.',
  skip: isProviderCallback,
});

export const credentialLimiter = limiter('credentialLimiter', {
  windowMs: 15 * MINUTE,
  limit: 8,
  // Successful sign-ins do not count here; repeated failed passwords / bad tokens are blocked.
  skipSuccessfulRequests: true,
  error: 'Too many failed sign-in attempts. Please wait 15 minutes and try again.',
});

/** Hard ceiling on total sign-in / sign-up bursts from a single IP (even if some succeed). */
export const signInBurstLimiter = limiter('signInBurstLimiter', {
  windowMs: 15 * MINUTE,
  limit: 20,
  error: 'Too many authentication requests from your connection. Please wait a few minutes and try again.',
});

/**
 * Strict cap on verification emails, password-reset links, and OTP code exchanges.
 * Crucially does NOT skip successful (200) responses, preventing inbox/SMS bombing.
 */
export const codeResendLimiter = limiter('codeResendLimiter', {
  windowMs: 10 * MINUTE,
  limit: 4,
  error: 'Too many verification or reset code requests. Please wait 10 minutes before requesting another code.',
});

export const codeResendHourlyLimiter = limiter('codeResendHourlyLimiter', {
  windowMs: 60 * MINUTE,
  limit: 10,
  error: 'Hourly limit reached for verification and reset codes. Please try again in an hour.',
});

export const inviteResendLimiter = limiter('inviteResendLimiter', {
  windowMs: 15 * MINUTE,
  limit: 5,
  key: 'session',
  error: 'Too many invitation resends in a short time. Please wait 15 minutes and try again.',
});

export const reminderLimiter = limiter('reminderLimiter', {
  windowMs: 15 * MINUTE,
  limit: 15,
  key: 'session',
  error: 'Too many rent reminders sent recently. Please wait a few minutes before sending more.',
});

export const publicLimiter = limiter('publicLimiter', {
  windowMs: 15 * MINUTE,
  limit: 600,
  error: 'Too many requests, please try again later.',
});

/** Signed-in reads. Kept for the BFF router; apiLimiter already bounds overall volume. */
export const authLimiter = limiter('authLimiter', {
  windowMs: 5 * MINUTE,
  limit: 600,
  key: 'session',
  error: 'Too many requests. Please slow down and try again shortly.',
});

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export const writeLimiter = limiter('writeLimiter', {
  windowMs: MINUTE,
  limit: 60,
  key: 'session',
  error: 'You are making changes too quickly. Please wait a moment and try again.',
  skip: (req) => !WRITE_METHODS.has(req.method),
});

export const uploadLimiter = limiter('uploadLimiter', {
  windowMs: 10 * MINUTE,
  limit: 20,
  key: 'session',
  error: 'Too many uploads. Please wait a few minutes and try again.',
});

export const paymentLimiter = limiter('paymentLimiter', {
  windowMs: MINUTE,
  limit: 12,
  key: 'session',
  error: 'Too many payment attempts. Please wait and try again.',
});

export const inviteSendLimiter = limiter('inviteSendLimiter', {
  windowMs: 60 * MINUTE,
  limit: 20,
  key: 'session',
  error: 'Too many invitations sent. Please try again in an hour.',
});

export const webhookLimiter = limiter('webhookLimiter', {
  windowMs: MINUTE,
  limit: 180,
  error: 'Webhook rate limit exceeded.',
});

/** Paybill confirmations: a busy Paybill on the 1st of the month sends far more than STK callbacks. */
export const paybillLimiter = limiter('paybillLimiter', {
  windowMs: MINUTE,
  limit: 1200,
  error: 'Webhook rate limit exceeded.',
});

export const waitlistLimiter = limiter('waitlistLimiter', {
  windowMs: 15 * MINUTE,
  limit: 20,
  error: 'Too many waitlist requests. Please wait and try again.',
});

/** Public enquiries cause two email deliveries, so keep a tighter independent limit. */
export const enquiryLimiter = limiter('enquiryLimiter', {
  windowMs: 60 * MINUTE,
  limit: 10,
  error: 'Too many enquiries from this connection. Please try again later.',
});

export const cronLimiter = limiter('cronLimiter', {
  windowMs: 60 * MINUTE,
  limit: 10,
  error: 'Too many cron requests.',
});
