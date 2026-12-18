import {and, desc, eq, inArray, isNull, like, or, sql} from 'drizzle-orm';
import {withSystemAccess} from '../../db/requestContext.ts';
import {type Router} from 'express';
import {z} from 'zod';
import {db, schema} from '../../db/client.ts';
import {invalidatePublicListings} from '../http/cache.ts';
import {canAdministerBuilding, canWriteUser, isAgencyManagerOfLandlord, isSuperAdmin} from '../../db/authz.ts';
import {updatePlatformBrandingSchema} from '../adminHandlers.ts';
import {normalizeMediaArray, normalizeStoredFileUrl} from '../http/fileUrls.ts';
import {toActor, type UserProfileRecord} from '../types.ts';
import {
  agencyBrandingAccess,
  agencyOwnerIds,
  buildAgencyPortfolio,
  buildCollectionTrend,
  buildPortfolioPlaces,
  buildUnitTypeMix,
  statementMonth,
  trailingMonths,
} from '../agencyPortfolio.ts';
import {loadOwnerStatements} from '../services/agency.ts';
import {nonDepositBilled, nonDepositCollected, roundMoney} from '../../../shared/billing.ts';
import {
  asyncHandler,
  getValidatedBody,
  inviteResendLimiter,
  inviteSendLimiter,
  isAgencyAdmin,
  recordAudit,
  reminderLimiter,
  requireAdmin,
  requireAuth,
  requireSuperAdmin,
  validateBody,
} from '../http/middleware.ts';
import {emailSchema, parseAccountIdsParam, uuidSchema} from '../http/schemas.ts';
import {createAndSendInvite} from '../inviteService.ts';
import {INVITE_IDENTIFIER_PREFIX, parseInvitePayload, type InvitePayload} from '../invitePolicy.ts';
import {billingToday, daysUntilDueDate} from '../../../shared/rentInvoices.ts';
import {
  encodeSubscriptionPlan,
  getBillingMonths,
  isFreePlan,
  parseSubscriptionPlan,
  PLAN_SLUG_RE,
} from '../../../shared/landlordSubscription.ts';
import {COMPLIMENTARY_EXPIRY} from '../provisionPolicy.ts';
import {freeTrialEndsAt, MAX_FREE_TRIAL_MONTHS} from '../../../shared/freeTrial.ts';
import {buildListingVerifiedEmail, MIN_LISTING_PHOTOS} from '../listingPolicy.ts';

const listingVerificationSchema = z.object({verified: z.boolean()}).strict();

const adminPlanUpdateSchema = z
  .object({
    tier: z.string().trim().toLowerCase().regex(PLAN_SLUG_RE),
    billing: z.enum(['monthly', 'quarterly', 'yearly']).default('monthly'),
    complimentary: z.boolean().default(false),
    /** With `complimentary`: free for this many months from today, then the account pauses. */
    trialMonths: z.number().int().min(1).max(MAX_FREE_TRIAL_MONTHS).optional(),
    /** Paid (non-complimentary) plans only; defaults to one billing period from today. */
    expiresAt: z.string().datetime().optional(),
    /** null = plan default, 0 = unlimited. */
    customUnitLimit: z.number().int().min(0).max(100_000).nullable().optional(),
    customBuildingLimit: z.number().int().min(0).max(50_000).nullable().optional(),
    extraUnits: z.number().int().min(0).max(100_000).optional(),
  })
  .strict();
import {
  ACCOUNT_LIFECYCLE_META,
  deriveAccountLifecycleState,
  isStoppedAtSignupState,
  resolveUserAttribution,
  type AccountLifecycleState,
} from '../../../shared/accountLifecycle.ts';
import {appBaseUrl, buildAccountPortalUrl, publicSiteUrl} from '../http/config.ts';
import {listActiveCoManagedAccounts, userHasOwnPortfolio} from '../coManagerService.ts';
import {ensureAccountLifecycleColumns} from '../services/accountLifecycleSchema.ts';
import {
  formatSubscriptionPlanLabel,
  resendSubscriptionReceipt,
  sendSubscriptionRenewalReminder,
  subscriberAccountType,
} from '../landlordSubscriptionHandlers.ts';
import {
  createSubscriptionPlan,
  createSubscriptionPlanSchema,
  deleteSubscriptionPlan,
  getSubscriptionPlanById,
  listSubscriptionPlans,
  updateSubscriptionPlan,
  updateSubscriptionPlanSchema,
} from '../services/subscriptionPlans.ts';
import {insertNotification, sendEmail} from '../services/notify.ts';

const resendInviteSchema = z.object({email: emailSchema}).strict();

const updateRoleSchema = z.object({role: z.enum(['landlord', 'tenant', 'hunter', 'caretaker', 'admin', 'superadmin'])}).strict();

const createPlatformSchema = z
  .object({name: z.string().min(1).max(160), slug: z.string().min(1).max(80), ownerEmail: emailSchema})
  .strict();

type AdminScope =
  | {mode: 'superadmin'}
  | {mode: 'staff_admin'}
  | {mode: 'white_label_platform'; platformId: string}
  | {mode: 'agency_manager'};

/**
 * Distinguishes the three non-superadmin admin tiers cleanly:
 * - Super Admin (`isSuperAdmin`): full platform access, optional platformId filter.
 * - White-label Platform Admin (`isAdmin` attached to a dedicated platform with `ownerEmail`):
 *   full access to all users and assets in that platform.
 * - MyBoma Staff Admin (`isAdmin` without a dedicated white-label platform — e.g. created
 *   by the Super Admin on the root MyBoma deployment): sees all users and operational rows.
 * - Pro Plus Property Manager / Agency (`role === 'admin'`, `isAdmin === false`):
 *   strictly scoped to themselves, landlords/caretakers they manage, and people they invited.
 */
async function resolveAdminScope(actor: ReturnType<typeof toActor>): Promise<AdminScope> {
  if (isSuperAdmin(actor)) return {mode: 'superadmin'};
  if (actor.isAdmin) {
    // Security (HIGH-03): Any platform admin attached to a platformId stays strictly inside that
    // platform (never escalating to global staff_admin if platforms.ownerEmail is null).
    if (actor.platformId) {
      return {mode: 'white_label_platform', platformId: actor.platformId};
    }
    return {mode: 'staff_admin'};
  }
  return {mode: 'agency_manager'};
}

/** An agency: a Pro Plus property manager (`role === 'admin'`) without platform admin flags. */
const isAgencyManagerProfile = (profile: UserProfileRecord) =>
  profile.role === 'admin' && !profile.isAdmin && !profile.isSuperAdmin;

type BrandFields = {
  brandLogoUrl?: string | null;
  brandPrimaryColor?: string | null;
  brandSecondaryColor?: string | null;
  brandFont?: string | null;
};

/**
 * Creates or updates the dedicated brand platform of a client account (landlord or agency).
 * A new platform takes the client, the people it manages and its own units and buildings
 * with it, and makes the client its owner. Run inside withSystemAccess: the caller's RLS
 * scope has no platform yet. Shared by the super admin whitelabel tool and agency branding.
 */
async function saveClientBrandPlatform(
  target: {uid: string; email: string; platformId: string | null},
  brandName: string,
  fields: BrandFields,
) {
  return db.transaction(async (tx) => {
    let existingPlatformId = target.platformId;
    if (existingPlatformId) {
      const existingPlatform = await tx.query.platforms.findFirst({
        where: eq(schema.platforms.id, existingPlatformId),
      });
      if (!existingPlatform) existingPlatformId = null;
    }

    if (existingPlatformId) {
      const setPatch: Record<string, unknown> = {name: brandName};
      if (fields.brandLogoUrl !== undefined) setPatch.brandLogoUrl = fields.brandLogoUrl;
      if (fields.brandPrimaryColor !== undefined) setPatch.brandPrimaryColor = fields.brandPrimaryColor;
      if (fields.brandSecondaryColor !== undefined) setPatch.brandSecondaryColor = fields.brandSecondaryColor;
      if (fields.brandFont !== undefined) setPatch.brandFont = fields.brandFont;
      const [updated] = await tx
        .update(schema.platforms)
        .set(setPatch)
        .where(eq(schema.platforms.id, existingPlatformId))
        .returning();
      return updated;
    }

    const slugBase = brandName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'client';
    const values = {
      name: brandName,
      ownerEmail: target.email.toLowerCase(),
      brandLogoUrl: fields.brandLogoUrl ?? null,
      brandPrimaryColor: fields.brandPrimaryColor ?? null,
      brandSecondaryColor: fields.brandSecondaryColor ?? null,
      brandFont: fields.brandFont ?? null,
      status: 'active' as const,
    };
    let [created] = await tx
      .insert(schema.platforms)
      .values({...values, slug: `${slugBase}-${target.uid.slice(0, 8)}`})
      .onConflictDoNothing({target: schema.platforms.slug})
      .returning();
    // A detached earlier platform can hold the plain slug; add a short random suffix.
    if (!created) {
      [created] = await tx
        .insert(schema.platforms)
        .values({...values, slug: `${slugBase}-${target.uid.slice(0, 8)}-${Math.random().toString(36).slice(2, 6)}`})
        .returning();
    }

    // Attach the client and any landlords/caretakers directly managed by them to their dedicated brand platform.
    await tx
      .update(schema.users)
      .set({platformId: created.id})
      .where(or(eq(schema.users.uid, target.uid), eq(schema.users.managedByAdminId, target.uid)));
    await tx
      .update(schema.properties)
      .set({platformId: created.id})
      .where(eq(schema.properties.landlordId, target.uid));
    await tx
      .update(schema.buildings)
      .set({platformId: created.id})
      .where(eq(schema.buildings.landlordId, target.uid));
    await tx
      .insert(schema.platformMemberships)
      .values({platformId: created.id, userId: target.uid, role: 'owner'})
      .onConflictDoNothing();

    return created;
  });
}

/** The platform an agency's account sits on, and what it may do with that platform's brand. */
async function loadAgencyBrandPlatform(profile: UserProfileRecord) {
  if (!profile.platformId) return {platform: null, access: 'create' as const};
  const [platform, membership] = await withSystemAccess(() =>
    Promise.all([
      db.query.platforms.findFirst({where: eq(schema.platforms.id, profile.platformId!)}),
      db.query.platformMemberships.findFirst({
        where: and(
          eq(schema.platformMemberships.platformId, profile.platformId!),
          eq(schema.platformMemberships.userId, profile.uid),
          eq(schema.platformMemberships.role, 'owner'),
        ),
        columns: {id: true},
      }),
    ]),
  );
  return {
    platform: platform ?? null,
    access: agencyBrandingAccess({agencyEmail: profile.email, platform: platform ?? null, isOwnerMember: Boolean(membership)}),
  };
}

/**
 * Fetches all lowercased emails invited by any of the given landlord/manager owner IDs.
 * Kept as an explicit `db.select` query (never embedded inside `db.query.*.findMany`)
 * because Drizzle's relational query builder rewrites column table aliases in `where`.
 */
async function getInvitedEmailsForOwners(ownerIds: string[]): Promise<string[]> {
  if (ownerIds.length === 0) return [];
  const rows = await db
    .select({email: schema.users.email})
    .from(schema.users)
    .where(inArray(schema.users.invitedByUserId, ownerIds));
  return [...new Set(rows.map((r) => r.email.trim().toLowerCase()).filter(Boolean))];
}

/**
 * The shared demo landlord and its sample tenants are a public showcase, not customers:
 * keep them out of admin lists and platform totals (the demo itself still shows its data).
 */
const notDemoOwner = (col: any) => sql`${col} NOT IN (SELECT uid FROM public.users WHERE "isDemo")`;
const notDemoUser = sql`NOT ${schema.users.isDemo} AND coalesce(${schema.users.registrationSource}, '') <> 'demo'`;

