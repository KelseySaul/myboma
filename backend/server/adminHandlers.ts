import {freeTrialEndsAt} from '../../shared/freeTrial.ts';
import type {Response} from 'express';
import {withSystemAccess} from '../db/requestContext.ts';
import {eq, ne, and, or, inArray, notInArray, sql} from 'drizzle-orm';
import {resolveLivePlanEntitlements} from './services/subscriptionPlans.ts';
import {cancelOrCloseOpenInvoicesOnMoveOut} from './services/moveOutInvoices.ts';
import {z} from 'zod';
import {createAndSendInvite} from './inviteService.ts';
import {db, schema} from '../db/client.ts';
import {invalidatePublicListings} from './http/cache.ts';
import {mediaUrlSchema} from './http/schemas.ts';
import type {AuthenticatedRequest, UserProfileRecord} from './types.ts';
import {
  assertCanProvision,
  provisionUserSchema,
  COMPLIMENTARY_EXPIRY,
  resolveProvisionedLandlordSubscription,
} from './provisionPolicy.ts';

export {assertCanProvision, provisionUserSchema, resolveProvisionedLandlordSubscription};

export const suspendUserSchema = z
  .object({
    status: z.enum(['active', 'suspended']),
  })
  .strict();

export const manualRentPaidSchema = z
  .object({
    note: z.string().max(500).optional(),
    amount: z.coerce.number().positive().max(100_000_000).optional(),
    method: z.enum(['mpesa', 'bank', 'cash']).optional(),
  })
  .strict();

export const rejectManualRentSchema = z
  .object({
    reason: z.string().trim().max(300).optional(),
  })
  .strict();

import {BRAND_FONT_IDS} from '../../shared/whitelabel.ts';

export const updatePlatformBrandingSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    brandLogoUrl: mediaUrlSchema.or(z.literal('')).nullable().optional(),
    brandPrimaryColor: z.string().regex(/^#([A-Fa-f0-9]{6}|[A-Fa-f0-9]{3})$/).or(z.literal('')).nullable().optional(),
    brandSecondaryColor: z.string().regex(/^#([A-Fa-f0-9]{6}|[A-Fa-f0-9]{3})$/).or(z.literal('')).nullable().optional(),
    brandFont: z.enum(BRAND_FONT_IDS).or(z.literal('')).nullable().optional(),
  })
  .strict();

export const syncSuperAdminFromEnv = async (
  profile: UserProfileRecord,
  isEnvSuperAdmin: (email?: string | null) => boolean,
): Promise<UserProfileRecord> => {
  if (!isEnvSuperAdmin(profile.email) || profile.isSuperAdmin) return profile;

  const [updated] = await db
    .update(schema.users)
    .set({isSuperAdmin: true, isAdmin: true, role: 'admin'})
    .where(eq(schema.users.uid, profile.uid))
    .returning();

  return updated as unknown as UserProfileRecord;
};

export type AuditRecorder = (
  actor: {uid: string; email: string; platformId?: string | null} | null,
  action: string,
  resource: string | null,
  resourceId: string | null,
  metadata?: Record<string, unknown>,
) => Promise<void>;

/** Super admin choices for a new landlord / property manager, carried on the invite. */
const superAdminLandlordOptions = (body: z.infer<typeof provisionUserSchema>) => ({
  // A super admin's property manager is not managed by the super admin.
  ...(body.propertyManager ? {agencyAdmin: true, managedByAdminId: null} : {}),
  // A free trial is not complimentary: the owner must be able to upgrade when it ends.
  ...(body.complimentary && body.trialMonths ? {trialMonths: body.trialMonths} : body.complimentary ? {complimentary: true} : {}),
  ...(body.customUnitLimit !== undefined ? {customUnitLimit: body.customUnitLimit} : {}),
  ...(body.customBuildingLimit !== undefined ? {customBuildingLimit: body.customBuildingLimit} : {}),
});

