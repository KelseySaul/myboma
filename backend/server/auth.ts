import { betterAuth } from 'better-auth';
import { promoteVerifiedTenant } from './leases.ts';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { bearer } from 'better-auth/plugins/bearer';
import { and, eq, isNull, sql } from 'drizzle-orm';
// Auth is trusted system code: it always uses the owner connection, never a user's
// RLS-scoped request transaction (provisioning calls signUpEmail inside a request).
import { rootDb as db } from '../db/client.js';
import * as schema from '../db/schema/index.js';
import {sendEmail} from './services/email.ts';
import {authBaseUrl, deploymentOrigins} from './http/config.ts';
import {isInviteSignupInProgress, resolveSignupProfile, shouldSkipVerificationEmail} from './invitePolicy.ts';
import {ensureAccountLifecycleColumns} from './services/accountLifecycleSchema.ts';
import {CLIENT_IP_HEADER} from './http/rateLimits.ts';
import {alertSupportOfSignup} from './services/supportAlerts.ts';
import {activateEligibleCoManagerInvites} from './coManagerService.ts';

// Roles a person may pick for themselves at signup. 'admin' is deliberately absent:
// admin rights are only ever granted by a super admin (provisioning / role endpoint)
// or by an admin invitation once the invitee has proven ownership of the mailbox.
const SELF_SIGNUP_ROLES = ['landlord', 'tenant', 'hunter'] as const;
type Role = (typeof SELF_SIGNUP_ROLES)[number] | 'admin' | 'caretaker';

/**
 * Ports supabase-setup.sql's handle_new_user() trigger: on every new auth user
 * (email/password signup OR Google OAuth), look up a pending `invitations` row by
 * email and seed the app-level `public.users` profile row from it, falling back to
 * whatever the signup form sent (intended_role/phone/full_name), then 'hunter'.
 * There is no Postgres trigger system here, so this runs as a databaseHooks.user.create
 * "after" hook instead — same effect, same idempotent upsert-by-uid semantics.
 */
async function seedProfileForNewAuthUser(
  authUser: { id: string; email?: string | null; name?: string | null; emailVerified?: boolean | null },
  requestBody: Record<string, unknown> | undefined,
  signupMethod: string,
) {
  if (!authUser.email) throw new Error(`New auth user ${authUser.id} has no email; cannot provision a profile.`);
  const normalizedEmail = authUser.email.trim().toLowerCase();

  const invited = await db.query.invitations.findFirst({
    where: eq(schema.invitations.email, normalizedEmail),
  });

  // An invitation (tenant, managed landlord, admin) and any tenancy waiting for this email
  // are honoured only for a mailbox the person has proven they own (Google sign-in here;
  // email/password signups get them via afterEmailVerification or the invite link).
  // Otherwise anyone could register an invited address first and take what was meant for
  // its owner.
  const resolved = resolveSignupProfile({
    invitation: invited ?? null,
    emailVerified: Boolean(authUser.emailVerified),
    requestedRole: requestBody?.intended_role,
    requestedName: requestBody?.full_name as string | undefined,
    requestedPhone: requestBody?.phone as string | undefined,
    authName: authUser.name,
  });
  const resolvedRole: Role = resolved.role;
  const displayName = resolved.displayName;
  const phone = resolved.phone;
  const invitedPlatformId = resolved.platformId;
  const mustChangePassword = Boolean(requestBody?.must_change_password);
  const termsAcceptedAt = (requestBody?.terms_accepted_at as string | undefined) ?? null;
  const termsVersion = (requestBody?.terms_version as string | undefined) ?? null;
  const privacyVersion = (requestBody?.privacy_version as string | undefined) ?? null;

  await ensureAccountLifecycleColumns();

  const existing = await db.query.users.findFirst({ where: eq(schema.users.uid, authUser.id) });
  if (existing) {
    // Mirrors the trigger's ON CONFLICT merge: never clobber values the profile already has.
    await db
      .update(schema.users)
      .set({
        platformId: existing.platformId ?? invitedPlatformId,
        displayName: existing.displayName || displayName,
        phone: existing.phone || phone,
        mustChangePassword: existing.mustChangePassword || mustChangePassword,
      })
      .where(eq(schema.users.uid, authUser.id));
    return;
  }

  const isInvitedSignup = Boolean(resolved.applyInvitation && invited);

  await db.insert(schema.users).values({
    uid: authUser.id,
    platformId: invitedPlatformId,
    managedByAdminId: isInvitedSignup && invited?.role === 'caretaker' ? (invited.landlordId ?? null) : null,
    email: normalizedEmail,
    displayName,
    role: resolvedRole,
    isAdmin: resolvedRole === 'admin',
    isSuperAdmin: false,
    phone,
    mustChangePassword,
    termsAcceptedAt: termsAcceptedAt ? new Date(termsAcceptedAt) : null,
    termsVersion,
    privacyVersion,
    registrationSource: isInvitedSignup ? 'invited' : 'self_registered',
    invitedByUserId: isInvitedSignup ? (invited?.landlordId ?? null) : null,
  });
  // An invite-link signup is created as a plain 'hunter' and only gets its real role once
  // the invitation is applied, so inviteService.acceptInvite sends that alert instead.
  if (!isInviteSignupInProgress(normalizedEmail)) {
    alertSupportOfSignup({
      email: normalizedEmail,
      displayName,
      role: resolvedRole,
      phone,
      method: signupMethod,
      invited: isInvitedSignup,
    });
  }

  if (!resolved.linkLeases) return;
  // Tenancies created by email invitation now point at the real account (uid).
  await db
    .update(schema.leases)
    .set({ tenantUserId: authUser.id })
    .where(and(sql`lower(${schema.leases.tenantEmail}) = ${normalizedEmail}`, isNull(schema.leases.tenantUserId)));
  await activateEligibleCoManagerInvites({
    uid: authUser.id,
    email: normalizedEmail,
    emailVerified: true,
  }).catch(() => undefined);
}