export function registerAdminRoutes(bffRouter: Router) {
  /**
   * Consolidates the admin dashboard's users + properties + invitations + rentPayments
   * + buildings (+ platforms, for super admins) fetches into one polled endpoint.
   */
  bffRouter.get(
    '/admin/dashboard',
    requireAuth,
    requireAdmin,
    asyncHandler(async (req, res) => {
      const actor = toActor(req.profile!);
      const scope = await resolveAdminScope(actor);
      const listLimit = 200;
      const platformIdParam = typeof req.query.platformId === 'string' ? req.query.platformId : undefined;

      const runScopedRead = <T>(fn: () => Promise<T>) =>
        scope.mode === 'staff_admin' ? withSystemAccess(fn) : fn();

      const data = await runScopedRead(async () => {
        const filterId =
          scope.mode === 'superadmin'
            ? platformIdParam && platformIdParam !== 'all'
              ? platformIdParam
              : null
            : scope.mode === 'white_label_platform'
              ? scope.platformId
              : scope.mode === 'staff_admin'
                ? null
                : actor.platformId || 'none';

        const platformWhere = (col: any) =>
          filterId === null ? undefined : filterId === 'none' ? isNull(col) : eq(col, filterId);

        let managedOwnerIds: string[] = [];
        let agencyInvitedEmails: string[] = [];
        if (scope.mode === 'agency_manager') {
          const managedLandlordRows = await db
            .select({uid: schema.users.uid})
            .from(schema.users)
            .where(eq(schema.users.managedByAdminId, actor.id));
          managedOwnerIds = [actor.id, ...managedLandlordRows.map((row) => row.uid)];
          agencyInvitedEmails = await getInvitedEmailsForOwners(managedOwnerIds);
        }

        // For agency_manager, managedOwnerIds (actor + their managed landlords) IS the strict
        // ownership boundary — never exclude their own pre-upgrade properties/buildings/payments
        // or invited users if platformId differs or was assigned later.
        const withLandlordScope = (col: any, base: any) =>
          scope.mode === 'agency_manager' ? inArray(col, managedOwnerIds) : and(base, notDemoOwner(col));

        const agencyUsersFilter =
          scope.mode === 'agency_manager'
            ? or(
                eq(schema.users.uid, actor.id),
                eq(schema.users.managedByAdminId, actor.id),
                ...(agencyInvitedEmails.length > 0
                  ? [inArray(sql`lower(${schema.users.email})`, agencyInvitedEmails)]
                  : []),
              )
            : undefined;

        const usersWhere = agencyUsersFilter ?? and(platformWhere(schema.users.platformId), notDemoUser);

        const [users, properties, invitationRows, paymentRows, buildings, platforms] = await Promise.all([
          db
            .select()
            .from(schema.users)
            .where(usersWhere)
            .orderBy(desc(schema.users.createdAt))
            .limit(scope.mode === 'superadmin' || scope.mode === 'staff_admin' ? 1000 : 2000),
          db
            .select()
            .from(schema.properties)
            .where(withLandlordScope(schema.properties.landlordId, platformWhere(schema.properties.platformId)))
            .orderBy(desc(schema.properties.createdAt))
            .limit(listLimit),
          db
            .select()
            .from(schema.invitations)
            .where(withLandlordScope(schema.invitations.landlordId, platformWhere(schema.invitations.platformId)))
            .orderBy(desc(schema.invitations.createdAt))
            .limit(listLimit),
          db
            .select()
            .from(schema.rentPayments)
            .where(withLandlordScope(schema.rentPayments.landlordId, platformWhere(schema.rentPayments.platformId)))
            .orderBy(desc(schema.rentPayments.dueDate))
            .limit(listLimit),
          db
            .select()
            .from(schema.buildings)
            .where(withLandlordScope(schema.buildings.landlordId, platformWhere(schema.buildings.platformId)))
            .orderBy(desc(schema.buildings.createdAt))
            .limit(listLimit),
          scope.mode === 'superadmin' ? db.select().from(schema.platforms) : Promise.resolve([]),
        ]);

        const registeredEmails = new Set(users.map((u) => u.email.toLowerCase()));
        const invitations = invitationRows.filter((inv) => !registeredEmails.has(inv.email.toLowerCase()));
        const payments = paymentRows.map((p) => ({...p, amount: Number(p.amount)}));

        return {users, properties, invitations, payments, buildings, platforms};
      });

      res.json({
        users: data.users.map((u) => ({
          ...u,
          avatarUrl: u.avatarUrl ? normalizeStoredFileUrl(req, u.avatarUrl) : u.avatarUrl,
        })),
        properties: data.properties.map((p) => ({
          ...p,
          price: Number(p.price),
          images: normalizeMediaArray(req, p.images),
        })),
        invitations: data.invitations,
        payments: data.payments.map((p) => ({
          ...p,
          receiptUrl: p.receiptUrl ? normalizeStoredFileUrl(req, p.receiptUrl) : p.receiptUrl,
        })),
        buildings: data.buildings,
        platforms: data.platforms.map((pl) => ({
          ...pl,
          brandLogoUrl:
            typeof pl.brandLogoUrl === 'string' && pl.brandLogoUrl
              ? normalizeStoredFileUrl(req, pl.brandLogoUrl)
              : pl.brandLogoUrl,
        })),
      });
    }),
  );

  /**
   * Re-sends an invitation email with a fresh 7-day link (the old link stops working).
   * Keeps the settings stored with the latest link when there is one.
   */
  bffRouter.post(
    '/admin/invitations/resend',
    requireAuth,
    requireAdmin,
    inviteResendLimiter,
    inviteSendLimiter,
    validateBody(resendInviteSchema),
    asyncHandler(async (req, res) => {
      const actor = toActor(req.profile!);
      const scope = await resolveAdminScope(actor);
      const {email} = getValidatedBody<z.infer<typeof resendInviteSchema>>(req);
      const target = email.trim().toLowerCase();
      const invitation = await (scope.mode === 'staff_admin'
        ? withSystemAccess(() => db.query.invitations.findFirst({where: sql`lower(${schema.invitations.email}) = ${target}`}))
        : db.query.invitations.findFirst({where: sql`lower(${schema.invitations.email}) = ${target}`}));
      if (!invitation) {
        res.status(404).json({error: 'No pending invitation for that email.'});
        return;
      }
      const allowed =
        scope.mode === 'superadmin' ||
        scope.mode === 'staff_admin' ||
        invitation.landlordId === actor.id ||
        (scope.mode === 'white_label_platform' && invitation.platformId === scope.platformId);
      if (!allowed) {
        res.status(403).json({error: 'You can only resend invitations you manage.'});
        return;
      }
      const existingAccount = await db.query.users.findFirst({where: sql`lower(${schema.users.email}) = ${target}`, columns: {uid: true}});
      if (existingAccount) {
        res.status(409).json({error: 'This person has already set up their account.'});
        return;
      }

      const tokens = await withSystemAccess(() =>
        db
          .select({value: schema.authVerification.value})
          .from(schema.authVerification)
          .where(like(schema.authVerification.identifier, `${INVITE_IDENTIFIER_PREFIX}%`)),
      );
      const previous = tokens.map((row) => parseInvitePayload(row.value)).find((payload) => payload?.email === target);

      try {
        const {expiresAt} = await createAndSendInvite({
          email: target,
          role: previous?.role ?? (invitation.role as InvitePayload['role']),
          platformId: previous?.platformId ?? invitation.platformId ?? null,
          landlordId: previous?.landlordId ?? invitation.landlordId ?? null,
          invitedBy: actor.id,
          invitedByName: req.profile!.displayName || 'MyBoma',
          displayName: previous?.displayName ?? invitation.displayName ?? null,
          phone: previous?.phone ?? invitation.phone ?? null,
          profile: previous?.profile ?? {},
        });
        await recordAudit(req.profile!, 'INVITE_RESENT', 'invitation', target);
        res.json({ok: true, expiresAt});
      } catch (err) {
        console.error('[Invite] Resend failed:', err);
        res.status(502).json({error: 'The email could not be sent. Try again shortly.'});
      }
    }),
  );

  /**
   * Compact directory of all accounts for the Super Admin multi-account filter bar,
   * available across every workspace tab (Overview, Pending invites, Maintenance, etc.).
   */
  bffRouter.get(
    '/admin/accounts',
    requireAuth,
    requireSuperAdmin,
    asyncHandler(async (req, res) => {
      const accounts = await db.query.users.findMany({
        where: notDemoUser,
        orderBy: desc(schema.users.createdAt),
        limit: 500,
        columns: {
          uid: true,
          displayName: true,
          email: true,
          role: true,
          platformId: true,
          avatarUrl: true,
          isAdmin: true,
          isSuperAdmin: true,
          status: true,
        },
      });
      res.json(
        accounts.map((a) => ({
          ...a,
          avatarUrl: a.avatarUrl ? normalizeStoredFileUrl(req, a.avatarUrl) : a.avatarUrl,
        })),
      );
    }),
  );

  /**
   * Pending (unaccepted) invitations. For super admins, strictly requires selecting one
   * or more account IDs (`?accountIds=uuid1,uuid2`) — returns an empty list until chosen.
   */
  bffRouter.get(
    '/admin/pending-invites',
    requireAuth,
    requireAdmin,
    asyncHandler(async (req, res) => {
      const actor = toActor(req.profile!);
      const scope = await resolveAdminScope(actor);
      const superAdmin = scope.mode === 'superadmin';
      const platformIdParam = typeof req.query.platformId === 'string' ? req.query.platformId : undefined;
      const filterId = superAdmin
        ? platformIdParam && platformIdParam !== 'all'
          ? platformIdParam
          : null
        : scope.mode === 'white_label_platform'
          ? scope.platformId
          : scope.mode === 'staff_admin'
            ? null
            : actor.platformId || 'none';
      const platformWhere = (col: any) => (filterId === null ? undefined : filterId === 'none' ? isNull(col) : eq(col, filterId));

      const runScopedRead = <T>(fn: () => Promise<T>) =>
        scope.mode === 'staff_admin' ? withSystemAccess(fn) : fn();

      const rows = await runScopedRead(async () => {
        let ownerFilter;
        if (superAdmin && req.query.accountIds !== undefined) {
          const accountIds = parseAccountIdsParam(req.query.accountIds);
          if (accountIds.length === 0) return [];
          ownerFilter = inArray(schema.invitations.landlordId, accountIds);
        } else if (scope.mode === 'agency_manager') {
          const managedRows = await db
            .select({uid: schema.users.uid})
            .from(schema.users)
            .where(eq(schema.users.managedByAdminId, actor.id));
          const ownerIds = [actor.id, ...managedRows.map((r) => r.uid)];
          ownerFilter = inArray(schema.invitations.landlordId, ownerIds);
        }

        return db
          .select()
          .from(schema.invitations)
          .where(
            and(
              ownerFilter,
              platformWhere(schema.invitations.platformId),
              sql`lower(${schema.invitations.email}) NOT IN (SELECT lower(u.email) FROM users u)`,
            ),
          )
          .orderBy(desc(schema.invitations.createdAt))
          .limit(500);
      });

      res.json(rows);
    }),
  );

  /**
   * Real numbers for the admin overview: counts, money this month vs last month, 6-month
   * trends and recent activity. For super admins, strictly requires selecting one or more
   * accounts (`?accountIds=...`) before returning data; staff admins see platform-wide stats;
   * Pro Plus agency managers stay scoped to their managed landlords and invitees.
   */
  bffRouter.get(
    '/admin/overview',
    requireAuth,
    requireAdmin,
    asyncHandler(async (req, res) => {
      const actor = toActor(req.profile!);
      const scope = await resolveAdminScope(actor);
      const superAdmin = scope.mode === 'superadmin';
      const platformIdParam = typeof req.query.platformId === 'string' ? req.query.platformId : undefined;
      const filterId = superAdmin
        ? platformIdParam && platformIdParam !== 'all'
          ? platformIdParam
          : null
        : scope.mode === 'white_label_platform'
          ? scope.platformId
          : scope.mode === 'staff_admin'
            ? null
            : actor.platformId || 'none';
      const platformWhere = (col: any) => (filterId === null ? undefined : filterId === 'none' ? isNull(col) : eq(col, filterId));

      // Last 6 calendar months, oldest first, with zero-filled gaps.
      const months: string[] = [];
      const now = new Date();
      for (let i = 5; i >= 0; i -= 1) {
        const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
        months.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
      }

      const emptyOverview = () => ({
        users: {},
        pendingInvites: 0,
        properties: [],
        rent: {collectedThisMonth: 0, collectedLastMonth: 0, overdueCount: 0, overdueAmount: 0, dueSoonAmount: 0},
        maintenance: {},
        trend: months.map((month) => ({month, collected: 0, signups: 0})),
        activity: [],
      });

      const runScopedRead = <T>(fn: () => Promise<T>) =>
        scope.mode === 'staff_admin' ? withSystemAccess(fn) : fn();

      const payload = await runScopedRead(async () => {
        let selectedAccountIds: string[] = [];
        let selectedAccountEmails: string[] = [];
        let managedPropertyIds: string[] = [];

        const hasExplicitAccountFilter = superAdmin && req.query.accountIds !== undefined;
        if (hasExplicitAccountFilter) {
          selectedAccountIds = parseAccountIdsParam(req.query.accountIds);
          if (selectedAccountIds.length === 0) return emptyOverview();

          const [selectedUsers, managedRows] = await Promise.all([
            db
              .select({uid: schema.users.uid, email: schema.users.email})
              .from(schema.users)
              .where(inArray(schema.users.uid, selectedAccountIds)),
            db
              .select({propertyId: schema.propertyManagers.propertyId})
              .from(schema.propertyManagers)
              .where(inArray(schema.propertyManagers.userId, selectedAccountIds)),
          ]);
          selectedAccountIds = selectedUsers.map((u) => u.uid);
          selectedAccountEmails = selectedUsers.map((u) => u.email.toLowerCase());
          managedPropertyIds = [...new Set(managedRows.map((m) => m.propertyId))];

          if (selectedAccountIds.length === 0) return emptyOverview();
        }

        const isOwnerScoped = hasExplicitAccountFilter || scope.mode === 'agency_manager';
        let targetIds: string[] = [];
        let invitedEmails: string[] = [];

        if (hasExplicitAccountFilter) {
          targetIds = selectedAccountIds;
          invitedEmails = await getInvitedEmailsForOwners(targetIds);
        } else if (scope.mode === 'agency_manager') {
          const managedRows = await db
            .select({uid: schema.users.uid})
            .from(schema.users)
            .where(eq(schema.users.managedByAdminId, actor.id));
          targetIds = [actor.id, ...managedRows.map((r) => r.uid)];
          invitedEmails = await getInvitedEmailsForOwners(targetIds);
        }

        const scoped = (landlordCol: any, platformCol: any, propertyIdCol?: any) => {
          if (!isOwnerScoped) return and(platformWhere(platformCol), notDemoOwner(landlordCol));
          const ownerCond =
            propertyIdCol && managedPropertyIds.length > 0
              ? or(inArray(landlordCol, targetIds), inArray(propertyIdCol, managedPropertyIds))
              : inArray(landlordCol, targetIds);
          return and(platformWhere(platformCol), ownerCond);
        };

        const userWhere = isOwnerScoped
          ? and(
              platformWhere(schema.users.platformId),
              or(
                inArray(schema.users.uid, targetIds),
                inArray(schema.users.managedByAdminId, targetIds),
                ...(invitedEmails.length > 0 ? [inArray(sql`lower(${schema.users.email})`, invitedEmails)] : []),
              ),
            )
          : and(platformWhere(schema.users.platformId), notDemoUser);
        const count = sql<number>`count(*)::int`;

        const activityWhere = superAdmin
          ? hasExplicitAccountFilter
            ? and(
                platformWhere(schema.auditLogs.platformId),
                selectedAccountEmails.length > 0
                  ? or(
                      inArray(schema.auditLogs.userId, targetIds),
                      inArray(sql`lower(${schema.auditLogs.userEmail})`, selectedAccountEmails),
                    )
                  : inArray(schema.auditLogs.userId, targetIds),
              )
            : platformWhere(schema.auditLogs.platformId)
          : scope.mode === 'white_label_platform'
            ? and(
                eq(schema.auditLogs.platformId, scope.platformId),
                sql`(${schema.auditLogs.userId} IS NULL OR ${schema.auditLogs.userId} NOT IN (SELECT uid FROM users WHERE "isSuperAdmin" = true))`,
              )
            : scope.mode === 'staff_admin'
              ? sql`(${schema.auditLogs.userId} IS NULL OR ${schema.auditLogs.userId} NOT IN (SELECT uid FROM users WHERE "isSuperAdmin" = true))`
              : undefined;

        // Unified Africa/Nairobi month boundaries & deposit-excluded rent expressions (CRIT-09 + HIGH-09)
        const nairobiToday = sql`(now() AT TIME ZONE 'Africa/Nairobi')::date`;
        const nairobiThisMonthStart = sql`date_trunc('month', now() AT TIME ZONE 'Africa/Nairobi')`;
        const nairobiLastMonthStart = sql`date_trunc('month', now() AT TIME ZONE 'Africa/Nairobi') - interval '1 month'`;
        const nairobiSixMonthStart = sql`date_trunc('month', now() AT TIME ZONE 'Africa/Nairobi') - interval '5 months'`;
        const paidAtNairobi = sql`(${schema.rentPayments.paidAt} AT TIME ZONE 'Africa/Nairobi')`;
        const netCollectedExpr = sql`CASE WHEN coalesce(${schema.rentPayments.invoiceType}, 'rent') = 'deposit' THEN 0 ELSE greatest(0, coalesce(${schema.rentPayments.amountPaid}, 0) - least(coalesce(${schema.rentPayments.depositPortion}, 0), coalesce(${schema.rentPayments.amountPaid}, 0))) END`;
        const unpaidBalanceExpr = sql`greatest(0, ${schema.rentPayments.amount} - coalesce(${schema.rentPayments.amountPaid}, 0))`;

        const [usersByRole, invitesPending, propertyRows, moneyRows, collectionsByMonth, signupsByMonth, maintenanceRows, activity] =
          await Promise.all([
            db.select({role: schema.users.role, n: count}).from(schema.users).where(userWhere).groupBy(schema.users.role),
            db
              .select({n: count})
              .from(schema.invitations)
              .where(
                and(
                  scoped(schema.invitations.landlordId, schema.invitations.platformId),
                  sql`lower(${schema.invitations.email}) NOT IN (SELECT lower(u.email) FROM users u)`,
                ),
              ),
            db
              .select({type: schema.properties.type, status: schema.properties.status, n: count})
              .from(schema.properties)
              .where(scoped(schema.properties.landlordId, schema.properties.platformId, schema.properties.id))
              .groupBy(schema.properties.type, schema.properties.status),
            db
              .select({
                collectedThisMonth: sql<string>`coalesce(sum(${netCollectedExpr}) filter (where coalesce(${schema.rentPayments.amountPaid}, 0) > 0 and coalesce(${paidAtNairobi}, ${schema.rentPayments.dueDate}::timestamp) >= ${nairobiThisMonthStart}), 0)`,
                collectedLastMonth: sql<string>`coalesce(sum(${netCollectedExpr}) filter (where coalesce(${schema.rentPayments.amountPaid}, 0) > 0 and coalesce(${paidAtNairobi}, ${schema.rentPayments.dueDate}::timestamp) >= ${nairobiLastMonthStart} and coalesce(${paidAtNairobi}, ${schema.rentPayments.dueDate}::timestamp) < ${nairobiThisMonthStart}), 0)`,
                overdueCount: sql<number>`(count(*) filter (where ${schema.rentPayments.status} <> 'paid' and (${schema.rentPayments.status} = 'overdue' or ${schema.rentPayments.dueDate} < ${nairobiToday})))::int`,
                overdueAmount: sql<string>`coalesce(sum(${unpaidBalanceExpr}) filter (where ${schema.rentPayments.status} <> 'paid' and (${schema.rentPayments.status} = 'overdue' or ${schema.rentPayments.dueDate} < ${nairobiToday})), 0)`,
                dueSoonAmount: sql<string>`coalesce(sum(${unpaidBalanceExpr}) filter (where ${schema.rentPayments.status} in ('pending', 'verifying') and ${schema.rentPayments.dueDate} >= ${nairobiToday}), 0)`,
              })
              .from(schema.rentPayments)
              .where(scoped(schema.rentPayments.landlordId, schema.rentPayments.platformId, schema.rentPayments.propertyId)),
            db
              .select({
                month: sql<string>`to_char(date_trunc('month', coalesce(${paidAtNairobi}, ${schema.rentPayments.dueDate}::timestamp)), 'YYYY-MM')`,
                amount: sql<string>`sum(${netCollectedExpr})`,
              })
              .from(schema.rentPayments)
              .where(
                and(
                  scoped(schema.rentPayments.landlordId, schema.rentPayments.platformId, schema.rentPayments.propertyId),
                  sql`coalesce(${schema.rentPayments.amountPaid}, 0) > 0`,
                  sql`coalesce(${paidAtNairobi}, ${schema.rentPayments.dueDate}::timestamp) >= ${nairobiSixMonthStart}`,
                ),
              )
              .groupBy(sql`1`),
            db
              .select({month: sql<string>`to_char(date_trunc('month', ${schema.users.createdAt} AT TIME ZONE 'Africa/Nairobi'), 'YYYY-MM')`, n: count})
              .from(schema.users)
              .where(and(userWhere, sql`(${schema.users.createdAt} AT TIME ZONE 'Africa/Nairobi') >= ${nairobiSixMonthStart}`))
              .groupBy(sql`1`),
            db
              .select({status: schema.maintenanceRequests.status, n: count})
              .from(schema.maintenanceRequests)
              .where(scoped(schema.maintenanceRequests.landlordId, schema.maintenanceRequests.platformId, schema.maintenanceRequests.propertyId))
              .groupBy(schema.maintenanceRequests.status),
            scope.mode === 'superadmin' || scope.mode === 'white_label_platform' || scope.mode === 'staff_admin'
              ? db
                  .select({
                    id: schema.auditLogs.id,
                    action: schema.auditLogs.action,
                    userEmail: schema.auditLogs.userEmail,
                    resource: schema.auditLogs.resource,
                    createdAt: schema.auditLogs.createdAt,
                  })
                  .from(schema.auditLogs)
                  .where(activityWhere)
                  .orderBy(desc(schema.auditLogs.createdAt))
                  .limit(8)
              : Promise.resolve([]),
          ]);

        const collected = new Map(collectionsByMonth.map((r) => [r.month, Number(r.amount)]));
        const signups = new Map(signupsByMonth.map((r) => [r.month, r.n]));
        const money = moneyRows[0];

        return {
          users: Object.fromEntries(usersByRole.map((r) => [r.role, r.n])),
          pendingInvites: invitesPending[0]?.n ?? 0,
          properties: propertyRows.map((r) => ({type: r.type, status: r.status, count: r.n})),
          rent: {
            collectedThisMonth: Number(money?.collectedThisMonth ?? 0),
            collectedLastMonth: Number(money?.collectedLastMonth ?? 0),
            overdueCount: money?.overdueCount ?? 0,
            overdueAmount: Number(money?.overdueAmount ?? 0),
            dueSoonAmount: Number(money?.dueSoonAmount ?? 0),
          },
          maintenance: Object.fromEntries(maintenanceRows.map((r) => [r.status, r.n])),
          trend: months.map((month) => ({month, collected: collected.get(month) ?? 0, signups: signups.get(month) ?? 0})),
          activity,
        };
      });

      res.json(payload);
    }),
  );

  /* Agency portfolio ---------------------------------------------------------------------
   * Agency-only views (role 'admin' without platform admin flags). Everything is scoped to
   * the agency's own uid plus `users.managedByAdminId = agency uid`; agencyOwnerIds and
   * buildAgencyPortfolio (../agencyPortfolio.ts) enforce that again on the rows. */

  /** Per-landlord cards (units, occupancy, month's collections, arrears, open repairs) and totals. */
  bffRouter.get(
    '/admin/agency/portfolio',
    requireAuth,
    requireAdmin,
    asyncHandler(async (req, res) => {
      const profile = req.profile!;
      if (!isAgencyManagerProfile(profile)) {
        res.status(403).json({error: 'Only agency accounts have a portfolio.'});
        return;
      }
      const agencyId = profile.uid;
      const today = billingToday();
      const {month, from, to} = statementMonth(req.query.month, today);

      const owners = await db
        .select({
          uid: schema.users.uid,
          managedByAdminId: schema.users.managedByAdminId,
          displayName: schema.users.displayName,
          email: schema.users.email,
          avatarUrl: schema.users.avatarUrl,
          phone: schema.users.phone,
          managementFeePercent: schema.users.managementFeePercent,
        })
        .from(schema.users)
        .where(or(eq(schema.users.uid, agencyId), eq(schema.users.managedByAdminId, agencyId)));
      const ownerIds = agencyOwnerIds(agencyId, owners);
      const count = sql<number>`count(*)::int`;
      const unpaidBalance = sql`greatest(0, ${schema.rentPayments.amount} - coalesce(${schema.rentPayments.amountPaid}, 0))`;

      const trendMonths = trailingMonths(month, 6);
      const overdue = sql`${schema.rentPayments.status} <> 'paid' and (${schema.rentPayments.status} = 'overdue' or ${schema.rentPayments.dueDate} < ${today})`;

      const [units, arrears, openRepairs, tenants, statements, platform, unitRows, buildingRows, propertyArrears, trendInvoices] = await Promise.all([
        db
          .select({
            landlordId: schema.properties.landlordId,
            units: count,
            occupied: sql<number>`(count(*) filter (where ${schema.properties.status} <> 'available'))::int`,
          })
          .from(schema.properties)
          .where(inArray(schema.properties.landlordId, ownerIds))
          .groupBy(schema.properties.landlordId),
        db
          .select({landlordId: schema.rentPayments.landlordId, amount: sql<string>`coalesce(sum(${unpaidBalance}), 0)`})
          .from(schema.rentPayments)
          .where(
            and(
              inArray(schema.rentPayments.landlordId, ownerIds),
              overdue,
            ),
          )
          .groupBy(schema.rentPayments.landlordId),
        db
          .select({landlordId: schema.maintenanceRequests.landlordId, n: count})
          .from(schema.maintenanceRequests)
          .where(and(inArray(schema.maintenanceRequests.landlordId, ownerIds), sql`${schema.maintenanceRequests.status} <> 'resolved'`))
          .groupBy(schema.maintenanceRequests.landlordId),
        db
          .select({landlordId: schema.leases.landlordId, n: count})
          .from(schema.leases)
          .where(and(inArray(schema.leases.landlordId, ownerIds), eq(schema.leases.status, 'active')))
          .groupBy(schema.leases.landlordId),
        loadOwnerStatements(ownerIds, from, to),
        profile.platformId
          ? db.query.platforms.findFirst({
              where: eq(schema.platforms.id, profile.platformId),
              columns: {name: true, brandLogoUrl: true, brandPrimaryColor: true},
            })
          : Promise.resolve(undefined),
        db
          .select({
            id: schema.properties.id,
            landlordId: schema.properties.landlordId,
            buildingId: schema.properties.buildingId,
            title: schema.properties.title,
            unitNumber: schema.properties.unitNumber,
            status: schema.properties.status,
            type: schema.properties.type,
            price: schema.properties.price,
            location: schema.properties.location,
          })
          .from(schema.properties)
          .where(inArray(schema.properties.landlordId, ownerIds)),
        db
          .select({id: schema.buildings.id, name: schema.buildings.name})
          .from(schema.buildings)
          .where(inArray(schema.buildings.landlordId, ownerIds)),
        db
          .select({propertyId: schema.rentPayments.propertyId, amount: sql<string>`coalesce(sum(${unpaidBalance}), 0)`})
          .from(schema.rentPayments)
          .where(and(inArray(schema.rentPayments.landlordId, ownerIds), overdue))
          .groupBy(schema.rentPayments.propertyId),
        db
          .select({
            dueDate: schema.rentPayments.dueDate,
            amount: schema.rentPayments.amount,
            amountPaid: schema.rentPayments.amountPaid,
            depositPortion: schema.rentPayments.depositPortion,
            invoiceType: schema.rentPayments.invoiceType,
          })
          .from(schema.rentPayments)
          .where(
            and(
              inArray(schema.rentPayments.landlordId, ownerIds),
              sql`${schema.rentPayments.dueDate} >= ${`${trendMonths[0]}-01`} and ${schema.rentPayments.dueDate} <= ${to}`,
            ),
          ),
      ]);

      const portfolio = buildAgencyPortfolio({agencyId, owners, units, arrears, openRepairs, tenants, statements});
      const places = buildPortfolioPlaces({agencyId, owners, properties: unitRows, buildings: buildingRows, arrears: propertyArrears});
      const unitTypes = buildUnitTypeMix(agencyId, owners, unitRows);
      const trend = buildCollectionTrend(
        trendMonths,
        trendInvoices.map((i) => ({...i, dueDate: String(i.dueDate)})),
        (i) => nonDepositBilled(i),
        (i) => nonDepositCollected(i),
      );
      res.json({
        month,
        from,
        to,
        agency: {
          uid: agencyId,
          name: profile.displayName && profile.displayName !== 'User' ? profile.displayName : profile.email,
          brand: platform
            ? {
                name: platform.name,
                brandLogoUrl: platform.brandLogoUrl ? normalizeStoredFileUrl(req, platform.brandLogoUrl) : null,
                brandPrimaryColor: platform.brandPrimaryColor,
              }
            : null,
        },
        totals: portfolio.totals,
        landlords: portfolio.landlords.map((l) => ({...l, avatarUrl: l.avatarUrl ? normalizeStoredFileUrl(req, l.avatarUrl) : null})),
        places,
        unitTypes,
        trend,
      });
    }),
  );

  /**
   * One landlord the agency manages (or the agency's own units): units, current tenants and
   * the owner statement for `?month=YYYY-MM` (rent collected, management fee, expenses, net).
   */
  bffRouter.get(
    '/admin/agency/landlords/:uid',
    requireAuth,
    requireAdmin,
    asyncHandler(async (req, res) => {
      const profile = req.profile!;
      if (!isAgencyManagerProfile(profile)) {
        res.status(403).json({error: 'Only agency accounts have a portfolio.'});
        return;
      }
      const uidCheck = uuidSchema.safeParse(req.params.uid);
      if (!uidCheck.success) {
        res.status(400).json({error: 'Invalid landlord id.'});
        return;
      }
      const agencyId = profile.uid;
      const landlordId = uidCheck.data;
      // Not found (rather than forbidden) for anyone the agency does not manage, so ids of
      // other agencies' landlords can't be probed.
      const [owner] = await db
        .select({
          uid: schema.users.uid,
          displayName: schema.users.displayName,
          email: schema.users.email,
          phone: schema.users.phone,
          avatarUrl: schema.users.avatarUrl,
          managementFeePercent: schema.users.managementFeePercent,
        })
        .from(schema.users)
        .where(
          and(
            eq(schema.users.uid, landlordId),
            landlordId === agencyId ? undefined : eq(schema.users.managedByAdminId, agencyId),
          ),
        )
        .limit(1);
      if (!owner) {
        res.status(404).json({error: 'Landlord not found.'});
        return;
      }

      const today = billingToday();
      const {month, from, to} = statementMonth(req.query.month, today);
      const unpaidBalance = sql<string>`greatest(0, ${schema.rentPayments.amount} - coalesce(${schema.rentPayments.amountPaid}, 0))`;

      const [properties, buildings, leases, monthInvoices, arrearsRows, [statement]] = await Promise.all([
        db
          .select({
            id: schema.properties.id,
            title: schema.properties.title,
            unitNumber: schema.properties.unitNumber,
            status: schema.properties.status,
            price: schema.properties.price,
            buildingId: schema.properties.buildingId,
          })
          .from(schema.properties)
          .where(eq(schema.properties.landlordId, landlordId))
          .orderBy(schema.properties.title),
        db
          .select({id: schema.buildings.id, name: schema.buildings.name, managementFeePercent: schema.buildings.managementFeePercent})
          .from(schema.buildings)
          .where(eq(schema.buildings.landlordId, landlordId)),
        db
          .select({
            id: schema.leases.id,
            propertyId: schema.leases.propertyId,
            tenantEmail: schema.leases.tenantEmail,
            tenantUserId: schema.leases.tenantUserId,
            rentAmount: schema.leases.rentAmount,
            startDate: schema.leases.startDate,
          })
          .from(schema.leases)
          .where(and(eq(schema.leases.landlordId, landlordId), eq(schema.leases.status, 'active'))),
        db
          .select({
            propertyId: schema.rentPayments.propertyId,
            amount: schema.rentPayments.amount,
            amountPaid: schema.rentPayments.amountPaid,
            depositPortion: schema.rentPayments.depositPortion,
            invoiceType: schema.rentPayments.invoiceType,
          })
          .from(schema.rentPayments)
          .where(
            and(
              eq(schema.rentPayments.landlordId, landlordId),
              sql`${schema.rentPayments.dueDate} >= ${from} and ${schema.rentPayments.dueDate} <= ${to}`,
            ),
          ),
        db
          .select({propertyId: schema.rentPayments.propertyId, amount: sql<string>`coalesce(sum(${unpaidBalance}), 0)`})
          .from(schema.rentPayments)
          .where(
            and(
              eq(schema.rentPayments.landlordId, landlordId),
              sql`${schema.rentPayments.status} <> 'paid' and (${schema.rentPayments.status} = 'overdue' or ${schema.rentPayments.dueDate} < ${today})`,
            ),
          )
          .groupBy(schema.rentPayments.propertyId),
        loadOwnerStatements([landlordId], from, to),
      ]);

      const propertyIds = properties.map((p) => p.id);
      const tenantUserIds = [...new Set(leases.map((l) => l.tenantUserId).filter((id): id is string => Boolean(id)))];
      const [expenseRows, tenantUsers] = await Promise.all([
        db
          .select({
            id: schema.expenses.id,
            propertyId: schema.expenses.propertyId,
            category: schema.expenses.category,
            description: schema.expenses.description,
            amount: schema.expenses.amount,
            expenseDate: schema.expenses.expenseDate,
          })
          .from(schema.expenses)
          .where(
            and(
              propertyIds.length
                ? or(eq(schema.expenses.landlordId, landlordId), inArray(schema.expenses.propertyId, propertyIds))
                : eq(schema.expenses.landlordId, landlordId),
              sql`${schema.expenses.expenseDate} >= ${from} and ${schema.expenses.expenseDate} <= ${to}`,
            ),
          )
          .orderBy(schema.expenses.expenseDate),
        tenantUserIds.length
          ? db
              .select({uid: schema.users.uid, displayName: schema.users.displayName, phone: schema.users.phone})
              .from(schema.users)
              .where(inArray(schema.users.uid, tenantUserIds))
          : Promise.resolve([]),
      ]);

      const buildingById = new Map(buildings.map((b) => [b.id, b]));
      const tenantById = new Map(tenantUsers.map((t) => [t.uid, t]));
      const arrearsByProperty = new Map(arrearsRows.map((r) => [r.propertyId, Number(r.amount)]));
      const leaseByProperty = new Map(leases.map((l) => [l.propertyId, l]));
      const ownerFee = Number(owner.managementFeePercent ?? 0);
      const unitLabel = (p: (typeof properties)[number]) => (p.unitNumber ? `${p.title} (${p.unitNumber})` : p.title);
      // Same fee rule as the owner statement: the building's rate when set, else the landlord's.
      const feeFor = (p: (typeof properties)[number]) => {
        const override = p.buildingId ? buildingById.get(p.buildingId)?.managementFeePercent : null;
        return override === null || override === undefined ? ownerFee : Number(override);
      };

      const lines = properties
        .map((p) => {
          const invoices = monthInvoices.filter((i) => i.propertyId === p.id);
          const billed = roundMoney(invoices.reduce((total, i) => total + nonDepositBilled(i), 0));
          const collected = roundMoney(invoices.reduce((total, i) => total + nonDepositCollected(i), 0));
          const feePercent = Math.max(0, Math.min(100, feeFor(p)));
          return {propertyId: p.id, unit: unitLabel(p), billed, collected, feePercent, fee: roundMoney((collected * feePercent) / 100)};
        })
        .filter((line) => line.billed > 0 || line.collected > 0);

      const propertyById = new Map(properties.map((p) => [p.id, p]));
      const tenantName = (lease: (typeof leases)[number]) => {
        const user = lease.tenantUserId ? tenantById.get(lease.tenantUserId) : undefined;
        return user?.displayName && user.displayName !== 'User' ? user.displayName : lease.tenantEmail;
      };

      res.json({
        month,
        from,
        to,
        landlord: {
          uid: owner.uid,
          name: owner.displayName && owner.displayName !== 'User' ? owner.displayName : owner.email,
          email: owner.email,
          phone: owner.phone,
          avatarUrl: owner.avatarUrl ? normalizeStoredFileUrl(req, owner.avatarUrl) : null,
          isAgency: owner.uid === agencyId,
          managementFeePercent: ownerFee,
        },
        properties: properties.map((p) => {
          const lease = leaseByProperty.get(p.id);
          return {
            id: p.id,
            unit: unitLabel(p),
            building: p.buildingId ? buildingById.get(p.buildingId)?.name ?? null : null,
            status: p.status,
            rent: Number(p.price),
            tenant: lease ? tenantName(lease) : null,
            arrears: roundMoney(arrearsByProperty.get(p.id) ?? 0),
          };
        }),
        tenants: leases.map((lease) => {
          const user = lease.tenantUserId ? tenantById.get(lease.tenantUserId) : undefined;
          const property = propertyById.get(lease.propertyId);
          return {
            leaseId: lease.id,
            name: tenantName(lease),
            email: lease.tenantEmail,
            phone: user?.phone ?? null,
            unit: property ? unitLabel(property) : '',
            rent: Number(lease.rentAmount),
            startDate: String(lease.startDate),
            arrears: roundMoney(arrearsByProperty.get(lease.propertyId) ?? 0),
          };
        }),
        statement: {
          opening: statement?.opening ?? 0,
          billed: statement?.billed ?? 0,
          collected: statement?.collected ?? 0,
          commission: statement?.commission ?? 0,
          expenses: statement?.expenses ?? 0,
          net: statement?.net ?? 0,
          payouts: statement?.payouts ?? 0,
          closing: statement?.closing ?? 0,
          lines,
          expenseLines: expenseRows.map((e) => ({
            id: e.id,
            date: String(e.expenseDate),
            description: e.description,
            category: e.category,
            unit: e.propertyId && propertyById.get(e.propertyId) ? unitLabel(propertyById.get(e.propertyId)!) : null,
            amount: Number(e.amount),
          })),
        },
      });
    }),
  );

  /** The agency's own brand (if it has a platform) and whether it may edit it. */
  bffRouter.get(
    '/admin/agency/branding',
    requireAuth,
    requireAdmin,
    asyncHandler(async (req, res) => {
      const profile = req.profile!;
      if (!isAgencyManagerProfile(profile)) {
        res.status(403).json({error: 'Only agency accounts can brand their workspace.'});
        return;
      }
      const {platform, access} = await loadAgencyBrandPlatform(profile);
      res.json({
        access,
        defaultName: profile.displayName && profile.displayName !== 'User' ? profile.displayName : profile.email.split('@')[0],
        brand: platform
          ? {
              name: platform.name,
              brandLogoUrl: platform.brandLogoUrl ? normalizeStoredFileUrl(req, platform.brandLogoUrl) : null,
              brandPrimaryColor: platform.brandPrimaryColor,
            }
          : null,
      });
    }),
  );

  /**
   * Self-serve branding for an agency: updates ONLY the platform the agency owns, or creates
   * one for it (as the super admin whitelabel tool does). Never another workspace's brand.
   */
  bffRouter.put(
    '/admin/agency/branding',
    requireAuth,
    requireAdmin,
    validateBody(updatePlatformBrandingSchema),
    asyncHandler(async (req, res) => {
      const profile = req.profile!;
      if (!isAgencyManagerProfile(profile)) {
        res.status(403).json({error: 'Only agency accounts can brand their workspace.'});
        return;
      }
      await ensureAccountLifecycleColumns();
      const {platform: current, access} = await loadAgencyBrandPlatform(profile);
      if (access === 'forbidden') {
        res.status(403).json({error: 'Your workspace brand is managed by your platform owner.'});
        return;
      }
      const body = getValidatedBody<z.infer<typeof updatePlatformBrandingSchema>>(req);
      const brandName = (body.name?.trim() || current?.name || profile.displayName || profile.email.split('@')[0] || 'Agency').slice(0, 120);
      const fields: BrandFields = {
        brandLogoUrl: body.brandLogoUrl !== undefined ? body.brandLogoUrl?.trim() || null : undefined,
        brandPrimaryColor: body.brandPrimaryColor !== undefined ? body.brandPrimaryColor?.trim() || null : undefined,
      };
      const platform = await withSystemAccess(() =>
        saveClientBrandPlatform(
          {uid: profile.uid, email: profile.email, platformId: access === 'create' ? null : profile.platformId ?? null},
          brandName,
          fields,
        ),
      );
      await recordAudit(profile, 'AGENCY_BRANDING_UPDATE', 'platform', platform.id, {
        brandName: platform.name,
        brandPrimaryColor: platform.brandPrimaryColor,
        created: access === 'create',
      });
      res.json({
        updated: true,
        platformId: platform.id,
        brand: {
          name: platform.name,
          brandLogoUrl: platform.brandLogoUrl ? normalizeStoredFileUrl(req, platform.brandLogoUrl) : null,
          brandPrimaryColor: platform.brandPrimaryColor,
        },
      });
    }),
  );

  bffRouter.post(
    '/admin/impersonation/:uid',
    requireAuth,
    requireSuperAdmin,
    asyncHandler(async (req, res) => {
      const target = await db.query.users.findFirst({
        where: eq(schema.users.uid, req.params.uid),
        columns: {uid: true, email: true, isSuperAdmin: true},
      });
      if (!target) {
        res.status(404).json({error: 'User not found'});
        return;
      }
      if (target.isSuperAdmin) {
        res.status(403).json({error: 'Super admin accounts cannot be impersonated.'});
        return;
      }
      await recordAudit(req.profile!, 'ADMIN_IMPERSONATE_START', 'user', target.uid, {targetEmail: target.email});
      const [coManagedAccounts, hasOwnPortfolio] = await Promise.all([
        listActiveCoManagedAccounts(target.uid),
        userHasOwnPortfolio(target.uid),
      ]);
      const ownerUids = coManagedAccounts.map((a) => a.ownerId);
      const ownerRows = ownerUids.length
        ? await withSystemAccess(() =>
            db.query.users.findMany({
              where: inArray(schema.users.uid, ownerUids),
              columns: {
                uid: true,
                email: true,
                displayName: true,
                role: true,
                platformId: true,
                subscriptionPlan: true,
                subscriptionStatus: true,
                subscriptionExpiresAt: true,
                extraUnits: true,
                complimentary: true,
                customUnitLimit: true,
                customBuildingLimit: true,
                isDemo: true,
              },
            }),
          )
        : [];
      const ownerByUid = new Map(ownerRows.map((row) => [row.uid, row]));
      res.json({
        ok: true,
        hasOwnPortfolio,
        coManagedAccounts: coManagedAccounts.map((acc) => ({
          ...acc,
          ownerProfile: ownerByUid.get(acc.ownerId) ?? null,
        })),
      });
    }),
  );

  bffRouter.get(
    '/admin/audit-logs',
    requireAuth,
    requireSuperAdmin,
    asyncHandler(async (req, res) => {
      const userId = typeof req.query.userId === 'string' ? req.query.userId : undefined;
      const rows = await db.query.auditLogs.findMany({
        where: userId && userId !== 'all' ? eq(schema.auditLogs.userId, userId) : undefined,
        orderBy: desc(schema.auditLogs.createdAt),
        limit: 200,
      });
      res.json(rows);
    }),
  );

  /**
   * Super admin: set an existing landlord / property manager's plan, whether they pay, and
   * custom limits. Complimentary plans never expire; paid ones run for one billing period
   * from today unless an explicit expiry is given.
   */
  bffRouter.patch(
    '/admin/users/:uid/plan',
    requireAuth,
    requireSuperAdmin,
    validateBody(adminPlanUpdateSchema),
    asyncHandler(async (req, res) => {
      const body = getValidatedBody<z.infer<typeof adminPlanUpdateSchema>>(req);
      const target = await db.query.users.findFirst({where: eq(schema.users.uid, req.params.uid)});
      if (!target) {
        res.status(404).json({error: 'Not found'});
        return;
      }
      if (target.isSuperAdmin || target.isDemo) {
        res.status(403).json({error: "This account's plan cannot be changed."});
        return;
      }
      if (target.role !== 'landlord' && !(target.role === 'admin' && !target.isAdmin)) {
        res.status(400).json({error: 'Plans apply to landlord and property manager accounts only.'});
        return;
      }
      const plan = await getSubscriptionPlanById(body.tier);
      if (!plan) {
        res.status(400).json({error: 'Unknown plan.'});
        return;
      }
      const isFree = plan.monthlyPriceKes <= 0;
      const trialMonths = !isFree && body.complimentary ? body.trialMonths : undefined;
      let expiresAt: Date | null;
      if (isFree) expiresAt = null;
      else if (trialMonths) expiresAt = freeTrialEndsAt(trialMonths);
      else if (body.complimentary) expiresAt = new Date(COMPLIMENTARY_EXPIRY);
      else if (body.expiresAt) expiresAt = new Date(body.expiresAt);
      else {
        expiresAt = new Date();
        expiresAt.setMonth(expiresAt.getMonth() + getBillingMonths(body.billing));
      }
      const [updated] = await db
        .update(schema.users)
        .set({
          subscriptionPlan: isFree ? 'free' : encodeSubscriptionPlan(plan.id, trialMonths ? 'monthly' : body.billing),
          subscriptionStatus: 'active',
          subscriptionExpiresAt: expiresAt,
          // A free trial is not complimentary: the owner must be able to upgrade when it ends.
          complimentary: !isFree && body.complimentary && !trialMonths,
          trialEndsAt: trialMonths ? expiresAt : null,
          customUnitLimit: body.customUnitLimit ?? null,
          customBuildingLimit: body.customBuildingLimit ?? null,
          ...(body.extraUnits !== undefined ? {extraUnits: body.extraUnits} : {}),
        })
        .where(eq(schema.users.uid, target.uid))
        .returning();
      await recordAudit(req.profile!, 'USER_PLAN_SET', 'user', target.uid, {
        tier: plan.id,
        billing: body.billing,
        complimentary: body.complimentary,
        trialMonths: trialMonths ?? null,
        customUnitLimit: body.customUnitLimit ?? null,
        customBuildingLimit: body.customBuildingLimit ?? null,
      });
      res.json(updated);
    }),
  );

  bffRouter.patch(
    '/admin/users/:uid/role',
    requireAuth,
    requireAdmin,
    validateBody(updateRoleSchema),
    asyncHandler(async (req, res) => {
      const actor = toActor(req.profile!);
      const {role} = getValidatedBody<z.infer<typeof updateRoleSchema>>(req);
      const target = await db.query.users.findFirst({where: eq(schema.users.uid, req.params.uid)});
      if (!target) {
        res.status(404).json({error: 'Not found'});
        return;
      }

      const isSuper = role === 'superadmin';
      const roleValue = isSuper ? 'admin' : role;
      const nextIsAdmin = roleValue === 'admin' || isSuper;

      // Super admin accounts are immutable from the user management role endpoint so no
      // admin or other user can ever edit or demote a super admin account.
      if (target.isSuperAdmin) {
        res.status(403).json({error: 'Super admin accounts cannot be modified.'});
        return;
      }

      // Privilege changes are super-admin only: granting/revoking admin, touching a super
      // admin, or changing one's own role would otherwise let an admin escalate or lock
      // out the platform owner.
      const touchesPrivilege = nextIsAdmin || target.isAdmin || target.isSuperAdmin;
      if (!actor.isSuperAdmin && (touchesPrivilege || target.uid === actor.id)) {
        res.status(403).json({error: 'Only a super admin can change admin privileges or your own role.'});
        return;
      }

      const isStaffAdmin = Boolean(actor.isAdmin && !actor.isSuperAdmin && !actor.platformId);
      if (
        !isStaffAdmin &&
        !canWriteUser(actor, {uid: target.uid, platformId: target.platformId, isAdmin: target.isAdmin, isSuperAdmin: target.isSuperAdmin, role: target.role})
      ) {
        res.status(403).json({error: 'Forbidden'});
        return;
      }

      const [updated] = await db
        .update(schema.users)
        .set({role: roleValue, isAdmin: nextIsAdmin, isSuperAdmin: isSuper})
        .where(eq(schema.users.uid, req.params.uid))
        .returning();
      await recordAudit(req.profile!, 'USER_ROLE_CHANGE', 'user', target.uid, {
        from: {role: target.role, isAdmin: target.isAdmin, isSuperAdmin: target.isSuperAdmin},
        to: {role: roleValue, isAdmin: nextIsAdmin, isSuperAdmin: isSuper},
      });
      res.json(updated);
    }),
  );

  /** Admin-only cascading delete: unlike the landlord version (which just unassigns
   * units), this also deletes every property in the building and the accounts of any
   * tenants assigned to them — matches AdminDashboard's more destructive confirmation. */
  bffRouter.delete(
    '/admin/buildings/:id',
    requireAuth,
    requireAdmin,
    asyncHandler(async (req, res) => {
      const actor = toActor(req.profile!);
      const building = await db.query.buildings.findFirst({where: eq(schema.buildings.id, req.params.id)});
      if (!building) {
        res.status(404).json({error: 'Not found'});
        return;
      }
      const isStaffAdmin = Boolean(actor.isAdmin && !actor.isSuperAdmin && !actor.platformId);
      if (!isStaffAdmin && !canAdministerBuilding(actor, building) && !(await isAgencyManagerOfLandlord(actor, building.landlordId))) {
        res.status(403).json({error: 'Forbidden'});
        return;
      }

      const props = await db.query.properties.findMany({
        where: eq(schema.properties.buildingId, req.params.id),
        columns: {id: true, tenantId: true},
      });

      // Tenant accounts are NOT deleted here: properties.tenantId is landlord-editable, so a
      // landlord could point it at any email (an admin's included) and have it wiped. Removing
      // the units unassigns the tenants; their accounts are deleted explicitly if needed.
      // One transaction: either the units and the building go, or nothing does.
      await db.transaction(async (tx) => {
        if (props.length > 0) {
          await tx.delete(schema.properties).where(inArray(schema.properties.id, props.map((p) => p.id)));
        }
        await tx.delete(schema.buildings).where(eq(schema.buildings.id, req.params.id));
      });
      invalidatePublicListings();
      await recordAudit(req.profile!, 'BUILDING_DELETE', 'building', req.params.id, {units: props.length});

      res.json({deleted: true});
    }),
  );

  bffRouter.post(
    '/admin/platforms',
    requireAuth,
    requireSuperAdmin,
    inviteSendLimiter,
    validateBody(createPlatformSchema),
    asyncHandler(async (req, res) => {
      const body = getValidatedBody<z.infer<typeof createPlatformSchema>>(req);
      const ownerEmail = body.ownerEmail.toLowerCase();

      const [platform] = await db
        .insert(schema.platforms)
        .values({name: body.name, slug: body.slug, ownerEmail})
        .onConflictDoNothing({target: schema.platforms.slug})
        .returning();
      if (!platform) {
        res.status(409).json({error: 'This platform slug is already in use.'});
        return;
      }

      await db
        .insert(schema.invitations)
        .values({email: ownerEmail, displayName: `${body.name} Owner`, role: 'admin', platformId: platform.id, landlordId: req.profile!.uid})
        .onConflictDoUpdate({
          target: schema.invitations.email,
          set: {displayName: `${body.name} Owner`, role: 'admin', platformId: platform.id, landlordId: req.profile!.uid},
        });

      // Actually email the new platform owner their 7-day setup link (P2 #11)
      await createAndSendInvite({
        email: ownerEmail,
        role: 'admin',
        platformId: platform.id,
        landlordId: req.profile!.uid,
        invitedBy: req.profile!.uid,
        invitedByName: req.profile!.displayName || 'MyBoma',
        displayName: `${body.name} Owner`,
        phone: null,
        profile: {},
      }).catch((err) => console.error('[Platform Invite] Email failed:', err));

      res.status(201).json(platform);
    }),
  );

  bffRouter.patch(
    '/admin/platforms/:id/status',
    requireAuth,
    requireSuperAdmin,
    validateBody(z.object({status: z.enum(['active', 'suspended'])}).strict()),
    asyncHandler(async (req, res) => {
      const {status} = getValidatedBody<{status: 'active' | 'suspended'}>(req);
      const [updated] = await db
        .update(schema.platforms)
        .set({status})
        .where(eq(schema.platforms.id, req.params.id))
        .returning();
      if (!updated) {
        res.status(404).json({error: 'Not found'});
        return;
      }
      res.json(updated);
    }),
  );

  /** Super Admin ONLY: update whitelabel branding (name, logo, colours, custom font) for a platform. */
  bffRouter.put(
    '/platforms/:id/branding',
    requireAuth,
    requireSuperAdmin,
    validateBody(updatePlatformBrandingSchema),
    asyncHandler(async (req, res) => {
      await ensureAccountLifecycleColumns();
      const platformId = req.params.id;
      const body = req.validatedBody as z.infer<typeof updatePlatformBrandingSchema>;
      const patch: Record<string, unknown> = {};
      if (body.name !== undefined) patch.name = body.name.trim();
      if (body.brandLogoUrl !== undefined) patch.brandLogoUrl = body.brandLogoUrl?.trim() || null;
      if (body.brandPrimaryColor !== undefined) patch.brandPrimaryColor = body.brandPrimaryColor?.trim() || null;
      if (body.brandSecondaryColor !== undefined) patch.brandSecondaryColor = body.brandSecondaryColor?.trim() || null;
      if (body.brandFont !== undefined) patch.brandFont = body.brandFont?.trim() || null;

      const [updated] = await db
        .update(schema.platforms)
        .set(patch)
        .where(eq(schema.platforms.id, platformId))
        .returning();
      if (!updated) {
        res.status(404).json({error: 'Platform not found'});
        return;
      }
      await recordAudit(req.profile!, 'PLATFORM_BRANDING_UPDATE', 'platform', platformId, patch);
      res.json({
        updated: true,
        platform: {
          ...updated,
          brandLogoUrl: updated.brandLogoUrl ? normalizeStoredFileUrl(req, updated.brandLogoUrl) : updated.brandLogoUrl,
        },
      });
    }),
  );

  /**
   * Super Admin ONLY: whitelabel any client account (Landlord or Property Manager / Agency)
   * with their own custom brand name, logo, colors, and font. Creates and links a dedicated
   * platform automatically if the client does not have one yet, and syncs managed landlords.
   */
  bffRouter.put(
    '/admin/users/:uid/whitelabel',
    requireAuth,
    requireSuperAdmin,
    validateBody(updatePlatformBrandingSchema),
    asyncHandler(async (req, res) => {
      await ensureAccountLifecycleColumns();
      const uidCheck = uuidSchema.safeParse(req.params.uid);
      if (!uidCheck.success) {
        res.status(400).json({error: 'Invalid client account id.'});
        return;
      }
      const target = await db.query.users.findFirst({
        where: eq(schema.users.uid, uidCheck.data),
      });
      if (!target) {
        res.status(404).json({error: 'Client account not found.'});
        return;
      }
      if (target.isSuperAdmin) {
        res.status(403).json({error: 'Super admin accounts cannot be whitelabeled as client workspaces.'});
        return;
      }

      const body = req.validatedBody as z.infer<typeof updatePlatformBrandingSchema>;
      const brandName = (body.name?.trim() || target.displayName || target.email.split('@')[0] || 'Client Workspace').slice(0, 120);
      const brandingFields = {
        name: brandName,
        brandLogoUrl: body.brandLogoUrl !== undefined ? body.brandLogoUrl?.trim() || null : undefined,
        brandPrimaryColor: body.brandPrimaryColor !== undefined ? body.brandPrimaryColor?.trim() || null : undefined,
        brandSecondaryColor: body.brandSecondaryColor !== undefined ? body.brandSecondaryColor?.trim() || null : undefined,
        brandFont: body.brandFont !== undefined ? body.brandFont?.trim() || null : undefined,
      };

      const platform = await withSystemAccess(() => saveClientBrandPlatform(target, brandName, brandingFields));

      await recordAudit(req.profile!, 'CLIENT_WHITELABEL_UPDATE', 'platform', platform.id, {
        clientUid: target.uid,
        clientEmail: target.email,
        brandName: platform.name,
        brandPrimaryColor: platform.brandPrimaryColor,
        brandSecondaryColor: platform.brandSecondaryColor,
        brandFont: platform.brandFont,
      });

      res.json({
        updated: true,
        platform: {
          ...platform,
          brandLogoUrl: platform.brandLogoUrl ? normalizeStoredFileUrl(req, platform.brandLogoUrl) : platform.brandLogoUrl,
        },
      });
    }),
  );

  bffRouter.post(
    '/admin/init-platform',
    requireAuth,
    requireSuperAdmin,
    asyncHandler(async (req, res) => {
      const actor = req.profile!;

      if (actor.platformId) {
        res.json({status: 'exists', platformId: actor.platformId});
        return;
      }

      // slug is unique+required; derive one from the admin's name plus a uid fragment
      // so it can't collide (platforms.slug has no default, unlike supabase-setup.sql
      // implied — this insert would have violated NOT NULL there too).
      const slugBase = actor.displayName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'platform';
      const slug = `${slugBase}-${actor.uid.slice(0, 8)}`;

      // One system transaction: the platform, the caller's owner membership and their profile
      // link commit together (the membership can't be written under the caller's RLS scope,
      // which has no platform yet).
      const platform = await withSystemAccess(() =>
        db.transaction(async (tx) => {
          const [created] = await tx
            .insert(schema.platforms)
            .values({name: `${actor.displayName}'s Platform`, slug, status: 'active'})
            .returning({id: schema.platforms.id});
          await tx.update(schema.users).set({platformId: created.id}).where(eq(schema.users.uid, actor.uid));
          await tx
            .insert(schema.platformMemberships)
            .values({platformId: created.id, userId: actor.uid, role: 'owner'})
            .onConflictDoNothing();
          return created;
        }),
      );

      res.json({status: 'created', platformId: platform.id});
    }),
  );

  /**
   * Super Admin platform-wide revenue, accounts & onboarding funnel ledger (always visible without account filter).
   * Uses the explicit AccountLifecycleState FSM & registration provenance resolver so:
   * - Self-registered users are NEVER misattributed to stale historical USER_PROVISION audit logs.
   * - Every account has an explicit lifecycle state, and users who stopped at sign-up (plan gate,
   *   abandoned checkout, unverified email, incomplete profile, or unaccepted invite) are listed clearly.
   */
  bffRouter.get(
    '/admin/superadmin/revenue',
    requireAuth,
    requireSuperAdmin,
    asyncHandler(async (req, res) => {
      await ensureAccountLifecycleColumns();
      const superUid = req.profile!.uid;
      const now = new Date();
      const todayIso = billingToday(now);
      const currentMonthKey = todayIso.slice(0, 7);
      const prevMonthDate = new Date(Date.UTC(Number(todayIso.slice(0, 4)), Number(todayIso.slice(5, 7)) - 2, 1));
      const lastMonthKey = `${prevMonthDate.getUTCFullYear()}-${String(prevMonthDate.getUTCMonth() + 1).padStart(2, '0')}`;

      const [allUsers, allAuthUsers, allInvitations, allSubPayments, confirmedPerUserRows, confirmedTotalsRows] = await Promise.all([
        db
          .select({
            uid: schema.users.uid,
            displayName: schema.users.displayName,
            email: schema.users.email,
            phone: schema.users.phone,
            role: schema.users.role,
            isAdmin: schema.users.isAdmin,
            isSuperAdmin: schema.users.isSuperAdmin,
            status: schema.users.status,
            mustChangePassword: schema.users.mustChangePassword,
            managedByAdminId: schema.users.managedByAdminId,
            registrationSource: schema.users.registrationSource,
            invitedByUserId: schema.users.invitedByUserId,
            subscriptionPlan: schema.users.subscriptionPlan,
            subscriptionStatus: schema.users.subscriptionStatus,
            subscriptionExpiresAt: schema.users.subscriptionExpiresAt,
            createdAt: schema.users.createdAt,
          })
          .from(schema.users)
          .where(notDemoUser)
          .orderBy(desc(schema.users.createdAt)),
        db
          .select({
            id: schema.authUser.id,
            email: schema.authUser.email,
            name: schema.authUser.name,
            emailVerified: schema.authUser.emailVerified,
            createdAt: schema.authUser.createdAt,
          })
          .from(schema.authUser),
        db
          .select({
            email: schema.invitations.email,
            displayName: schema.invitations.displayName,
            phone: schema.invitations.phone,
            landlordId: schema.invitations.landlordId,
            role: schema.invitations.role,
            createdAt: schema.invitations.createdAt,
          })
          .from(schema.invitations)
          .orderBy(desc(schema.invitations.createdAt)),
        db
          .select()
          .from(schema.landlordSubscriptionPayments)
          .orderBy(desc(schema.landlordSubscriptionPayments.createdAt))
          .limit(500),
        // Unbounded SQL aggregations so lifetime Superadmin revenue NEVER truncates after 500 rows (HIGH-08).
        db
          .select({
            landlordId: schema.landlordSubscriptionPayments.landlordId,
            total: sql<string>`coalesce(sum(${schema.landlordSubscriptionPayments.amount}), 0)`,
            count: sql<number>`count(*)::int`,
          })
          .from(schema.landlordSubscriptionPayments)
          .where(eq(schema.landlordSubscriptionPayments.status, 'confirmed'))
          .groupBy(schema.landlordSubscriptionPayments.landlordId),
        db
          .select({
            plan: schema.landlordSubscriptionPayments.plan,
            landlordId: schema.landlordSubscriptionPayments.landlordId,
            monthKey: sql<string>`to_char(${schema.landlordSubscriptionPayments.createdAt} AT TIME ZONE 'Africa/Nairobi', 'YYYY-MM')`,
            total: sql<string>`coalesce(sum(${schema.landlordSubscriptionPayments.amount}), 0)`,
            count: sql<number>`count(*)::int`,
          })
          .from(schema.landlordSubscriptionPayments)
          .where(eq(schema.landlordSubscriptionPayments.status, 'confirmed'))
          .groupBy(
            schema.landlordSubscriptionPayments.plan,
            schema.landlordSubscriptionPayments.landlordId,
            sql`to_char(${schema.landlordSubscriptionPayments.createdAt} AT TIME ZONE 'Africa/Nairobi', 'YYYY-MM')`,
          ),
      ]);

      const userByUid = new Map(allUsers.map((u) => [u.uid, u]));
      const userEmails = new Set(allUsers.map((u) => u.email.trim().toLowerCase()));
      const authById = new Map(allAuthUsers.map((a) => [a.id, a]));
      const invitationByEmail = new Map(
        allInvitations.map((inv) => [inv.email.trim().toLowerCase(), inv]),
      );

      // Per-user lifetime confirmed totals from unbounded SQL aggregation (HIGH-08)
      const paidByUser = new Map<string, {total: number; count: number}>(
        confirmedPerUserRows.map((row) => [row.landlordId, {total: Number(row.total) || 0, count: row.count}]),
      );
      const abandonedCheckoutByUser = new Map<string, {plan: string; planLabel: string; status: string; createdAt: Date}>();
      let totalRevenueKes = 0;
      let landlordRevenueKes = 0;
      let propertyManagerRevenueKes = 0;
      let thisMonthKes = 0;
      let lastMonthKes = 0;
      let totalConfirmedPayments = 0;

      for (const bucket of confirmedTotalsRows) {
        const subscriber = userByUid.get(bucket.landlordId);
        const parsed = parseSubscriptionPlan(bucket.plan);
        const isPm =
          parsed?.tier === 'proplus' ||
          Boolean(subscriber && subscriber.role === 'admin' && !subscriber.isSuperAdmin);
        const amountNum = Number(bucket.total) || 0;
        totalRevenueKes += amountNum;
        totalConfirmedPayments += bucket.count;
        if (isPm) propertyManagerRevenueKes += amountNum;
        else landlordRevenueKes += amountNum;
        if (bucket.monthKey === currentMonthKey) thisMonthKes += amountNum;
        else if (bucket.monthKey === lastMonthKey) lastMonthKes += amountNum;
      }

      const payments = allSubPayments.map((p) => {
        const subscriber = userByUid.get(p.landlordId);
        const parsed = parseSubscriptionPlan(p.plan);
        const isPm =
          parsed?.tier === 'proplus' ||
          Boolean(subscriber && subscriber.role === 'admin' && !subscriber.isSuperAdmin);
        const accountType = isPm ? ('property_manager' as const) : ('landlord' as const);
        const amountNum = Number(p.amount) || 0;
        const planLabel = formatSubscriptionPlanLabel(p.plan);

        if (p.status !== 'confirmed' && !abandonedCheckoutByUser.has(p.landlordId)) {
          abandonedCheckoutByUser.set(p.landlordId, {
            plan: p.plan,
            planLabel,
            status: p.status,
            createdAt: new Date(p.createdAt),
          });
        }

        return {
          id: p.id,
          landlordId: p.landlordId,
          userName: subscriber?.displayName || subscriber?.email || 'Deleted user',
          userEmail: subscriber?.email || '',
          accountType,
          plan: p.plan,
          planLabel,
          amount: amountNum,
          paymentChannel: p.paymentChannel,
          paymentReference: p.paymentReference,
          status: p.status,
          receiptNumber: p.receiptNumber,
          receiptText: p.receiptText,
          periodStart: p.periodStart,
          periodEnd: p.periodEnd,
          createdAt: p.createdAt,
        };
      });

      const roleCounts = {
        landlord: 0,
        property_manager: 0,
        tenant: 0,
        caretaker: 0,
        hunter: 0,
        superadmin: 0,
      };
      let selfRegisteredCount = 0;
      let createdByMeCount = 0;
      let invitedByOtherCount = 0;
      let activePaidLandlords = 0;
      let activePaidPropertyManagers = 0;
      let expiringSoonCount = 0;
      let expiredCount = 0;
      let stoppedAtPlanGateCount = 0;
      let stoppedAtCheckoutCount = 0;
      let unverifiedSignupCount = 0;
      let pendingInvitesCount = 0;

      type StoppedSignupRow = {
        id: string;
        userId: string | null;
        displayName: string;
        email: string;
        phone: string | null;
        role: string;
        accountType: 'superadmin' | 'property_manager' | 'landlord' | 'tenant' | 'caretaker' | 'hunter';
        source: 'self_registered' | 'created_by_me' | 'invited_by_other';
        createdByName: string | null;
        lifecycleState: AccountLifecycleState;
        lifecycleLabel: string;
        stoppedStepLabel: string;
        intendedPlanLabel: string | null;
        emailVerified: boolean;
        createdAt: Date;
      };

      const stoppedSignups: StoppedSignupRow[] = [];

      const users = allUsers.map((u) => {
        const emailLower = u.email.trim().toLowerCase();
        const activeInvitation = invitationByEmail.get(emailLower) ?? null;
        const attribution = resolveUserAttribution({
          uid: u.uid,
          superAdminUid: superUid,
          userCreatedAt: u.createdAt,
          registrationSource: u.registrationSource,
          invitedByUserId: u.invitedByUserId,
          managedByAdminId: u.managedByAdminId,
          activeInvitation: activeInvitation
            ? {landlordId: activeInvitation.landlordId, createdAt: activeInvitation.createdAt}
            : null,
        });
        const source = attribution.origin;
        const creatorUser = attribution.creatorUid ? userByUid.get(attribution.creatorUid) : null;
        const createdByName = creatorUser?.displayName || creatorUser?.email || null;

        const parsedPlan = parseSubscriptionPlan(u.subscriptionPlan ?? null);
        const accountType: 'superadmin' | 'property_manager' | 'landlord' | 'tenant' | 'caretaker' | 'hunter' =
          u.isSuperAdmin
            ? 'superadmin'
            : u.role === 'admin' || parsedPlan?.tier === 'proplus'
              ? 'property_manager'
              : u.role === 'landlord'
                ? 'landlord'
                : u.role === 'tenant'
                  ? 'tenant'
                  : u.role === 'caretaker'
                    ? 'caretaker'
                    : 'hunter';

        roleCounts[accountType] += 1;
        if (u.uid !== superUid) {
          if (source === 'created_by_me') createdByMeCount += 1;
          else if (source === 'invited_by_other') invitedByOtherCount += 1;
          else selfRegisteredCount += 1;
        }

        const authRow = authById.get(u.uid);
        const emailVerified = Boolean(authRow?.emailVerified);
        const abandonedCheckout = abandonedCheckoutByUser.get(u.uid) ?? null;

        const lifecycleState = deriveAccountLifecycleState({
          role: u.role,
          isAdmin: u.isAdmin,
          isSuperAdmin: u.isSuperAdmin,
          status: u.status,
          mustChangePassword: u.mustChangePassword,
          email: u.email,
          emailVerified: authRow ? Boolean(authRow.emailVerified) : true,
          registrationSource: u.registrationSource ?? (source === 'self_registered' ? 'self_registered' : 'invited'),
          subscriptionPlan: u.subscriptionPlan,
          subscriptionStatus: u.subscriptionStatus,
          subscriptionExpiresAt: u.subscriptionExpiresAt,
          hasAbandonedCheckout: Boolean(abandonedCheckout),
          now,
        });
        const lifecycleMeta = ACCOUNT_LIFECYCLE_META[lifecycleState];

        if (!u.isSuperAdmin && isStoppedAtSignupState(lifecycleState)) {
          if (lifecycleState === 'stopped_at_plan_gate') stoppedAtPlanGateCount += 1;
          else if (lifecycleState === 'stopped_at_checkout') stoppedAtCheckoutCount += 1;
          else if (lifecycleState === 'stopped_email_unverified') unverifiedSignupCount += 1;

          stoppedSignups.push({
            id: `user:${u.uid}`,
            userId: u.uid,
            displayName: u.displayName,
            email: u.email,
            phone: u.phone,
            role: u.role,
            accountType,
            source,
            createdByName,
            lifecycleState,
            lifecycleLabel: lifecycleMeta.label,
            stoppedStepLabel: lifecycleMeta.stoppedStepLabel,
            intendedPlanLabel: abandonedCheckout?.planLabel || (u.subscriptionPlan ? formatSubscriptionPlanLabel(u.subscriptionPlan) : null),
            emailVerified,
            createdAt: new Date(u.createdAt),
          });
        }

        const isPaid = Boolean(u.subscriptionPlan && !isFreePlan(u.subscriptionPlan));
        const expiresAt = u.subscriptionExpiresAt ? new Date(u.subscriptionExpiresAt) : null;
        const daysUntilExpiry = expiresAt ? daysUntilDueDate(billingToday(expiresAt), todayIso) : null;
        const isActivePaid =
          isPaid && u.subscriptionStatus === 'active' && (daysUntilExpiry === null || daysUntilExpiry >= 0);

        if (!u.isSuperAdmin && isActivePaid) {
          if (accountType === 'property_manager') activePaidPropertyManagers += 1;
          else if (accountType === 'landlord') activePaidLandlords += 1;
        }
        if (!u.isSuperAdmin && isPaid && daysUntilExpiry !== null) {
          if (daysUntilExpiry < 0 || u.subscriptionStatus === 'expired') expiredCount += 1;
          else if (daysUntilExpiry <= 7) expiringSoonCount += 1;
        }

        const totals = paidByUser.get(u.uid) ?? {total: 0, count: 0};

        return {
          uid: u.uid,
          displayName: u.displayName,
          email: u.email,
          phone: u.phone,
          role: u.role,
          accountType,
          source,
          createdByName,
          status: u.status,
          emailVerified,
          lifecycleState,
          lifecycleLabel: lifecycleMeta.label,
          stoppedStepLabel: isStoppedAtSignupState(lifecycleState) ? lifecycleMeta.stoppedStepLabel : null,
          subscriptionPlan: u.subscriptionPlan,
          subscriptionPlanLabel: formatSubscriptionPlanLabel(u.subscriptionPlan),
          subscriptionStatus: u.subscriptionStatus,
          subscriptionExpiresAt: u.subscriptionExpiresAt,
          daysUntilExpiry,
          totalPaidKes: totals.total,
          paymentCount: totals.count,
          createdAt: u.createdAt,
        };
      });

      // Also catch orphan `auth_users` rows whose profile row never finished creation.
      for (const authRow of allAuthUsers) {
        if (userByUid.has(authRow.id)) continue;
        unverifiedSignupCount += 1;
        const meta = ACCOUNT_LIFECYCLE_META.stopped_at_profile;
        stoppedSignups.push({
          id: `auth:${authRow.id}`,
          userId: authRow.id,
          displayName: authRow.name || authRow.email.split('@')[0] || 'Incomplete account',
          email: authRow.email,
          phone: null,
          role: 'hunter',
          accountType: 'hunter',
          source: 'self_registered',
          createdByName: null,
          lifecycleState: 'stopped_at_profile',
          lifecycleLabel: meta.label,
          stoppedStepLabel: meta.stoppedStepLabel,
          intendedPlanLabel: null,
          emailVerified: Boolean(authRow.emailVerified),
          createdAt: new Date(authRow.createdAt),
        });
      }

      // Also catch unaccepted invitations where the person never completed sign-up.
      for (const inv of allInvitations) {
        const invEmail = inv.email.trim().toLowerCase();
        if (userEmails.has(invEmail)) continue;
        pendingInvitesCount += 1;
        const inviter = inv.landlordId ? userByUid.get(inv.landlordId) : null;
        const invSource: 'created_by_me' | 'invited_by_other' =
          inv.landlordId === superUid ? 'created_by_me' : 'invited_by_other';
        const invAccountType: 'property_manager' | 'landlord' | 'tenant' | 'caretaker' | 'hunter' =
          inv.role === 'admin'
            ? 'property_manager'
            : inv.role === 'landlord'
              ? 'landlord'
              : inv.role === 'tenant'
                ? 'tenant'
                : inv.role === 'caretaker'
                  ? 'caretaker'
                  : 'hunter';
        const meta = ACCOUNT_LIFECYCLE_META.invited_pending;
        stoppedSignups.push({
          id: `invite:${invEmail}`,
          userId: null,
          displayName: inv.displayName || invEmail.split('@')[0] || 'Invited user',
          email: inv.email,
          phone: inv.phone,
          role: inv.role,
          accountType: invAccountType,
          source: invSource,
          createdByName: inviter?.displayName || inviter?.email || null,
          lifecycleState: 'invited_pending',
          lifecycleLabel: meta.label,
          stoppedStepLabel: meta.stoppedStepLabel,
          intendedPlanLabel: null,
          emailVerified: false,
          createdAt: new Date(inv.createdAt),
        });
      }

      stoppedSignups.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

      const dueAccounts = users
        .filter(
          (u) =>
            !u.accountType.includes('superadmin') &&
            (u.accountType === 'landlord' || u.accountType === 'property_manager') &&
            u.subscriptionPlan &&
            !isFreePlan(u.subscriptionPlan) &&
            u.daysUntilExpiry !== null &&
            (u.daysUntilExpiry <= 14 || u.subscriptionStatus === 'expired'),
        )
        .sort((a, b) => (a.daysUntilExpiry ?? 999) - (b.daysUntilExpiry ?? 999));

      res.json({
        summary: {
          totalRevenueKes,
          landlordRevenueKes,
          propertyManagerRevenueKes,
          thisMonthKes,
          lastMonthKes,
          totalConfirmedPayments,
          activePaidLandlords,
          activePaidPropertyManagers,
          expiringSoonCount,
          expiredCount,
          totalUsers: users.length,
          selfRegisteredCount,
          createdByMeCount,
          invitedByOtherCount,
          stoppedAtSignupCount: stoppedSignups.length,
          stoppedAtPlanGateCount,
          stoppedAtCheckoutCount,
          unverifiedSignupCount,
          pendingInvitesCount,
          roleCounts,
        },
        users,
        stoppedSignups,
        payments,
        dueAccounts,
      });
    }),
  );

  /** Super Admin sends a plain, helpful follow-up email to a user who stopped during sign-up. */
  bffRouter.post(
    '/admin/signups/remind',
    requireAuth,
    requireSuperAdmin,
    reminderLimiter,
    validateBody(
      z
        .object({
          email: emailSchema,
          displayName: z.string().trim().min(1).max(120).optional(),
          lifecycleState: z.enum([
            'invited_pending',
            'stopped_at_profile',
            'stopped_email_unverified',
            'stopped_at_plan_gate',
            'stopped_at_checkout',
          ]),
          userId: uuidSchema.nullable().optional(),
        })
        .strict(),
    ),
    asyncHandler(async (req, res) => {
      const {email, displayName, lifecycleState, userId} = getValidatedBody<{
        email: string;
        displayName?: string;
        lifecycleState:
          | 'invited_pending'
          | 'stopped_at_profile'
          | 'stopped_email_unverified'
          | 'stopped_at_plan_gate'
          | 'stopped_at_checkout';
        userId?: string | null;
      }>(req);

      const cleanEmail = email.trim().toLowerCase();
      if (cleanEmail.endsWith('@phone.myboma.app')) {
        res.status(400).json({error: 'This account signed up by phone without an email address.'});
        return;
      }

      const greetingName = displayName?.trim() || 'there';
      const siteUrl = appBaseUrl.replace(/\/$/, '');

      let subject = 'Finish setting up your MyBoma account';
      let heading = 'Finish setting up your MyBoma account';
      let paragraphs: string[] = [];
      let buttonLabel = 'Continue on MyBoma';

      if (lifecycleState === 'stopped_at_plan_gate') {
        subject = 'Choose your MyBoma plan to enter your workspace';
        heading = 'One step left to unlock your workspace';
        paragraphs = [
          `Hi ${greetingName},`,
          'You created your MyBoma account, and the only step left is selecting a plan. You can start on the Free plan (up to 2 units, 1 building at KES 0) or pick a prepaid paid tier.',
          'Sign back in below to finish setup in under a minute.',
        ];
        buttonLabel = 'Choose your plan';
      } else if (lifecycleState === 'stopped_at_checkout') {
        subject = 'Complete your MyBoma plan checkout';
        heading = 'Your MyBoma checkout was not completed';
        paragraphs = [
          `Hi ${greetingName},`,
          'We noticed you started checkout for a MY-BOMA CLOUD plan, but payment did not complete. Your account is still ready whenever you want to finish, or you can switch to the Free plan (up to 2 units) at any time.',
          'If you ran into any issue with M-Pesa or card checkout, reply to this email and our team will help right away.',
        ];
        buttonLabel = 'Finish checkout';
      } else if (lifecycleState === 'invited_pending') {
        subject = 'Reminder: accept your MyBoma invitation';
        heading = 'Your MyBoma invitation is waiting';
        paragraphs = [
          `Hi ${greetingName},`,
          'You were invited to join MyBoma and have not finished setting up your password yet. Check your inbox for your invitation email, or reply to us if you need a fresh link.',
        ];
        buttonLabel = 'Open MyBoma';
      } else {
        paragraphs = [
          `Hi ${greetingName},`,
          'Your MyBoma account is almost ready. Sign in below to verify your email and complete setup.',
        ];
      }

      const accountPortalUrl = buildAccountPortalUrl(cleanEmail);
      await sendEmail({
        to: cleanEmail,
        subject,
        template: {
          preheader: 'Your MY-BOMA CLOUD account is waiting. Finish setup in under a minute.',
          heading,
          paragraphs,
          button: {label: buttonLabel, url: accountPortalUrl},
          closing: ['Need help? Reply to support@myboma.org and our team will assist you directly.'],
          footerNote: `Sent to ${cleanEmail} regarding your MyBoma sign-up.`,
        },
      });

      if (userId) {
        await insertNotification({
          recipientEmail: cleanEmail,
          type: 'signup_followup',
          title: heading,
          message: 'Sign in and complete your MyBoma plan setup to access your dashboard.',
          read: false,
          url: accountPortalUrl,
        });
      }
      await recordAudit(req.profile!, 'SIGNUP_FOLLOWUP_SENT', 'user', userId || cleanEmail, {
        email: cleanEmail,
        lifecycleState,
      });

      res.json({ok: true, email: cleanEmail, message: `Follow-up email sent to ${cleanEmail}.`});
    }),
  );

  /** Super Admin sends an immediate subscription renewal reminder (email + in-app + push). */
  bffRouter.post(
    '/admin/subscriptions/remind',
    requireAuth,
    requireSuperAdmin,
    reminderLimiter,
    validateBody(z.object({userId: uuidSchema}).strict()),
    asyncHandler(async (req, res) => {
      const {userId} = getValidatedBody<{userId: string}>(req);
      const result = await sendSubscriptionRenewalReminder(userId, {sendEmail, insertNotification});
      if (result.ok === false) {
        res.status(result.status).json({error: result.error});
        return;
      }
      await recordAudit(req.profile!, 'SUBSCRIPTION_REMINDER_SENT', 'user', userId, {email: result.email, title: result.title});
      res.json({ok: true, email: result.email, message: `Reminder sent to ${result.email}.`});
    }),
  );

  /** Super Admin resends a subscription payment receipt (email + in-app copy). */
  bffRouter.post(
    '/admin/subscriptions/:paymentId/resend-receipt',
    requireAuth,
    requireSuperAdmin,
    reminderLimiter,
    asyncHandler(async (req, res) => {
      const parsedId = uuidSchema.safeParse(req.params.paymentId);
      if (!parsedId.success) {
        res.status(400).json({error: 'Invalid payment id.'});
        return;
      }
      const result = await resendSubscriptionReceipt(parsedId.data, {sendEmail, insertNotification});
      if (result.ok === false) {
        res.status(result.status).json({error: result.error});
        return;
      }
      await recordAudit(req.profile!, 'SUBSCRIPTION_RECEIPT_RESENT', 'subscription_payment', parsedId.data, {
        email: result.email,
        receiptNumber: result.receiptNumber,
      });
      res.json({ok: true, email: result.email, receiptNumber: result.receiptNumber, message: `Receipt ${result.receiptNumber} sent to ${result.email}.`});
    }),
  );

  /** Super Admin lists all prepaid subscription plans (including hidden/inactive) + live subscriber counts. */
  bffRouter.get(
    '/admin/plans',
    requireAuth,
    requireSuperAdmin,
    asyncHandler(async (_req, res) => {
      const [plans, users] = await Promise.all([
        listSubscriptionPlans({includeInactive: true}),
        db.select({subscriptionPlan: schema.users.subscriptionPlan, subscriptionStatus: schema.users.subscriptionStatus}).from(schema.users),
      ]);
      const counts = new Map<string, number>();
      for (const u of users) {
        if (u.subscriptionStatus !== 'active') continue;
        const parsed = parseSubscriptionPlan(u.subscriptionPlan);
        if (!parsed) continue;
        counts.set(parsed.tier, (counts.get(parsed.tier) ?? 0) + 1);
      }
      res.json(plans.map((p) => ({...p, subscriberCount: counts.get(p.id) ?? 0})));
    }),
  );

  /** Super Admin creates a new custom prepaid plan (takes effect immediately across DB, limits, and checkout). */
  bffRouter.post(
    '/admin/plans',
    requireAuth,
    requireSuperAdmin,
    validateBody(createSubscriptionPlanSchema),
    asyncHandler(async (req, res) => {
      const body = getValidatedBody<z.infer<typeof createSubscriptionPlanSchema>>(req);
      const created = await createSubscriptionPlan(body);
      await recordAudit(req.profile!, 'SUBSCRIPTION_PLAN_CREATE', 'subscription_plan', created.id, {
        label: created.label,
        monthlyPriceKes: created.monthlyPriceKes,
        maxListings: created.maxListings,
        maxBuildings: created.maxBuildings,
      });
      res.status(201).json(created);
    }),
  );

  /** Super Admin updates an existing prepaid plan's pricing, unit/building limits, features, or visibility. */
  bffRouter.patch(
    '/admin/plans/:id',
    requireAuth,
    requireSuperAdmin,
    validateBody(updateSubscriptionPlanSchema),
    asyncHandler(async (req, res) => {
      const body = getValidatedBody<z.infer<typeof updateSubscriptionPlanSchema>>(req);
      const updated = await updateSubscriptionPlan(req.params.id, body);
      await recordAudit(req.profile!, 'SUBSCRIPTION_PLAN_UPDATE', 'subscription_plan', updated.id, body);
      res.json(updated);
    }),
  );

  /** Super Admin deletes an unused custom prepaid plan. */
  bffRouter.delete(
    '/admin/plans/:id',
    requireAuth,
    requireSuperAdmin,
    asyncHandler(async (req, res) => {
      const result = await deleteSubscriptionPlan(req.params.id);
      await recordAudit(req.profile!, 'SUBSCRIPTION_PLAN_DELETE', 'subscription_plan', req.params.id);
      res.json(result);
    }),
  );
  /**
   * Listing verification queue (listingPolicy.ts). `pending` lists vacant units the team has
   * not verified yet; `verified` lists vacant units that are verified. Demo units are excluded.
   */
  bffRouter.get(
    '/admin/listings/verification',
    requireAuth,
    requireSuperAdmin,
    asyncHandler(async (req, res) => {
      const pending = req.query.status !== 'verified';
      const rows = await db.query.properties.findMany({
        where: and(
          eq(schema.properties.status, 'available'),
          pending ? isNull(schema.properties.listingVerifiedAt) : sql`${schema.properties.listingVerifiedAt} IS NOT NULL`,
          sql`${schema.properties.landlordId} NOT IN (SELECT uid FROM public.users WHERE "isDemo")`,
        ),
        orderBy: desc(schema.properties.createdAt),
        columns: {
          id: true, landlordId: true, title: true, unitNumber: true, location: true, type: true, price: true,
          images: true, contactPhone: true, listingVerifiedAt: true, createdAt: true,
          description: true, amenities: true, recurringCharges: true, buildingId: true,
        },
        limit: 300,
      });
      const buildingIds = [...new Set(rows.map((r) => r.buildingId).filter((id): id is string => Boolean(id)))];
      const buildings = buildingIds.length
        ? await db.query.buildings.findMany({
            where: inArray(schema.buildings.id, buildingIds),
            columns: {id: true, name: true, address: true, latitude: true, longitude: true},
          })
        : [];
      const buildingById = new Map(buildings.map((b) => [b.id, b]));
      const landlordIds = [...new Set(rows.map((r) => r.landlordId))];
      const landlords = landlordIds.length
        ? await db.query.users.findMany({
            where: inArray(schema.users.uid, landlordIds),
            columns: {uid: true, email: true, displayName: true, phone: true},
          })
        : [];
      const byId = new Map(landlords.map((l) => [l.uid, l]));
      res.json(
        rows.map((r) => {
          const landlord = byId.get(r.landlordId);
          return {
            ...r,
            price: Number(r.price),
            images: normalizeMediaArray(req, r.images),
            landlordName: landlord?.displayName ?? null,
            landlordEmail: landlord?.email ?? null,
            landlordPhone: landlord?.phone ?? null,
            building: r.buildingId ? buildingById.get(r.buildingId) ?? null : null,
            meetsPhotoRule: r.images.length >= MIN_LISTING_PHOTOS,
          };
        }),
      );
    }),
  );

  /** Super Admin verifies (or withdraws verification of) a listing for the homepage feed. */
  bffRouter.post(
    '/admin/listings/:id/verification',
    requireAuth,
    requireSuperAdmin,
    validateBody(listingVerificationSchema),
    asyncHandler(async (req, res) => {
      if (!uuidSchema.safeParse(req.params.id).success) {
        res.status(400).json({error: 'Invalid listing id'});
        return;
      }
      const {verified} = getValidatedBody<z.infer<typeof listingVerificationSchema>>(req);
      const property = await db.query.properties.findFirst({where: eq(schema.properties.id, req.params.id)});
      if (!property) {
        res.status(404).json({error: 'Not found'});
        return;
      }
      const [updated] = await db
        .update(schema.properties)
        .set({listingVerifiedAt: verified ? (property.listingVerifiedAt ?? new Date()) : null})
        .where(eq(schema.properties.id, property.id))
        .returning({id: schema.properties.id, listingVerifiedAt: schema.properties.listingVerifiedAt});
      invalidatePublicListings();
      await recordAudit(req.profile!, verified ? 'LISTING_VERIFIED' : 'LISTING_UNVERIFIED', 'property', property.id);

      // Tell the landlord the first time it goes live (only if it will actually show).
      if (verified && !property.listingVerifiedAt && property.images.length >= MIN_LISTING_PHOTOS) {
        const landlord = await db.query.users.findFirst({
          where: eq(schema.users.uid, property.landlordId),
          columns: {email: true, displayName: true, platformId: true},
        });
        if (landlord?.email) {
          void insertNotification({
            recipientEmail: landlord.email,
            platformId: landlord.platformId,
            type: 'listing_verified',
            title: 'Your listing is now public',
            message: `${property.title}${property.unitNumber ? ` (${property.unitNumber})` : ''} was verified by the MyBoma team and is now publicly listed on the homepage.`,
            propertyId: property.id,
            url: `${appBaseUrl}/?tab=properties`,
          }).catch((error) => console.error('[Listing] Verified notification failed:', error));
          void sendEmail(
            buildListingVerifiedEmail({
              to: landlord.email,
              name: landlord.displayName?.trim() || landlord.email,
              listing: property,
              // The homepage, where verified listings appear, is on the website.
              listingsUrl: `${publicSiteUrl}/`,
            }),
          ).catch((error) => console.error('[Listing] Verified email failed:', error));
        }
      }
      res.json(updated);
    }),
  );
}