export const handleProvisionUser = async (
  req: AuthenticatedRequest,
  res: Response,
  isAgencyAdmin = false,
  audit?: AuditRecorder,
) => {
  const body = req.validatedBody as z.infer<typeof provisionUserSchema>;
  const actor = req.profile!;
  assertCanProvision(actor, body, isAgencyAdmin);

  const email = body.email.toLowerCase();
  // A super admin's invitee joins only the platform they explicitly picked; with none picked
  // (the "All platforms" view sends null) they stay on the root platform. Falling back to the
  // super admin's own platformId silently put every invitee on that white-label platform.
  const platformId = actor.isSuperAdmin ? (body.platformId ?? null) : (actor.platformId ?? null);
  // Every invitation records who created it, so the creator (and RLS) can see it later.
  const landlordId =
    body.role === 'tenant' || body.role === 'caretaker'
      ? body.landlordId || actor.uid
      : (body.landlordId ?? actor.uid);

  if (body.landlordId && body.landlordId !== actor.uid && !actor.isSuperAdmin) {
    const owner = await db.query.users.findFirst({where: eq(schema.users.uid, body.landlordId)});
    if (!actor.isAdmin || !actor.platformId || owner?.platformId !== actor.platformId) {
      res.status(403).json({error: 'This landlord is outside your platform.'});
      return;
    }
  }
  if (body.role === 'caretaker' && !actor.isAdmin && !actor.isSuperAdmin && !(await resolveLivePlanEntitlements(actor)).caretakerAccess) {
    res.status(403).json({error: 'Your plan does not include caretakers.'});
    return;
  }

  // Provisioning invites NEW people only. Updating an existing user from here let any
  // landlord rewrite someone else's role, admin flags and rent routing.
  const alreadyRegistered = await db.query.users.findFirst({
    where: sql`lower(${schema.users.email}) = ${email}`,
    columns: {uid: true, role: true},
  });
  if (alreadyRegistered) {
    // A landlord adding an already-registered tenant just records the link; it never
    // touches the user's profile, and never steals another landlord's invitation.
    if (body.role === 'tenant' && (alreadyRegistered.role === 'tenant' || alreadyRegistered.role === 'hunter')) {
      // hunter -> tenant is the only change allowed, and only for an account whose owner has
      // verified the mailbox; an unverified account gets it if and when it is verified.
      const authRow = await db.query.authUser.findFirst({
        where: eq(schema.authUser.id, alreadyRegistered.uid),
        columns: {emailVerified: true},
      });
      if (alreadyRegistered.role === 'hunter' && authRow?.emailVerified) {
        await db.update(schema.users).set({role: 'tenant'}).where(eq(schema.users.uid, alreadyRegistered.uid));
      }
      const [invitation] = await db
        .insert(schema.invitations)
        .values({email, displayName: body.displayName, phone: body.phone ?? null, role: 'tenant', platformId, landlordId: landlordId ?? null})
        .onConflictDoNothing()
        .returning();
      res.status(200).json({uid: alreadyRegistered.uid, email, invitation: invitation ?? null, existing: true});
      return;
    }
    res.status(409).json({error: 'An account with this email already exists.'});
    return;
  }

  // 1. No account is created now. The invitee gets a single-use link and creates the
  // account themselves (choosing their own password) — see server/inviteService.ts. The
  // provisioning-specific profile fields travel with the invite and are applied on accept.
  const isManagedLandlord = body.role === 'landlord';
  const isCaretaker = body.role === 'caretaker';

  // Security (CRIT-04): Validate that every caretaker propertyId belongs to landlordId.
  let validatedPropertyIds: string[] | undefined;
  if (isCaretaker && body.propertyIds?.length) {
    const uniqueIds = [...new Set(body.propertyIds)];
    const ownedRows = await db
      .select({id: schema.properties.id})
      .from(schema.properties)
      .where(and(eq(schema.properties.landlordId, landlordId), inArray(schema.properties.id, uniqueIds)));
    if (ownedRows.length !== uniqueIds.length) {
      res.status(403).json({error: 'One or more selected properties do not belong to this landlord.'});
      return;
    }
    validatedPropertyIds = ownedRows.map((row) => row.id);
  }

  const direct = body.rentRouting === 'direct';
  const profile = {
    rentRecipientId: isManagedLandlord && body.rentRouting === 'admin' ? actor.uid : null,
    managedByAdminId: isManagedLandlord ? actor.uid : isCaretaker ? (landlordId ?? actor.uid) : null,
    rentPayoutMethod: direct ? (body.rentPayoutMethod ?? null) : null,
    mpesaSettlementPhone: direct ? (body.mpesaSettlementPhone || null) : null,
    mpesaSettlementShortCode: direct ? (body.mpesaSettlementShortCode ?? null) : null,
    bankName: direct ? (body.bankName ?? null) : null,
    bankAccountNumber: direct ? (body.bankAccountNumber ?? null) : null,
    bankAccountName: direct ? (body.bankAccountName ?? null) : null,
    ...(validatedPropertyIds?.length ? {propertyIds: validatedPropertyIds} : {}),
    ...(isManagedLandlord && actor.isSuperAdmin
      ? superAdminLandlordOptions(body)
      : {}),
    ...(isManagedLandlord
      ? // Super admins can assign any explicit subscription tier; platform admins cover their
        // landlords; Pro Plus agencies pass their own subscription to managed landlords.
        actor.isSuperAdmin
        ? body.complimentary && body.trialMonths
          ? {
              // Free trial on the chosen plan. The expiry here is provisional: it is counted
              // again from the day the invite is accepted (inviteTrialFields).
              subscriptionPlan: `${body.subscriptionTier || (body.propertyManager ? 'proplus' : 'pro')}:monthly`,
              subscriptionStatus: 'active' as const,
              subscriptionExpiresAt: freeTrialEndsAt(body.trialMonths).toISOString(),
            }
          : body.complimentary
          ? {
              subscriptionPlan: `${body.subscriptionTier || (body.propertyManager ? 'proplus' : 'pro')}:yearly`,
              subscriptionStatus: 'active' as const,
              subscriptionExpiresAt: COMPLIMENTARY_EXPIRY,
            }
          : resolveProvisionedLandlordSubscription(
              body.subscriptionTier ?? (body.propertyManager ? 'proplus' : undefined),
              body.subscriptionBilling ?? 'monthly',
            )
        : actor.isAdmin
          ? {subscriptionPlan: 'proplus:yearly', subscriptionStatus: 'active' as const, subscriptionExpiresAt: '2099-12-31T23:59:59Z'}
          : {
              subscriptionPlan: actor.subscriptionPlan ?? null,
              subscriptionStatus: (actor.subscriptionStatus ?? 'none') as 'none' | 'pending' | 'active' | 'expired' | 'suspended',
              subscriptionExpiresAt: actor.subscriptionExpiresAt ? new Date(actor.subscriptionExpiresAt).toISOString() : null,
            }
      : {}),
  };

  // 2. The invitation row keeps the inviter's registry (LandlordDashboard lists it) and is
  // what Google sign-in / email verification fall back to.
  const invitationValues = {
    email,
    displayName: body.displayName,
    phone: body.phone || null,
    role: body.role,
    platformId,
    landlordId: landlordId ?? null,
  };
  // System access: a stale invitation for this email may belong to someone else
  // (invisible to the caller under RLS) and must still be replaced.
  const [invitation] = await withSystemAccess(() =>
    db
      .insert(schema.invitations)
      .values(invitationValues)
      .onConflictDoUpdate({target: schema.invitations.email, set: invitationValues, setWhere: eq(schema.invitations.landlordId, landlordId)})
      .returning(),
  );

  if (!invitation) {
    res.status(409).json({error: 'An invitation is already pending for this email.'});
    return;
  }

  try {
    await createAndSendInvite({
      email,
      role: body.role,
      platformId,
      landlordId: landlordId ?? null,
      invitedBy: actor.uid,
      invitedByName: actor.displayName || 'MyBoma',
      displayName: body.displayName,
      phone: body.phone || null,
      profile,
    });
  } catch (err) {
    console.error('[Provisioning] Invite email failed:', err);
    res.status(502).json({error: 'The invitation was saved but the email could not be sent. Try again shortly.'});
    return;
  }

  console.log(`[Provisioning] Invited ${body.role} ${email} (by ${actor.uid})`);
  await audit?.(actor, 'USER_PROVISION', 'user', email, {role: body.role});
  res.status(201).json({uid: null, email, invitation, invited: true});
};