/**
 * Applies a pending invitation and links waiting tenancies once the person has proven they
 * own the mailbox (email/password signups are unverified at creation; see seedProfile).
 */
async function applyInvitationAfterVerification(authUser: { id: string; email?: string | null }) {
  if (!authUser.email) return;
  const email = authUser.email.trim().toLowerCase();
  const invited = await db.query.invitations.findFirst({ where: eq(schema.invitations.email, email) });
  const profile = await db.query.users.findFirst({
    where: eq(schema.users.uid, authUser.id),
    columns: { role: true, platformId: true },
  });

  if (invited && profile) {
    if (invited.role === 'admin') {
      await db
        .update(schema.users)
        .set({
          role: 'admin',
          isAdmin: true,
          platformId: invited.platformId ?? null,
          registrationSource: 'invited',
          invitedByUserId: invited.landlordId ?? null,
        })
        .where(eq(schema.users.uid, authUser.id));
    } else if (profile.role === 'hunter' && (invited.role === 'tenant' || invited.role === 'landlord' || invited.role === 'caretaker')) {
      // Only a plain account is upgraded; a role the person already earned (e.g. a paid
      // landlord) is never replaced by an invitation.
      await db
        .update(schema.users)
        .set({
          role: invited.role,
          platformId: profile.platformId ?? invited.platformId ?? null,
          registrationSource: 'invited',
          invitedByUserId: invited.landlordId ?? null,
          ...(invited.role === 'caretaker' && invited.landlordId ? { managedByAdminId: invited.landlordId } : {}),
        })
        .where(eq(schema.users.uid, authUser.id));
    }
  }

  await db
    .update(schema.leases)
    .set({ tenantUserId: authUser.id })
    .where(and(sql`lower(${schema.leases.tenantEmail}) = ${email}`, isNull(schema.leases.tenantUserId)));
  // Assigned to a unit before verifying (no invitation row): now they can see it.
  await promoteVerifiedTenant(email);
  await activateEligibleCoManagerInvites({
    uid: authUser.id,
    email,
    emailVerified: true,
  }).catch(() => undefined);
}