const isDedicatedWhiteLabelAdmin = async (actor: {isAdmin?: boolean; isSuperAdmin?: boolean; platformId?: string | null}) => {
  // Security (HIGH-03): Any non-superadmin platform admin attached to a platformId is ALWAYS
  // scoped to that platform — never silently escalated to global staff_admin if ownerEmail is null.
  return Boolean(actor.isAdmin && !actor.isSuperAdmin && actor.platformId);
};

export const handleSuspendUser = async (req: AuthenticatedRequest, res: Response, audit?: AuditRecorder) => {
  const {status} = req.validatedBody as z.infer<typeof suspendUserSchema>;
  const targetUid = req.params.uid;
  if (!targetUid) {
    res.status(400).json({error: 'User id is required'});
    return;
  }

  const actor = req.profile!;
  const isActiveAgency =
    !actor.isSuperAdmin &&
    !actor.isAdmin &&
    actor.role === 'admin' &&
    actor.subscriptionStatus === 'active' &&
    Boolean(actor.subscriptionExpiresAt && new Date(actor.subscriptionExpiresAt).getTime() > Date.now());
  if (!actor.isSuperAdmin && !actor.isAdmin && !isActiveAgency) {
    res.status(403).json({error: 'Forbidden'});
    return;
  }

  const target = await db.query.users.findFirst({
    where: eq(schema.users.uid, targetUid),
    columns: {uid: true, platformId: true, isAdmin: true, isSuperAdmin: true, managedByAdminId: true, invitedByUserId: true},
  });

  if (!target) {
    res.status(404).json({error: 'User not found'});
    return;
  }
  if (target.isSuperAdmin) {
    res.status(403).json({error: 'Super admin accounts cannot be paused or suspended.'});
    return;
  }
  if (target.isAdmin && !actor.isSuperAdmin) {
    res.status(403).json({error: 'Cannot modify another admin account'});
    return;
  }
  if (isActiveAgency) {
    if (target.managedByAdminId !== actor.uid && target.invitedByUserId !== actor.uid) {
      res.status(403).json({error: 'You can only suspend users managed by your agency.'});
      return;
    }
  } else if (!actor.isSuperAdmin && (await isDedicatedWhiteLabelAdmin(actor)) && target.platformId !== actor.platformId) {
    res.status(403).json({error: 'User is outside your platform'});
    return;
  }

  // Enforced at app.ts's requireAuth (checks profile.status on every request) — there is
  // no separate auth-provider-level ban to set, unlike the old Supabase Auth admin API.
  await db.update(schema.users).set({status}).where(eq(schema.users.uid, targetUid));
  await audit?.(actor, 'USER_STATUS_CHANGE', 'user', targetUid, {status});

  res.json({uid: targetUid, status});
};

type DbTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Deletes an account for good: ends its leases, frees the units it rented, closes its open
 * invoices and removes the auth user (which cascades to the profile and everything it owns).
 * Shared by admin deletion and the 30-day self-service deletion purge.
 */
const deleteUserRecords = async (tx: DbTransaction, targetUid: string, email: string) => {
  await tx
    .update(schema.leases)
    .set({status: 'ended', endDate: new Date().toISOString().slice(0, 10), endedAt: new Date()})
    .where(
      and(
        eq(schema.leases.status, 'active'),
        or(eq(schema.leases.tenantUserId, targetUid), sql`lower(${schema.leases.tenantEmail}) = ${email}`),
      ),
    );
  await tx.delete(schema.authUser).where(eq(schema.authUser.id, targetUid));
  // Exact (case-insensitive) matches: ilike treated '_' in emails as a wildcard and
  // could wipe other people's tenancies and invoices.
  await tx.delete(schema.invitations).where(sql`lower(${schema.invitations.email}) = ${email}`);
  await tx
    .update(schema.properties)
    .set({tenantId: null, status: 'available'})
    .where(or(sql`lower(${schema.properties.tenantId}) = ${email}`, eq(schema.properties.tenantId, targetUid)));
  await cancelOrCloseOpenInvoicesOnMoveOut(
    tx,
    or(sql`lower(${schema.rentPayments.tenantId}) = ${email}`, eq(schema.rentPayments.tenantId, targetUid)),
    'user_deleted',
  );
};

/** Permanently deletes an account whose 30-day deletion window has passed. */
export const purgeUserAccount = async (uid: string, email: string) => {
  await withSystemAccess(() => db.transaction((tx) => deleteUserRecords(tx, uid, email.trim().toLowerCase())));
  invalidatePublicListings();
};