export const auth = betterAuth({
  database: drizzleAdapter(db, {
    provider: 'pg',
    schema: {
      user: schema.authUser,
      session: schema.authSession,
      account: schema.authAccount,
      verification: schema.authVerification,
    },
  }),
  secret: process.env.BETTER_AUTH_SECRET,
  baseURL: authBaseUrl,
  // The official domain and the Render URL (plus the native app WebViews) can all sign in.
  trustedOrigins: deploymentOrigins,
  emailAndPassword: {
    enabled: true,
    // Off by default so existing (unverified) accounts are not locked out. Turn on with
    // REQUIRE_EMAIL_VERIFICATION=true once existing users have been backfilled/verified.
    requireEmailVerification: process.env.REQUIRE_EMAIL_VERIFICATION === 'true',
    // Reset links are single-use and expire after an hour (Better Auth's default).
    resetPasswordTokenExpiresIn: 60 * 60,
    revokeSessionsOnPasswordReset: true,
    sendResetPassword: async ({ user, url }) => {
      await sendEmail({
        to: user.email,
        subject: 'Reset your MyBoma password',
        template: {
          preheader: 'The link expires in 1 hour.',
          heading: 'Reset your password',
          paragraphs: [
            'Someone asked to reset the password for your MyBoma account. If that was you, use the button below to choose a new one. The link works once and expires in 1 hour.',
          ],
          button: {label: 'Choose a new password', url},
          closing: ["If you didn't ask for this, ignore this email and your password stays the same."],
          footerNote: `Sent to ${user.email} because a password reset was requested.`,
        },
      });
    },
  },
  emailVerification: {
    sendOnSignUp: true,
    autoSignInAfterVerification: true,
    sendVerificationEmail: async ({ user, url }) => {
      if (shouldSkipVerificationEmail(user.email, user.emailVerified)) return;
      await sendEmail({
        to: user.email,
        subject: 'Verify your MyBoma email',
        template: {
          preheader: 'Confirm your email to finish signing up.',
          heading: 'Confirm your email address',
          paragraphs: ['Please confirm this email address to finish creating your MyBoma account.'],
          button: {label: 'Confirm email', url},
          closing: ['If you did not sign up for MyBoma, you can ignore this email.'],
          footerNote: `Sent to ${user.email} because an account was created with this address.`,
        },
      });
    },
    afterEmailVerification: async (user) => {
      await applyInvitationAfterVerification(user);
    },
  },
  rateLimit: {
    enabled: true,
    window: 60,
    max: 30,
    customRules: {
      '/sign-in/email': { window: 60, max: 5 },
      '/sign-up/email': { window: 300, max: 5 },
      '/forget-password': { window: 300, max: 3 },
      '/request-password-reset': { window: 300, max: 3 },
      '/send-verification-email': { window: 300, max: 3 },
      '/reset-password': { window: 300, max: 5 },
      // Read-only and called right after every sign-in. The app's per-session apiLimiter
      // already covers it, so a 429 here can never leave a fresh sign-in looking signed out.
      '/get-session': false,
    },
  },
  session: {
    // Keep remembered sessions signed in for 30 days and refresh daily on active use.
    expiresIn: 60 * 60 * 24 * 30,
    updateAge: 60 * 60 * 24,
    // Avoids a session-table round trip on every API request; revocation takes effect
    // within maxAge.
    cookieCache: { enabled: true, maxAge: 5 * 60 },
  },
  socialProviders: process.env.GOOGLE_CLIENT_ID
    ? {
        google: {
          clientId: process.env.GOOGLE_CLIENT_ID,
          clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
        },
      }
    : undefined,
  advanced: {
    // Set by app.ts from the same resolver our own limiters use (Cloudflare-aware, not spoofable).
    ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
    database: {
      // Keep ids as real UUIDs so public.users.uid can reference user.id directly.
      generateId: 'uuid',
    },
  },
  databaseHooks: {
    user: {
      create: {
        after: async (user, context) => {
          const body = context?.body as Record<string, unknown> | undefined;
          // OAuth accounts are created on the provider callback; everything else is email/password.
          const method = context?.path?.includes('callback') ? 'Google' : 'Email & password';
          await seedProfileForNewAuthUser(user, body, method);
        },
      },
    },
  },
  // No admin plugin: it would add its own role/ban columns to `user`, duplicating
  // public.users' existing role/isAdmin/isSuperAdmin/status columns. Admin user
  // management (create/suspend/delete) is instead implemented directly in
  // server/adminHandlers.ts against those columns + auth.api.signUpEmail / the
  // Drizzle adapter, exactly matching what the app already enforces today.
  plugins: [bearer()],
});

export type Auth = typeof auth;