export const handleDeleteUser = async (req: AuthenticatedRequest, res: Response, audit?: AuditRecorder) => {
  const targetUid = req.params.uid;
  const actor = req.profile!;

  try {
    if (targetUid === actor.uid) {
      res.status(400).json({error: 'You cannot delete your own account'});
      return;
    }

    // 1. Fetch user details first to check permissions and delete invitations/assignments
    const targetUser = await db.query.users.findFirst({
      where: eq(schema.users.uid, targetUid),
      columns: {email: true, platformId: true, role: true, isAdmin: true, isSuperAdmin: true, managedByAdminId: true, createdAt: true},
    });

    if (!targetUser) {
      res.status(404).json({error: 'User not found'});
      return;
    }

    if (targetUser.isSuperAdmin) {
      res.status(403).json({error: 'Super admin accounts cannot be deleted.'});
      return;
    }

    if (!actor.isSuperAdmin) {
      let isCreator = false;
      if (!actor.isAdmin && !targetUser.isAdmin && ['tenant', 'landlord', 'caretaker'].includes(targetUser.role)) {
        // "Creator" means the account was created from this actor's invitation (the
        // invitation predates the account) or is a landlord they manage — merely
        // linking an existing user later must not grant the power to delete them.
        const inv = await db.query.invitations.findFirst({
          where: eq(schema.invitations.email, targetUser.email),
          columns: {landlordId: true, createdAt: true},
        });
        // Provisioning writes the user row a moment before the invitation, so allow a
        // short window; an invitation added long after the account existed doesn't count.
        const PROVISION_WINDOW_MS = 5 * 60 * 1000;
        isCreator =
          targetUser.managedByAdminId === actor.uid ||
          Boolean(
            inv &&
              inv.landlordId === actor.uid &&
              inv.createdAt.getTime() <= targetUser.createdAt.getTime() + PROVISION_WINDOW_MS,
          );
      }

      const isWhiteLabelAdmin = await isDedicatedWhiteLabelAdmin(actor);
      const isPlatformAdminOfTarget =
        Boolean(actor.isAdmin) &&
        !targetUser.isAdmin &&
        (!isWhiteLabelAdmin || targetUser.platformId === actor.platformId);
      if (!isCreator && !isPlatformAdminOfTarget) {
        res.status(403).json({error: 'You do not have permission to delete this user.'});
        return;
      }
    }

    // 2+3 in ONE transaction: if a non-admin landlord/agency tries to delete a tenant who also
    // rents from OTHER landlords, unlink only this landlord/agency's tenancies instead of wiping
    // the shared authUser across unrelated landlords (HIGH-10). Always preserve partially paid invoices (CRIT-08).
    const email = targetUser.email.trim().toLowerCase();
    let unlinkedOnly = false;
    await withSystemAccess(() => db.transaction(async (tx) => {
      if (!actor.isSuperAdmin && !actor.isAdmin && targetUser.role === 'tenant') {
        const managedLandlords = (
          await tx
            .select({uid: schema.users.uid})
            .from(schema.users)
            .where(eq(schema.users.managedByAdminId, actor.uid))
        ).map((r) => r.uid);
        const actorScopeIds = [actor.uid, ...managedLandlords];
        const foreignTenancy = await tx.query.properties.findFirst({
          where: and(
            or(sql`lower(${schema.properties.tenantId}) = ${email}`, eq(schema.properties.tenantId, targetUid)),
            notInArray(schema.properties.landlordId, actorScopeIds),
          ),
          columns: {id: true},
        });
        const foreignLease = foreignTenancy
          ? null
          : await tx.query.leases.findFirst({
              where: and(
                eq(schema.leases.status, 'active'),
                or(eq(schema.leases.tenantUserId, targetUid), sql`lower(${schema.leases.tenantEmail}) = ${email}`),
                notInArray(schema.leases.landlordId, actorScopeIds),
              ),
              columns: {id: true},
            });

        if (foreignTenancy || foreignLease) {
          unlinkedOnly = true;
          await tx
            .update(schema.leases)
            .set({status: 'ended', endDate: new Date().toISOString().slice(0, 10), endedAt: new Date()})
            .where(
              and(
                eq(schema.leases.status, 'active'),
                inArray(schema.leases.landlordId, actorScopeIds),
                or(eq(schema.leases.tenantUserId, targetUid), sql`lower(${schema.leases.tenantEmail}) = ${email}`),
              ),
            );
          await tx
            .delete(schema.invitations)
            .where(and(sql`lower(${schema.invitations.email}) = ${email}`, inArray(schema.invitations.landlordId, actorScopeIds)));
          await tx
            .update(schema.properties)
            .set({tenantId: null, status: 'available'})
            .where(
              and(
                inArray(schema.properties.landlordId, actorScopeIds),
                or(sql`lower(${schema.properties.tenantId}) = ${email}`, eq(schema.properties.tenantId, targetUid)),
              ),
            );
          await cancelOrCloseOpenInvoicesOnMoveOut(
            tx,
            and(
              inArray(schema.rentPayments.landlordId, actorScopeIds),
              or(sql`lower(${schema.rentPayments.tenantId}) = ${email}`, eq(schema.rentPayments.tenantId, targetUid)),
            ),
            'tenant_unlinked_shared_account',
          );
          return;
        }
      }

      await deleteUserRecords(tx, targetUid, email);
    }));
    invalidatePublicListings();
    await audit?.(actor, unlinkedOnly ? 'USER_UNLINKED_SHARED' : 'USER_DELETE', 'user', targetUid);

    res.json({deleted: true, unlinkedOnly});
  } catch (err: any) {
    console.error('Error in handleDeleteUser:', err);
    res.status(500).json({error: 'Failed to delete user'});
  }
};
