import {staffChangesLease} from '../staffAccess.ts';
import {and, desc, eq, inArray, like, ne, or, sql} from 'drizzle-orm';
import {type Router} from 'express';
import {z} from 'zod';
import {db, schema} from '../../db/client.ts';
import {withSystemAccess} from '../../db/requestContext.ts';
import {
  canAdministerBuilding,
  canAdministerProperty,
  canManageProperty,
  canUpdateCaretakerReport,
  canUpdateMaintenanceRequest,
  isAdminInPlatform,
  isAgencyManagerOfLandlord,
  isSuperAdmin,
} from '../../db/authz.ts';
import {parseSubscriptionPlan, SUBSCRIPTION_TIERS} from '../../../shared/landlordSubscription.ts';
import {resolveLivePlanEntitlements} from '../services/subscriptionPlans.ts';
import {ensureRentInvoiceForProperty, recordInitialAssignmentInvoices, syncAutomaticRentInvoices} from '../rentInvoiceSync.ts';
import {cancelOrCloseOpenInvoicesOnMoveOut} from '../services/ledger.ts';
import {endLeaseForProperty, endLeasesForTenant, promoteVerifiedTenant, settleLeaseOnMoveOut, startLease} from '../leases.ts';
import {normalizeMediaArray, normalizeStoredFileUrl} from '../http/fileUrls.ts';
import {insertNotification, notifyDepositRefundCompleted, notifyMoveOutSettlement} from '../services/notify.ts';
import {ensureAccountLifecycleColumns} from '../services/accountLifecycleSchema.ts';
import {type MoveOutDeduction} from '../../../shared/depositSettlement.ts';
import type {UserProfileRecord} from '../types.ts';
import {toActor} from '../types.ts';
import {
  asyncHandler,
  buildingLimitFor,
  getValidatedBody,
  hasActiveSubscription,
  inviteResendLimiter,
  inviteSendLimiter,
  isAgencyAdmin,
  recordAudit,
  requireAuth,
  unitLimitFor,
  isOnFreePlan,
  FREE_PLAN_BUILDING_ERROR,
  validateBody,
} from '../http/middleware.ts';
import {emailSchema, mediaUrlSchema, parseAccountIdsParam, phoneSchema} from '../http/schemas.ts';
import {invalidatePublicListings} from '../http/cache.ts';
import {appBaseUrl} from '../http/config.ts';
import {buildListingSubmittedEmail, MIN_LISTING_PHOTOS} from '../listingPolicy.ts';
import {sendEmail} from '../services/email.ts';
import {alertSupportOfNewListings} from '../services/supportAlerts.ts';
import {createAndSendInvite, revokeInvitesForEmail} from '../inviteService.ts';
import {INVITE_IDENTIFIER_PREFIX, parseInvitePayload, type InvitePayload} from '../invitePolicy.ts';

/**
 * Resolves the property/building ids one or more landlord accounts can reach: rows they
 * own directly, plus rows for properties they've been added as a manager on.
 */
export async function landlordReachMany(actorIds: string[]) {
  if (actorIds.length === 0) return {managedPropertyIds: [] as string[], managedBuildingIds: [] as string[]};
  const managed = await db
    .select({propertyId: schema.propertyManagers.propertyId})
    .from(schema.propertyManagers)
    .where(inArray(schema.propertyManagers.userId, actorIds));
  const managedPropertyIds = [...new Set(managed.map((m) => m.propertyId))];

  let managedBuildingIds: string[] = [];
  if (managedPropertyIds.length > 0) {
    const rows = await db
      .select({buildingId: schema.properties.buildingId})
      .from(schema.properties)
      .where(inArray(schema.properties.id, managedPropertyIds));
    managedBuildingIds = [...new Set(rows.map((r) => r.buildingId).filter((id): id is string => Boolean(id)))];
  }

  return {managedPropertyIds, managedBuildingIds};
}

const landlordReach = (actorId: string) => landlordReachMany([actorId]);

const buildingFields = {
  name: z.string().min(1).max(160),
  address: z.string().max(280).optional(),
  latitude: z.number().finite().min(-90).max(90).nullable().optional(),
  longitude: z.number().finite().min(-180).max(180).nullable().optional(),
};

const requireCoordinatePair = (
  value: {latitude?: number | null; longitude?: number | null},
  ctx: z.RefinementCtx,
) => {
  const hasLatitude = value.latitude !== undefined && value.latitude !== null;
  const hasLongitude = value.longitude !== undefined && value.longitude !== null;
  if (hasLatitude !== hasLongitude) {
    ctx.addIssue({
      code: 'custom',
      message: 'Latitude and longitude must be provided together.',
      path: hasLatitude ? ['longitude'] : ['latitude'],
    });
  }
};

const buildingCreateSchema = z.object({
  ...buildingFields,
  landlordId: z.string().uuid().optional(),
  platformId: z.string().uuid().nullable().optional(),
}).strict().superRefine(requireCoordinatePair);
const buildingUpdateSchema = z.object({
  name: buildingFields.name.optional(),
  address: buildingFields.address,
  latitude: buildingFields.latitude,
  longitude: buildingFields.longitude,
}).strict().superRefine(requireCoordinatePair);

/**
 * Resolves who owns a new building/property. Creating for someone else requires being a
 * super admin, a platform admin of the TARGET landlord's platform, or the Pro Plus agency
 * that manages that landlord. Platform scope always comes from the target's row, never the
 * client. Creating for yourself requires an active plan (the UI paywall is not a control).
 */
const resolveAssetOwner = async (
  profile: UserProfileRecord,
  requestedLandlordId?: string,
): Promise<{ok: true; landlordId: string; platformId: string | null; owner: UserProfileRecord} | {ok: false; status: number; error: string}> => {
  if (!requestedLandlordId || requestedLandlordId === profile.uid) {
    const isPlatformAdmin = Boolean(profile.isAdmin || profile.isSuperAdmin);
    if (!isPlatformAdmin && !hasActiveSubscription(profile)) {
      return {ok: false, status: 402, error: 'An active landlord subscription is required.'};
    }
    return {ok: true, landlordId: profile.uid, platformId: profile.platformId ?? null, owner: profile};
  }

  const target = await db.query.users.findFirst({where: eq(schema.users.uid, requestedLandlordId)});
  if (!target) return {ok: false, status: 404, error: 'Landlord not found'};
  const actor = toActor(profile);
  const allowed =
    isAdminInPlatform(actor, target.platformId ?? null) || (isAgencyAdmin(profile) && target.managedByAdminId === profile.uid);
  if (!allowed) return {ok: false, status: 403, error: 'Forbidden'};
  return {ok: true, landlordId: target.uid, platformId: target.platformId ?? null, owner: target as unknown as UserProfileRecord};
};

const propertyInputSchema = z.object({
  buildingId: z.string().uuid().nullable().optional(),
  unitNumber: z.string().max(60).nullable().optional(),
  title: z.string().min(1).max(200),
  description: z.string().max(4000).nullable().optional(),
  type: z.enum(['residential', 'commercial', 'bnb']),
  price: z.number().min(0),
  location: z.string().min(1).max(280),
  amenities: z.array(z.string()).default([]),
  images: z.array(z.string()).default([]),
  // The number MyBoma calls to verify the listing before it goes on the homepage.
  contactPhone: phoneSchema,
});

const propertyCreateBatchSchema = z
  .object({
    properties: z.array(propertyInputSchema).min(1).max(200),
    landlordId: z.string().uuid().optional(),
    platformId: z.string().uuid().nullable().optional(),
  })
  .strict();

const propertyUpdateSchema = propertyInputSchema
  .partial()
  .extend({
    status: z.enum(['available', 'rented', 'booked']).optional(),
    tenantId: z.string().max(320).nullable().optional(),
    price: z.number().min(0).optional(),
    // No defaults here: zod keeps `.default([])` through `.partial()`, so a status-only PATCH
    // used to overwrite the unit's photos and amenities with empty arrays.
    amenities: z.array(z.string()).optional(),
    images: z.array(z.string()).optional(),
    // Moving a unit to another owner is a platform-admin action (checked in the handler).
    landlordId: z.string().uuid().optional(),
  })
  .strict();

type ListingOwner = {uid: string; email?: string | null; displayName?: string | null; phone?: string | null};
type ListingRow = {title: string; location: string; unitNumber: string | null; images: string[]; contactPhone: string | null};

/** New or newly qualifying listings wait for the MyBoma team to verify them (listingPolicy.ts). */
const requestListingVerification = (owner: ListingOwner, listings: ListingRow[]) => {
  if (!listings.length || !owner.email) return;
  const name = owner.displayName?.trim() || owner.email;
  alertSupportOfNewListings({
    landlordName: name,
    landlordEmail: owner.email,
    landlordPhone: owner.phone,
    listings,
  });
  void sendEmail(buildListingSubmittedEmail({to: owner.email, name, listings, dashboardUrl: `${appBaseUrl}/?tab=properties`})).catch(
    (error) => console.error('[Listing] Verification notice failed:', error),
  );
};

const meetsListingRequirements = (p: {images: string[]; contactPhone: string | null}) =>
  p.images.length >= MIN_LISTING_PHOTOS && Boolean(p.contactPhone);

const caretakerAssignmentsSchema = z.object({propertyIds: z.array(z.string().uuid()).max(2000)}).strict();

const addManagerSchema = z.object({email: emailSchema, role: z.enum(['manager', 'co-owner']).default('manager')}).strict();

const assignTenantSchema = z
  .object({
    propertyId: z.string().uuid(),
    email: emailSchema,
    depositPaid: z.boolean().optional(),
    requireDeposit: z.boolean().optional(),
    billDepositWithFirstRent: z.boolean().optional(),
    depositAmount: z.number().min(0).max(50_000_000).optional(),
    prepaidMonths: z.number().int().min(0).max(24).optional(),
    paymentMethod: z.enum(['mpesa', 'cash', 'bank']).optional(),
    paymentReference: z.string().trim().max(160).optional(),
  })
  .strict();

const moveOutSettlementSchema = z
  .object({
    propertyId: z.string().uuid().optional(),
    deductions: z
      .array(
        z.object({
          id: z.string().max(64).optional(),
          category: z.enum(['damages', 'repairs', 'cleaning', 'utilities', 'unpaid_rent', 'other']),
          description: z.string().trim().min(1).max(240),
          amount: z.number().min(0).max(50_000_000),
        }),
      )
      .max(50)
      .default([]),
    refundStatus: z.enum(['pending', 'refunded']).default('pending'),
    refundMethod: z.enum(['mpesa', 'bank', 'cash']).nullable().optional(),
    refundReference: z.string().trim().max(160).nullable().optional(),
    moveOutNotes: z.string().trim().max(2000).nullable().optional(),
  })
  .strict();

const completeDepositRefundSchema = z
  .object({
    refundMethod: z.enum(['mpesa', 'bank', 'cash']),
    refundReference: z.string().trim().max(160).nullable().optional(),
  })
  .strict();

const tenantEmailParamSchema = z.object({email: emailSchema}).strict();

const expenseInputSchema = z
  .object({
    propertyId: z.string().uuid().nullable().optional(),
    category: z.string().min(1).max(80),
    description: z.string().min(1).max(500),
    amount: z.number().min(0),
    expenseDate: z.iso.date(),
    receiptUrl: mediaUrlSchema.nullable().optional(),
  })
  .strict();

const updateCaretakerReportSchema = z
  .object({
    status: z.enum(['open', 'acknowledged', 'resolved']),
    landlordNotes: z.string().trim().max(2000).nullable().optional(),
  })
  .strict();

export function registerLandlordRoutes(bffRouter: Router) {
  /**
   * Consolidates the landlord dashboard's old buildings + properties + maintenanceRequests
   * + rentPayments + bookings + expenses + invitations + notifications fetches (and their
   * seven Realtime channels) into one polled endpoint, plus the automatic rent-invoice sync
   * that used to run client-side (see server/rentInvoiceSync.ts).
   */
  bffRouter.get(
    '/landlord/dashboard',
    requireAuth,
    asyncHandler(async (req, res) => {
      await ensureAccountLifecycleColumns();
      const actor = toActor(req.profile!);
      const superAdmin = isSuperAdmin(actor);
      const hasAccountFilterParam = req.query.accountIds !== undefined;

      // Super admins may pass `?accountIds=uuid1,uuid2` to inspect one, multiple, or their
      // own accounts across Maintenance, Rent & Payments, Tenants, and Notifications.
      // Passing an empty filter returns empty collections instead of leaking unscoped data.
      let targetIds = [actor.id];
      let targetEmails = [actor.email.toLowerCase()];
      let superMultiScoped = false;

      if (superAdmin && hasAccountFilterParam) {
        superMultiScoped = true;
        targetIds = parseAccountIdsParam(req.query.accountIds);
        if (targetIds.length === 0) {
          res.json({
            buildings: [],
            properties: [],
            requests: [],
            payments: [],
            bookings: [],
            expenses: [],
            invitations: [],
            notifications: [],
            leases: [],
            registeredEmails: [],
            caretakers: [],
            caretakerReports: [],
          });
          return;
        }
        const selectedAccounts = await db.query.users.findMany({
          where: inArray(schema.users.uid, targetIds),
          columns: {uid: true, email: true},
        });
        targetIds = selectedAccounts.map((u) => u.uid);
        targetEmails = selectedAccounts.map((u) => u.email.toLowerCase());
        if (targetIds.length === 0) {
          res.json({
            buildings: [],
            properties: [],
            requests: [],
            payments: [],
            bookings: [],
            expenses: [],
            invitations: [],
            notifications: [],
            leases: [],
            registeredEmails: [],
            caretakers: [],
            caretakerReports: [],
          });
          return;
        }
      }

      if (!superMultiScoped && isAgencyAdmin(req.profile!)) {
        const managedLandlords = await db
          .select({uid: schema.users.uid, email: schema.users.email})
          .from(schema.users)
          .where(eq(schema.users.managedByAdminId, actor.id));
        if (managedLandlords.length > 0) {
          targetIds = [...new Set([...targetIds, ...managedLandlords.map((l) => l.uid)])];
        }
      }

      const {managedPropertyIds, managedBuildingIds} = await landlordReachMany(targetIds);
      const propertyReach = managedPropertyIds.length
        ? or(inArray(schema.properties.landlordId, targetIds), inArray(schema.properties.id, managedPropertyIds))
        : inArray(schema.properties.landlordId, targetIds);

      const buildings = await db
        .select()
        .from(schema.buildings)
        .where(
          managedBuildingIds.length
            ? or(inArray(schema.buildings.landlordId, targetIds), inArray(schema.buildings.id, managedBuildingIds))
            : inArray(schema.buildings.landlordId, targetIds),
        );

      const properties = await db.select().from(schema.properties).where(propertyReach);
      const propertyIds = properties.map((p) => p.id);

      const requests = propertyIds.length
        ? await db.query.maintenanceRequests.findMany({
            where: or(inArray(schema.maintenanceRequests.landlordId, targetIds), inArray(schema.maintenanceRequests.propertyId, propertyIds)),
            orderBy: desc(schema.maintenanceRequests.createdAt),
          })
        : await db.query.maintenanceRequests.findMany({
            where: inArray(schema.maintenanceRequests.landlordId, targetIds),
            orderBy: desc(schema.maintenanceRequests.createdAt),
          });

      const paymentsWhere = propertyIds.length
        ? or(inArray(schema.rentPayments.landlordId, targetIds), inArray(schema.rentPayments.propertyId, propertyIds))
        : inArray(schema.rentPayments.landlordId, targetIds);

      const rentPaymentRows = await db.query.rentPayments.findMany({where: paymentsWhere, orderBy: desc(schema.rentPayments.dueDate)});

      // Read-only: invoices are generated by the daily cron and POST /landlord/rent-invoices/sync,
      // never as a side effect of a GET. Independent reads run in parallel.
      const payments = rentPaymentRows.map((p) => ({...p, amount: Number(p.amount)}));

      const [bookings, expenses, invitations, notifications] = await Promise.all([
        db.query.bookings.findMany({
          where: propertyIds.length
            ? or(inArray(schema.bookings.landlordId, targetIds), inArray(schema.bookings.propertyId, propertyIds))
            : inArray(schema.bookings.landlordId, targetIds),
          orderBy: desc(schema.bookings.startDate),
          limit: 500,
        }),
        db.query.expenses.findMany({
          where: propertyIds.length
            ? or(inArray(schema.expenses.landlordId, targetIds), inArray(schema.expenses.propertyId, propertyIds))
            : inArray(schema.expenses.landlordId, targetIds),
          orderBy: desc(schema.expenses.expenseDate),
          limit: 1000,
        }),
        // White-label platform admins see their own platform's invitations; agency managers
        // and landlords strictly see invitations sent by themselves or their managed landlords.
        !superMultiScoped && actor.isAdmin && !actor.isSuperAdmin && actor.platformId
          ? db.query.invitations.findMany({
              where: eq(schema.invitations.platformId, actor.platformId),
              orderBy: desc(schema.invitations.createdAt),
            })
          : db.query.invitations.findMany({
              where: inArray(schema.invitations.landlordId, targetIds),
              orderBy: desc(schema.invitations.createdAt),
            }),
        targetEmails.length
          ? db.query.notifications.findMany({
              where: inArray(sql`lower(${schema.notifications.recipientEmail})`, targetEmails),
              orderBy: desc(schema.notifications.createdAt),
              limit: 200,
            })
          : Promise.resolve([]),
      ]);

      // Lease terms for the tenant list, recently ended move-out settlements, registered accounts, caretakers, and caretaker reports.
      const invitedEmails = invitations.map((i) => i.email.toLowerCase());
      const leaseColumns = {
        id: true,
        propertyId: true,
        tenantEmail: true,
        status: true,
        startDate: true,
        endDate: true,
        rentAmount: true,
        dueDay: true,
        depositAmount: true,
        depositStatus: true,
        depositPaidAt: true,
        depositPaymentMethod: true,
        depositPaymentReference: true,
        moveOutDeductions: true,
        depositDeductionsTotal: true,
        depositRefundAmount: true,
        depositBalanceOwed: true,
        depositRefundStatus: true,
        depositRefundMethod: true,
        depositRefundReference: true,
        depositRefundedAt: true,
        moveOutNotes: true,
        endedAt: true,
        escalationPercent: true,
        escalationIntervalMonths: true,
        nextEscalationDate: true,
      } as const;
      const [leases, endedLeases, invitedAccounts, caretakers, caretakerReportRows] = await Promise.all([
        propertyIds.length
          ? db.query.leases.findMany({
              where: and(inArray(schema.leases.propertyId, propertyIds), eq(schema.leases.status, 'active')),
              columns: leaseColumns,
            })
          : Promise.resolve([]),
        propertyIds.length
          ? db.query.leases.findMany({
              where: and(inArray(schema.leases.propertyId, propertyIds), eq(schema.leases.status, 'ended')),
              columns: leaseColumns,
              orderBy: desc(schema.leases.endedAt),
              limit: 40,
            })
          : Promise.resolve([]),
        invitedEmails.length
          ? db
              .select({email: schema.users.email})
              .from(schema.users)
              .where(inArray(sql`lower(${schema.users.email})`, invitedEmails))
          : Promise.resolve([] as {email: string}[]),
        db.query.users.findMany({
          where: and(inArray(schema.users.managedByAdminId, targetIds), eq(schema.users.role, 'caretaker')),
          columns: {
            uid: true,
            email: true,
            displayName: true,
            phone: true,
            avatarUrl: true,
            status: true,
            createdAt: true,
            managedByAdminId: true,
          },
          orderBy: desc(schema.users.createdAt),
        }),
        db.query.caretakerReports.findMany({
          where: inArray(schema.caretakerReports.landlordId, targetIds),
          orderBy: desc(schema.caretakerReports.createdAt),
          limit: 300,
        }),
      ]);
      const registeredEmails = invitedAccounts.map((u) => u.email.toLowerCase());
      const caretakerByUid = new Map(caretakers.map((c) => [c.uid, c]));
      const caretakerLinks = caretakers.length
        ? await db
            .select({userId: schema.propertyManagers.userId, propertyId: schema.propertyManagers.propertyId})
            .from(schema.propertyManagers)
            .where(and(inArray(schema.propertyManagers.userId, caretakers.map((c) => c.uid)), inArray(schema.propertyManagers.landlordId, targetIds)))
        : [];
      const normalizeLeaseRow = (l: (typeof leases)[number]) => ({
        ...l,
        rentAmount: Number(l.rentAmount),
        depositAmount: Number(l.depositAmount ?? 0),
        depositDeductionsTotal: Number(l.depositDeductionsTotal ?? 0),
        depositRefundAmount: Number(l.depositRefundAmount ?? 0),
        depositBalanceOwed: Number(l.depositBalanceOwed ?? 0),
        escalationPercent: Number(l.escalationPercent ?? 0),
      });

      // The public demo only shows Overview and Properties; the People and Finance &
      // operations pages are locked, so the data that only they use is never sent.
      const unlessDemo = <T,>(rows: T[]): T[] => (req.profile!.isDemo ? [] : rows);

      res.json({
        buildings,
        properties: properties.map((p) => ({
          ...p,
          price: Number(p.price),
          images: normalizeMediaArray(req, p.images),
        })),
        requests,
        payments: payments.map((p) => ({
          ...p,
          amount: Number(p.amount),
          amountPaid: Number(p.amountPaid ?? 0),
          invoiceType: p.invoiceType || 'rent',
          depositPortion: Number(p.depositPortion ?? 0),
          receiptUrl: p.receiptUrl ? normalizeStoredFileUrl(req, p.receiptUrl) : p.receiptUrl,
        })),
        bookings: unlessDemo(bookings),
        expenses: unlessDemo(expenses).map((e) => ({
          ...e,
          amount: Number(e.amount),
          receiptUrl: e.receiptUrl ? normalizeStoredFileUrl(req, e.receiptUrl) : e.receiptUrl,
        })),
        invitations: unlessDemo(invitations),
        notifications: unlessDemo(notifications),
        leases: unlessDemo(leases).map(normalizeLeaseRow),
        endedLeases: unlessDemo(endedLeases).map(normalizeLeaseRow),
        registeredEmails: unlessDemo(registeredEmails),
        caretakers: unlessDemo(caretakers).map((c) => ({
          ...c,
          avatarUrl: c.avatarUrl ? normalizeStoredFileUrl(req, c.avatarUrl) : null,
          // Empty means the caretaker covers all of the landlord's properties.
          assignedPropertyIds: caretakerLinks.filter((link) => link.userId === c.uid).map((link) => link.propertyId),
        })),
        caretakerReports: unlessDemo(caretakerReportRows).map((rep) => ({
          ...rep,
          images: normalizeMediaArray(req, rep.images),
          caretakerName: caretakerByUid.get(rep.caretakerId)?.displayName ?? null,
          caretakerEmail: caretakerByUid.get(rep.caretakerId)?.email ?? null,
          caretakerPhone: caretakerByUid.get(rep.caretakerId)?.phone ?? null,
        })),
      });
    }),
  );

  /** Landlords (and admins/superadmins) can resend a pending invitation they created. */
  bffRouter.post(
    '/landlord/invitations/resend',
    requireAuth,
    inviteResendLimiter,
    inviteSendLimiter,
    validateBody(z.object({email: emailSchema}).strict()),
    asyncHandler(async (req, res) => {
      const actor = toActor(req.profile!);
      const {email} = getValidatedBody<{email: string}>(req);
      const target = email.trim().toLowerCase();
      const invitation = await db.query.invitations.findFirst({where: sql`lower(${schema.invitations.email}) = ${target}`});
      if (!invitation) {
        res.status(404).json({error: 'No pending invitation found for that email.'});
        return;
      }
      const allowed =
        isSuperAdmin(actor) ||
        invitation.landlordId === actor.id ||
        (actor.isAdmin && actor.platformId && invitation.platformId === actor.platformId) ||
        (Boolean(invitation.landlordId) && isAgencyAdmin(req.profile!) && (await isAgencyManagerOfLandlord(actor, invitation.landlordId!)));
      if (!allowed) {
        res.status(403).json({error: 'You can only resend invitations you created.'});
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
          landlordId: previous?.landlordId ?? invitation.landlordId ?? actor.id,
          invitedBy: actor.id,
          invitedByName: req.profile!.displayName || 'MyBoma',
          displayName: previous?.displayName ?? invitation.displayName ?? null,
          phone: previous?.phone ?? invitation.phone ?? null,
          profile: previous?.profile ?? {},
        });
        await recordAudit(req.profile!, 'INVITE_RESENT', 'invitation', target);
        res.json({ok: true, expiresAt});
      } catch (err) {
        console.error('[Landlord Invite] Resend failed:', err);
        res.status(502).json({error: 'The email could not be sent. Try again shortly.'});
      }
    }),
  );

  /** Cancels a pending invitation created by this landlord (or any invite, for superadmin). */
  bffRouter.delete(
    '/landlord/invitations/:email',
    requireAuth,
    asyncHandler(async (req, res) => {
      const parsed = tenantEmailParamSchema.safeParse({email: req.params.email});
      if (!parsed.success) {
        res.status(400).json({error: 'Invalid email'});
        return;
      }
      const actor = toActor(req.profile!);
      const target = parsed.data.email.toLowerCase();
      const invitation = await db.query.invitations.findFirst({where: sql`lower(${schema.invitations.email}) = ${target}`});
      if (!invitation) {
        res.status(404).json({error: 'Invitation not found'});
        return;
      }
      const allowed =
        isSuperAdmin(actor) ||
        invitation.landlordId === actor.id ||
        (actor.isAdmin && actor.platformId && invitation.platformId === actor.platformId) ||
        (Boolean(invitation.landlordId) && isAgencyAdmin(req.profile!) && (await isAgencyManagerOfLandlord(actor, invitation.landlordId!)));
      if (!allowed) {
        res.status(403).json({error: 'You can only cancel invitations you created.'});
        return;
      }

      const ownerLandlordId = invitation.landlordId ?? actor.id;
      await revokeInvitesForEmail(target);
      await db.delete(schema.invitations).where(sql`lower(${schema.invitations.email}) = ${target}`);
      await db
        .update(schema.properties)
        .set({tenantId: null, status: 'available'})
        .where(and(sql`lower(${schema.properties.tenantId}) = ${target}`, eq(schema.properties.landlordId, ownerLandlordId)));
      await cancelOrCloseOpenInvoicesOnMoveOut(
        db,
        and(sql`lower(${schema.rentPayments.tenantId}) = ${target}`, eq(schema.rentPayments.landlordId, ownerLandlordId)),
        'invite_cancelled',
      );
      invalidatePublicListings();
      await endLeasesForTenant(target, undefined, ownerLandlordId);
      await recordAudit(req.profile!, 'INVITE_CANCELLED', 'invitation', target);
      res.json({deleted: true});
    }),
  );

  bffRouter.post(
    '/landlord/rent-invoices/sync',
    requireAuth,
    asyncHandler(async (req, res) => {
      const actor = toActor(req.profile!);
      const managedLandlords = isAgencyAdmin(req.profile!)
        ? (
            await db
              .select({uid: schema.users.uid})
              .from(schema.users)
              .where(eq(schema.users.managedByAdminId, actor.id))
          ).map((r) => r.uid)
        : [];
      const ownerIds = [actor.id, ...managedLandlords];
      const {managedPropertyIds} = await landlordReachMany(ownerIds);
      const properties = await db
        .select()
        .from(schema.properties)
        .where(
          managedPropertyIds.length
            ? or(inArray(schema.properties.landlordId, ownerIds), inArray(schema.properties.id, managedPropertyIds))
            : inArray(schema.properties.landlordId, ownerIds),
        );
      const propertyIds = properties.map((p) => p.id);
      const payments = propertyIds.length
        ? await db.query.rentPayments.findMany({where: inArray(schema.rentPayments.propertyId, propertyIds)})
        : [];
      const result = await syncAutomaticRentInvoices(properties as any, payments as any);
      res.json(result);
    }),
  );

  /** Landlords create buildings for themselves; an admin may pass an explicit landlordId
   * (and platformId) to create one on a managed landlord's behalf — mirrors AdminDashboard's
   * "add asset group" flow, which always specifies the target landlord. */
  bffRouter.post(
    '/landlord/buildings',
    requireAuth,
    validateBody(buildingCreateSchema),
    asyncHandler(async (req, res) => {
      const body = getValidatedBody<z.infer<typeof buildingCreateSchema>>(req);
      const owner = await resolveAssetOwner(req.profile!, body.landlordId);
      if ('error' in owner) {
        res.status(owner.status).json({error: owner.error});
        return;
      }
      const {landlordId, platformId} = owner;
      const {maxBuildings: bLimit} = await resolveLivePlanEntitlements(owner.owner);
      if (bLimit !== null) {
        const [{count}] = await db
          .select({count: sql<number>`count(*)::int`})
          .from(schema.buildings)
          .where(eq(schema.buildings.landlordId, landlordId));
        if (count >= bLimit) {
          res.status(402).json({
            error: `Your plan allows up to ${bLimit} ${bLimit === 1 ? 'building' : 'buildings'}. Upgrade to add more.`,
          });
          return;
        }
      }

      const [building] = await db
        .insert(schema.buildings)
        .values({
          name: body.name,
          address: body.address ?? null,
          latitude: body.latitude == null ? null : String(body.latitude),
          longitude: body.longitude == null ? null : String(body.longitude),
          landlordId,
          platformId,
        })
        .returning();
      res.status(201).json(building);
    }),
  );

  bffRouter.patch(
    '/landlord/buildings/:id',
    requireAuth,
    validateBody(buildingUpdateSchema),
    asyncHandler(async (req, res) => {
      const actor = toActor(req.profile!);
      const building = await db.query.buildings.findFirst({where: eq(schema.buildings.id, req.params.id)});
      if (!building) {
        res.status(404).json({error: 'Not found'});
        return;
      }
      if (!canAdministerBuilding(actor, building) && !(await isAgencyManagerOfLandlord(actor, building.landlordId))) {
        res.status(403).json({error: 'Forbidden'});
        return;
      }
      const body = getValidatedBody<z.infer<typeof buildingUpdateSchema>>(req);
      const {latitude, longitude, ...buildingFields} = body;
      const update = {
        ...buildingFields,
        ...(latitude === undefined ? {} : {latitude: latitude == null ? null : String(latitude)}),
        ...(longitude === undefined ? {} : {longitude: longitude == null ? null : String(longitude)}),
      };
      const [updated] = await db.update(schema.buildings).set(update).where(eq(schema.buildings.id, req.params.id)).returning();
      res.json(updated);
    }),
  );

  bffRouter.delete(
    '/landlord/buildings/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      const actor = toActor(req.profile!);
      const building = await db.query.buildings.findFirst({where: eq(schema.buildings.id, req.params.id)});
      if (!building) {
        res.status(404).json({error: 'Not found'});
        return;
      }
      if (!canAdministerBuilding(actor, building) && !(await isAgencyManagerOfLandlord(actor, building.landlordId))) {
        res.status(403).json({error: 'Forbidden'});
        return;
      }
      await db.delete(schema.buildings).where(eq(schema.buildings.id, req.params.id));
      res.json({deleted: true});
    }),
  );

  /** Landlords create properties for themselves; an admin may pass an explicit landlordId
   * (and platformId) to create on a managed landlord's behalf — mirrors AdminDashboard's
   * "add property"/"bulk add" flows, which always specify the target landlord. */
  bffRouter.post(
    '/landlord/properties',
    requireAuth,
    validateBody(propertyCreateBatchSchema),
    asyncHandler(async (req, res) => {
      const body = getValidatedBody<z.infer<typeof propertyCreateBatchSchema>>(req);
      const owner = await resolveAssetOwner(req.profile!, body.landlordId);
      if ('error' in owner) {
        res.status(owner.status).json({error: owner.error});
        return;
      }
      const {landlordId, platformId} = owner;

      // Plan unit limits, enforced server-side against live database subscription plans.
      const {maxListings: limit} = await resolveLivePlanEntitlements(owner.owner);
      if (limit !== null) {
        const [{count}] = await db
          .select({count: sql<number>`count(*)::int`})
          .from(schema.properties)
          .where(eq(schema.properties.landlordId, landlordId));
        if (count + body.properties.length > limit) {
          res.status(402).json({error: `Your plan allows up to ${limit} units. Add extra units or upgrade your plan in Settings → Plan & billing.`});
          return;
        }
      }

      // Units may only be placed in buildings that belong to the same landlord.
      const buildingIds = [...new Set(body.properties.map((p) => p.buildingId).filter((id): id is string => Boolean(id)))];
      if (buildingIds.length) {
        const owned = await db
          .select({id: schema.buildings.id})
          .from(schema.buildings)
          .where(and(inArray(schema.buildings.id, buildingIds), eq(schema.buildings.landlordId, landlordId)));
        if (owned.length !== buildingIds.length) {
          res.status(403).json({error: 'Building does not belong to this landlord'});
          return;
        }
      }

      const inserted = await db
        .insert(schema.properties)
        .values(
          body.properties.map((p) => ({
            ...p,
            landlordId,
            platformId,
            status: 'available' as const,
            price: String(p.price),
            contactPhone: p.contactPhone || owner.owner.phone || null,
            // The MyBoma team verifies listings; a super admin adding units has done so already.
            listingVerifiedAt: req.profile!.isSuperAdmin ? new Date() : null,
          })),
        )
        .returning();
      invalidatePublicListings();
      if (!req.profile!.isSuperAdmin) requestListingVerification(owner.owner, inserted);
      res.status(201).json(inserted);
    }),
  );

  bffRouter.patch(
    '/landlord/properties/:id',
    requireAuth,
    validateBody(propertyUpdateSchema),
    asyncHandler(async (req, res) => {
      const actor = toActor(req.profile!);
      const property = await db.query.properties.findFirst({where: eq(schema.properties.id, req.params.id)});
      if (!property) {
        res.status(404).json({error: 'Not found'});
        return;
      }
      if (!(await canManageProperty(actor, property))) {
        res.status(403).json({error: 'Forbidden'});
        return;
      }
      if (property.type === 'bnb') {
        res.status(400).json({
          error: 'Short-stay (BnB) units use nightly bookings instead of monthly tenant leases. Change the unit type to residential or commercial first.',
        });
        return;
      }

      const body = getValidatedBody<z.infer<typeof propertyUpdateSchema>>(req);
      if (req.coManagerAccess === 'staff' && staffChangesLease(property, body)) {
        res.status(403).json({error: 'Ask the owner to change rent or occupancy. Use tenant assignment for new tenants.', code: 'staff_restricted'});
        return;
      }
      if (req.coManagerAccess === 'staff') {
        // Never write back a stale protected value even when the form sent it unchanged.
        delete body.price;
        delete body.status;
        delete body.tenantId;
      }
      if (body.price !== undefined && Number(body.price) !== Number(property.price) && !(await canAdministerProperty(actor, property))) {
        res.status(403).json({error: 'Only the owner or a co-owner can change the rent'});
        return;
      }

      // Guard (HIGH-11): Never switch a unit across BnB <-> long-term while occupied or booked.
      if (
        body.type !== undefined &&
        (String(body.type) === 'bnb') !== (String(property.type) === 'bnb') &&
        (property.status === 'rented' || property.status === 'booked' || Boolean(property.tenantId))
      ) {
        res.status(409).json({
          error: 'Vacate the tenant or clear active bookings before switching between short-stay (BnB) and long-term rental.',
        });
        return;
      }

      const reassigning = body.landlordId !== undefined && body.landlordId !== property.landlordId;
      if (!reassigning) delete body.landlordId;
      if (reassigning) {
        const platformAdmin = actor.isAdmin && Boolean(actor.platformId) && actor.platformId === property.platformId;
        if (!actor.isSuperAdmin && !platformAdmin) {
          res.status(403).json({error: 'Only a platform admin can move a unit to another landlord.'});
          return;
        }
        const newOwner = await db.query.users.findFirst({
          where: eq(schema.users.uid, body.landlordId!),
          columns: {uid: true, role: true, platformId: true, isSuperAdmin: true},
        });
        if (!newOwner || (newOwner.role !== 'landlord' && newOwner.role !== 'admin')) {
          res.status(400).json({error: 'Choose a landlord or property manager account to assign this unit to.'});
          return;
        }
        // Security (HIGH-03): Platform admins can only reassign units to landlords in their own platform.
        if (!actor.isSuperAdmin && (newOwner.isSuperAdmin || newOwner.platformId !== property.platformId)) {
          res.status(403).json({error: 'Target landlord must belong to your platform.'});
          return;
        }
        // The current building belongs to the previous owner, so detach unless one of the new owner's is sent.
        if (body.buildingId === undefined) body.buildingId = null;
      }

      if (body.buildingId) {
        const building = await db.query.buildings.findFirst({
          where: and(eq(schema.buildings.id, body.buildingId), eq(schema.buildings.landlordId, body.landlordId ?? property.landlordId)),
          columns: {id: true},
        });
        if (!building) {
          res.status(403).json({error: 'Building does not belong to this landlord'});
          return;
        }
      }
      const [updated] = await db
        .update(schema.properties)
        .set({
          ...body,
          contactPhone: body.contactPhone === undefined ? undefined : body.contactPhone || null,
          tenantId: body.tenantId === undefined ? undefined : body.tenantId ? body.tenantId.trim().toLowerCase() : null,
          price: body.price !== undefined ? String(body.price) : undefined,
        })
        .where(eq(schema.properties.id, req.params.id))
        .returning();
      invalidatePublicListings();

      // An unverified listing that now has its photos and phone goes to the team for review.
      if (!updated.listingVerifiedAt && updated.status === 'available' && meetsListingRequirements(updated) && !meetsListingRequirements(property)) {
        const owner = await db.query.users.findFirst({
          where: eq(schema.users.uid, updated.landlordId),
          columns: {uid: true, email: true, displayName: true, phone: true},
        });
        if (owner) requestListingVerification(owner, [updated]);
      }

      if (reassigning) {
        // Unpaid invoices and the running lease follow the unit, so the new owner collects them.
        await db
          .update(schema.rentPayments)
          .set({landlordId: updated.landlordId})
          .where(and(eq(schema.rentPayments.propertyId, updated.id), ne(schema.rentPayments.status, 'paid')));
        await db
          .update(schema.leases)
          .set({landlordId: updated.landlordId})
          .where(and(eq(schema.leases.propertyId, updated.id), eq(schema.leases.status, 'active')));
        await recordAudit(req.profile!, 'PROPERTY_REASSIGNED', 'property', updated.id, {
          from: property.landlordId,
          to: updated.landlordId,
        });
      }

      if (body.tenantId !== undefined || body.status !== undefined) {
        if (updated.status === 'rented' && updated.tenantId) await startLease(updated, updated.tenantId);
        else if (!updated.tenantId || updated.status === 'available') await endLeaseForProperty(updated.id);
      }

      if (updated.status === 'rented' && updated.tenantId) {
        // Invoices always belong to the property's owner (never the manager/admin editing it),
        // because landlordId drives Stripe transfers and M-Pesa B2C payouts.
        const payments = await db.query.rentPayments.findMany({where: eq(schema.rentPayments.propertyId, updated.id)});
        await ensureRentInvoiceForProperty(updated as any, updated.tenantId, updated.landlordId, updated.platformId, payments as any);
      }

      res.json(updated);
    }),
  );

  bffRouter.delete(
    '/landlord/properties/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      const actor = toActor(req.profile!);
      const property = await db.query.properties.findFirst({where: eq(schema.properties.id, req.params.id)});
      if (!property) {
        res.status(404).json({error: 'Not found'});
        return;
      }
      if (!(await canAdministerProperty(actor, property))) {
        res.status(403).json({error: 'Only the owner or a co-owner can delete a unit'});
        return;
      }
      const [deleted] = await db.delete(schema.properties).where(and(
        eq(schema.properties.id, req.params.id),
        sql`${schema.properties.tenantId} IS NULL AND ${schema.properties.status} <> 'rented'`,
        sql`NOT EXISTS (SELECT 1 FROM ${schema.leases} WHERE ${schema.leases.propertyId} = ${schema.properties.id})`,
        sql`NOT EXISTS (SELECT 1 FROM ${schema.rentPayments} WHERE ${schema.rentPayments.propertyId} = ${schema.properties.id})`,
      )).returning({id: schema.properties.id});
      if (!deleted) {
        res.status(409).json({error: 'Units with tenants, leases or invoices must be retained for their records.'});
        return;
      }
      invalidatePublicListings();
      await recordAudit(req.profile!, 'PROPERTY_DELETE', 'property', property.id, {title: property.title});
      res.json({deleted: true});
    }),
  );

  /** Ports the add_property_manager Postgres RPC (supabase-setup.sql) — only the actual
   * landlord who owns the property may add managers to it, matching the RPC's own check. */
  bffRouter.post(
    '/landlord/properties/:id/managers',
    requireAuth,
    validateBody(addManagerSchema),
    asyncHandler(async (req, res) => {
      const actor = req.profile!;
      const body = getValidatedBody<z.infer<typeof addManagerSchema>>(req);
      const property = await db.query.properties.findFirst({where: eq(schema.properties.id, req.params.id)});
      if (!property) {
        res.status(404).json({error: 'Not found'});
        return;
      }
      if (property.landlordId !== actor.uid && !actor.isSuperAdmin) {
        res.status(403).json({error: 'You do not have permission to add managers to this property.'});
        return;
      }
      const targetUser = await db.query.users.findFirst({where: sql`lower(${schema.users.email}) = ${body.email.toLowerCase()}`});
      if (!targetUser) {
        res.status(404).json({error: 'No user found with that email address.'});
        return;
      }
      await db
        .insert(schema.propertyManagers)
        .values({propertyId: property.id, userId: targetUser.uid, landlordId: property.landlordId, role: body.role})
        .onConflictDoNothing();
      res.status(201).json({added: true});
    }),
  );

  bffRouter.post(
    '/landlord/tenants/assign',
    requireAuth,
    validateBody(assignTenantSchema),
    asyncHandler(async (req, res) => {
      await ensureAccountLifecycleColumns();
      const actor = toActor(req.profile!);
      const body = getValidatedBody<z.infer<typeof assignTenantSchema>>(req);
      const property = await db.query.properties.findFirst({where: eq(schema.properties.id, body.propertyId)});
      if (!property) {
        res.status(404).json({error: 'Not found'});
        return;
      }
      if (!(await canManageProperty(actor, property))) {
        res.status(403).json({error: 'Forbidden'});
        return;
      }
      if (property.type === 'bnb') {
        res.status(400).json({
          error: 'Short-stay (BnB) units use nightly bookings instead of monthly tenant leases. Change the unit type to residential or commercial first.',
        });
        return;
      }

      const tenantEmail = body.email.toLowerCase();
      const [updated] = await db
        .update(schema.properties)
        .set({tenantId: tenantEmail, status: 'rented'})
        .where(eq(schema.properties.id, body.propertyId))
        .returning();
      invalidatePublicListings();

      const hasDepositRequirement = Boolean(body.depositPaid || body.requireDeposit || body.billDepositWithFirstRent);
      const depositAmount = hasDepositRequirement
        ? (body.depositAmount !== undefined ? body.depositAmount : Number(updated.price || 0))
        : body.depositAmount;
      const depositStatus =
        body.depositPaid && (depositAmount ?? 0) > 0
          ? 'held'
          : !body.depositPaid && hasDepositRequirement && (depositAmount ?? 0) > 0
            ? 'unpaid'
            : 'none';
      const lease = await startLease(updated, tenantEmail, {
        depositAmount,
        depositStatus,
        depositPaymentMethod: body.depositPaid ? (body.paymentMethod ?? 'cash') : null,
        depositPaymentReference: body.depositPaid ? (body.paymentReference?.trim() || null) : null,
        depositPaidAt: body.depositPaid ? new Date() : null,
      });
      // A self-registered, verified account becomes a tenant now that it has a unit. The
      // lease and role update share the request transaction.
      await promoteVerifiedTenant(tenantEmail);

      const payments = await db.query.rentPayments.findMany({where: eq(schema.rentPayments.propertyId, updated.id)});
      const prepaidMonths = body.prepaidMonths ?? 0;
      let nextDueDate: string | null = null;
      let paidRecorded = 0;

      if (prepaidMonths > 0 || body.depositPaid || hasDepositRequirement) {
        const result = await recordInitialAssignmentInvoices(
          updated as any,
          tenantEmail,
          lease?.id ?? null,
          payments as any,
          {
            depositPaid: body.depositPaid,
            requireDeposit: body.requireDeposit,
            billDepositWithFirstRent: body.billDepositWithFirstRent,
            depositAmount,
            prepaidMonths,
            paymentMethod: body.paymentMethod,
            paymentReference: body.paymentReference,
          },
        );
        paidRecorded = result.paidCreated;
        nextDueDate = result.nextDueDate;
      } else {
        const resInv = await ensureRentInvoiceForProperty(
          updated as any,
          tenantEmail,
          updated.landlordId,
          updated.platformId,
          payments as any,
          true,
        );
        nextDueDate = resInv.created ? resInv.dueDate : null;
      }

      // Send a clear welcome / payment-status notification to the tenant so they know what's covered or due at move-in.
      if (prepaidMonths > 0 || body.depositPaid) {
        const parts: string[] = [];
        if (body.depositPaid) {
          parts.push(`security deposit${depositAmount ? ` (KES ${Math.round(depositAmount).toLocaleString('en-KE')})` : ''}`);
        }
        if (prepaidMonths > 0) {
          parts.push(`${prepaidMonths} ${prepaidMonths === 1 ? 'month' : 'months'} of rent`);
        }
        const nextDueLabel = nextDueDate
          ? new Date(`${nextDueDate}T00:00:00Z`).toLocaleDateString('en-KE', {
              day: 'numeric',
              month: 'short',
              year: 'numeric',
              timeZone: 'UTC',
            })
          : null;
        await insertNotification({
          recipientEmail: tenantEmail,
          platformId: updated.platformId ?? null,
          type: 'receipt',
          title: 'Move-in payment recorded',
          message: `Welcome to ${updated.title}! Your ${parts.join(' and ')} ${parts.length === 1 ? 'has' : 'have'} been recorded as paid.${nextDueLabel ? ` Your next rent invoice is due on ${nextDueLabel}.` : ''}`,
          propertyId: updated.id,
          read: false,
        }).catch(() => undefined);
      } else if (hasDepositRequirement && (depositAmount ?? 0) > 0) {
        const rentAmt = Number(updated.price || 0);
        const totalDue = rentAmt + Number(depositAmount || 0);
        await insertNotification({
          recipientEmail: tenantEmail,
          platformId: updated.platformId ?? null,
          type: 'payment',
          title: 'Move-in invoice ready',
          message: `Welcome to ${updated.title}! Your move-in total of KES ${Math.round(totalDue).toLocaleString('en-KE')} (KES ${Math.round(depositAmount || 0).toLocaleString('en-KE')} refundable security deposit + KES ${Math.round(rentAmt).toLocaleString('en-KE')} first month rent) is ready on your dashboard.`,
          propertyId: updated.id,
          read: false,
        }).catch(() => undefined);
      }

      res.json({assigned: true, property: updated, lease, paidRecorded, nextDueDate});
    }),
  );

  /** Full Kenyan move-out settlement: records itemized damage/repair/utility/arrears deductions
   * against the held security deposit, calculates refund due or balance owed, vacates unit(s),
   * cancels unpaid future invoices, and emails an official printable settlement statement. */
  bffRouter.post(
    '/landlord/tenants/:email/move-out',
    requireAuth,
    validateBody(moveOutSettlementSchema),
    asyncHandler(async (req, res) => {
      await ensureAccountLifecycleColumns();
      const parsed = tenantEmailParamSchema.safeParse({email: req.params.email});
      if (!parsed.success) {
        res.status(400).json({error: 'Invalid email'});
        return;
      }
      const actor = toActor(req.profile!);
      const body = getValidatedBody<z.infer<typeof moveOutSettlementSchema>>(req);
      const email = parsed.data.email.toLowerCase();

      // Find matching tenant properties the caller is allowed to manage.
      const candidateProperties = await db.query.properties.findMany({
        where: body.propertyId
          ? and(eq(schema.properties.id, body.propertyId), sql`lower(${schema.properties.tenantId}) = ${email}`)
          : sql`lower(${schema.properties.tenantId}) = ${email}`,
      });
      const managedProperties = [];
      for (const prop of candidateProperties) {
        if (await canManageProperty(actor, prop)) {
          managedProperties.push(prop);
        }
      }

      if (managedProperties.length === 0) {
        res.status(404).json({error: 'No assigned unit found for this tenant in your portfolio'});
        return;
      }

      const propertyIds = managedProperties.map((p) => p.id);
      const activeLeases = await db.query.leases.findMany({
        where: and(inArray(schema.leases.propertyId, propertyIds), eq(schema.leases.status, 'active')),
      });

      const deductions: MoveOutDeduction[] = body.deductions.map((d, idx) => ({
        id: d.id || `ded-${idx + 1}`,
        category: d.category,
        description: d.description,
        amount: d.amount,
      }));

      // Settle the primary active lease (and cleanly end any additional active leases).
      const primaryProperty = managedProperties[0];
      const primaryLease =
        activeLeases.find((l) => l.propertyId === primaryProperty.id) ?? activeLeases[0] ?? null;

      let settledResult: Awaited<ReturnType<typeof settleLeaseOnMoveOut>> = null;
      if (primaryLease) {
        settledResult = await settleLeaseOnMoveOut({
          leaseId: primaryLease.id,
          deductions,
          refundStatus: body.refundStatus,
          refundMethod: body.refundMethod ?? null,
          refundReference: body.refundReference ?? null,
          moveOutNotes: body.moveOutNotes ?? null,
        });
      }

      // Vacate the unit(s), cancel unpaid invoices, and end any remaining leases for this tenant.
      await db
        .update(schema.properties)
        .set({tenantId: null, status: 'available'})
        .where(inArray(schema.properties.id, propertyIds));
      await cancelOrCloseOpenInvoicesOnMoveOut(
        db,
        and(inArray(schema.rentPayments.propertyId, propertyIds), sql`lower(${schema.rentPayments.tenantId}) = ${email}`),
        'move_out_settled',
      );
      for (const prop of managedProperties) {
        await endLeaseForProperty(prop.id);
      }
      invalidatePublicListings();

      // Fetch landlord + tenant display names and email official Move-Out Settlement Statement.
      const [owner, tenantUser, inviteRow] = await Promise.all([
        db.query.users.findFirst({
          where: eq(schema.users.uid, primaryProperty.landlordId),
          columns: {uid: true, email: true, displayName: true},
        }),
        db.query.users.findFirst({
          where: sql`lower(${schema.users.email}) = ${email}`,
          columns: {displayName: true, email: true},
        }),
        db.query.invitations.findFirst({
          where: and(sql`lower(${schema.invitations.email}) = ${email}`, eq(schema.invitations.landlordId, primaryProperty.landlordId)),
          columns: {displayName: true},
        }),
      ]);

      const tenantName = tenantUser?.displayName || inviteRow?.displayName || email;
      if (settledResult && owner) {
        await notifyMoveOutSettlement({
          leaseId: settledResult.lease.id,
          propertyId: primaryProperty.id,
          propertyTitle: primaryProperty.title,
          propertyLocation: primaryProperty.location,
          platformId: primaryProperty.platformId ?? null,
          tenantEmail: email,
          tenantName,
          landlord: owner,
          deductions,
          summary: settledResult.summary,
          refundStatus: settledResult.effectiveRefundStatus,
          refundMethod: body.refundMethod ?? null,
          refundReference: body.refundReference ?? null,
          moveOutNotes: body.moveOutNotes ?? null,
        });
      }

      await recordAudit(req.profile!, 'TENANT_MOVE_OUT_SETTLED', 'lease', settledResult?.lease.id ?? primaryProperty.id, {
        tenantEmail: email,
        propertyId: primaryProperty.id,
        depositHeld: settledResult?.summary.depositHeld ?? 0,
        totalDeductions: settledResult?.summary.totalDeductions ?? 0,
        refundDue: settledResult?.summary.refundDue ?? 0,
        tenantOwes: settledResult?.summary.tenantOwes ?? 0,
        refundStatus: settledResult?.effectiveRefundStatus ?? 'settled',
      });

      res.json({
        movedOut: true,
        lease: settledResult?.lease ?? null,
        summary: settledResult?.summary ?? null,
        refundStatus: settledResult?.effectiveRefundStatus ?? 'settled',
      });
    }),
  );

  /** Marks a previously pending security deposit refund as disbursed and emails a receipt. */
  bffRouter.patch(
    '/landlord/leases/:leaseId/deposit-refund',
    requireAuth,
    validateBody(completeDepositRefundSchema),
    asyncHandler(async (req, res) => {
      await ensureAccountLifecycleColumns();
      const lease = await db.query.leases.findFirst({where: eq(schema.leases.id, req.params.leaseId)});
      if (!lease) {
        res.status(404).json({error: 'Lease not found'});
        return;
      }
      const property = await db.query.properties.findFirst({where: eq(schema.properties.id, lease.propertyId)});
      const actor = toActor(req.profile!);
      const canRefund =
        Boolean(property) &&
        ((await canAdministerProperty(actor, property!)) ||
          (isAgencyAdmin(req.profile!) && (await isAgencyManagerOfLandlord(actor, property!.landlordId))));
      if (!property || !canRefund) {
        res.status(403).json({error: 'Only the property owner, co-owner, or agency admin can disburse deposit refunds.'});
        return;
      }

      const body = getValidatedBody<z.infer<typeof completeDepositRefundSchema>>(req);
      const now = new Date();
      const [updated] = await db
        .update(schema.leases)
        .set({
          depositRefundStatus: 'refunded',
          depositRefundMethod: body.refundMethod,
          depositRefundReference: body.refundReference?.trim() || null,
          depositRefundedAt: now,
        })
        .where(and(eq(schema.leases.id, lease.id), eq(schema.leases.status, 'ended'),
          eq(schema.leases.depositRefundStatus, 'pending'), sql`${schema.leases.depositRefundAmount} > 0`))
        .returning();
      if (!updated) {
        res.status(409).json({error: 'This lease has no pending refund.'});
        return;
      }

      const [owner, tenantUser] = await Promise.all([
        db.query.users.findFirst({
          where: eq(schema.users.uid, property.landlordId),
          columns: {uid: true, email: true, displayName: true},
        }),
        db.query.users.findFirst({
          where: sql`lower(${schema.users.email}) = ${lease.tenantEmail.toLowerCase()}`,
          columns: {displayName: true},
        }),
      ]);

      if (owner && Number(lease.depositRefundAmount || 0) > 0) {
        await notifyDepositRefundCompleted({
          leaseId: lease.id,
          propertyId: property.id,
          propertyTitle: property.title,
          platformId: property.platformId ?? null,
          tenantEmail: lease.tenantEmail,
          tenantName: tenantUser?.displayName || lease.tenantEmail,
          landlord: owner,
          refundAmount: Number(lease.depositRefundAmount || 0),
          refundMethod: body.refundMethod,
          refundReference: body.refundReference ?? null,
        });
      }

      await recordAudit(req.profile!, 'DEPOSIT_REFUND_COMPLETED', 'lease', lease.id, {
        tenantEmail: lease.tenantEmail,
        refundAmount: Number(lease.depositRefundAmount || 0),
        refundMethod: body.refundMethod,
        refundReference: body.refundReference ?? null,
      });

      res.json({refunded: true, lease: updated});
    }),
  );

  /** Unassigns a tenant from every property matching this landlord's account and cancels
   * their unpaid invoices, without deleting the invitation (tenant registry entry). */
  bffRouter.post(
    '/landlord/tenants/:email/unassign',
    requireAuth,
    asyncHandler(async (req, res) => {
      const parsed = tenantEmailParamSchema.safeParse({email: req.params.email});
      if (!parsed.success) {
        res.status(400).json({error: 'Invalid email'});
        return;
      }
      const actor = req.profile!;
      const email = parsed.data.email.toLowerCase();
      const managedLandlords = isAgencyAdmin(actor)
        ? (
            await db
              .select({uid: schema.users.uid})
              .from(schema.users)
              .where(eq(schema.users.managedByAdminId, actor.uid))
          ).map((r) => r.uid)
        : [];
      const {managedPropertyIds} = await landlordReach(actor.uid);
      const ownerIds = [actor.uid, ...managedLandlords];
      const propScope = managedPropertyIds.length
        ? or(inArray(schema.properties.landlordId, ownerIds), inArray(schema.properties.id, managedPropertyIds))
        : inArray(schema.properties.landlordId, ownerIds);

      const affectedProps = await db
        .select({id: schema.properties.id, landlordId: schema.properties.landlordId})
        .from(schema.properties)
        .where(and(sql`lower(${schema.properties.tenantId}) = ${email}`, propScope));
      const affectedIds = affectedProps.map((p) => p.id);

      if (affectedIds.length > 0) {
        await db
          .update(schema.properties)
          .set({tenantId: null, status: 'available'})
          .where(inArray(schema.properties.id, affectedIds));
        await cancelOrCloseOpenInvoicesOnMoveOut(
          db,
          and(sql`lower(${schema.rentPayments.tenantId}) = ${email}`, inArray(schema.rentPayments.propertyId, affectedIds)),
          'tenant_unassigned',
        );
        for (const ownerId of new Set(affectedProps.map((p) => p.landlordId))) {
          await endLeasesForTenant(email, undefined, ownerId);
        }
      } else {
        await cancelOrCloseOpenInvoicesOnMoveOut(
          db,
          and(sql`lower(${schema.rentPayments.tenantId}) = ${email}`, inArray(schema.rentPayments.landlordId, ownerIds)),
          'tenant_unassigned',
        );
        for (const ownerId of ownerIds) {
          await endLeasesForTenant(email, undefined, ownerId);
        }
      }

      invalidatePublicListings();
      res.json({unassigned: true});
    }),
  );

  bffRouter.delete(
    '/landlord/tenants/:email',
    requireAuth,
    asyncHandler(async (req, res) => {
      const parsed = tenantEmailParamSchema.safeParse({email: req.params.email});
      if (!parsed.success) {
        res.status(400).json({error: 'Invalid email'});
        return;
      }
      const actor = req.profile!;
      const email = parsed.data.email.toLowerCase();
      const managedLandlords = isAgencyAdmin(actor)
        ? (
            await db
              .select({uid: schema.users.uid})
              .from(schema.users)
              .where(eq(schema.users.managedByAdminId, actor.uid))
          ).map((r) => r.uid)
        : [];
      const ownerIds = [actor.uid, ...managedLandlords];

      await db.delete(schema.invitations).where(and(sql`lower(${schema.invitations.email}) = ${email}`, inArray(schema.invitations.landlordId, ownerIds)));
      const affectedProps = await db
        .select({id: schema.properties.id, landlordId: schema.properties.landlordId})
        .from(schema.properties)
        .where(and(sql`lower(${schema.properties.tenantId}) = ${email}`, inArray(schema.properties.landlordId, ownerIds)));
      if (affectedProps.length > 0) {
        const affectedIds = affectedProps.map((p) => p.id);
        await db
          .update(schema.properties)
          .set({tenantId: null, status: 'available'})
          .where(inArray(schema.properties.id, affectedIds));
        await cancelOrCloseOpenInvoicesOnMoveOut(
          db,
          and(sql`lower(${schema.rentPayments.tenantId}) = ${email}`, inArray(schema.rentPayments.propertyId, affectedIds)),
          'tenant_removed',
        );
      } else {
        await cancelOrCloseOpenInvoicesOnMoveOut(
          db,
          and(sql`lower(${schema.rentPayments.tenantId}) = ${email}`, inArray(schema.rentPayments.landlordId, ownerIds)),
          'tenant_removed',
        );
      }

      invalidatePublicListings();
      for (const ownerId of ownerIds) {
        await endLeasesForTenant(email, undefined, ownerId);
      }
      res.json({deleted: true});
    }),
  );

  bffRouter.patch(
    '/landlord/maintenance-requests/:id',
    requireAuth,
    validateBody(
      z
        .object({
          status: z.enum(['pending', 'in-progress', 'resolved']),
          resolutionNotes: z.string().trim().max(2000).nullable().optional(),
        })
        .strict(),
    ),
    asyncHandler(async (req, res) => {
      const actor = toActor(req.profile!);
      const request = await db.query.maintenanceRequests.findFirst({where: eq(schema.maintenanceRequests.id, req.params.id)});
      if (!request) {
        res.status(404).json({error: 'Not found'});
        return;
      }
      if (!(await canUpdateMaintenanceRequest(actor, request))) {
        res.status(403).json({error: 'Forbidden'});
        return;
      }
      // The maintenance hub is controlled by the unit owner's live subscription plan.
      if (!actor.isAdmin && !actor.isSuperAdmin && actor.role !== 'caretaker') {
        const owner = await db.query.users.findFirst({where: eq(schema.users.uid, request.landlordId)});
        const entitlements = owner ? await resolveLivePlanEntitlements(owner) : null;
        if (!entitlements?.maintenanceHub && !(owner && (owner.isAdmin || owner.isSuperAdmin))) {
          res.status(402).json({error: 'The maintenance hub is not included in your current plan. Upgrade to unlock it.'});
          return;
        }
      }
      const {status, resolutionNotes} = getValidatedBody<{
        status: 'pending' | 'in-progress' | 'resolved';
        resolutionNotes?: string | null;
      }>(req);
      const [updated] = await db
        .update(schema.maintenanceRequests)
        .set({
          status,
          ...(resolutionNotes !== undefined ? {resolutionNotes} : {}),
          updatedById: actor.id,
          updatedAt: new Date(),
        })
        .where(eq(schema.maintenanceRequests.id, req.params.id))
        .returning();
      if (updated && request.status !== status) {
        const tenant = await db.query.users.findFirst({where: eq(schema.users.uid, request.tenantId), columns: {email: true}});
        if (tenant) await insertNotification({
          recipientEmail: tenant.email, platformId: request.platformId, type: 'maintenance',
          title: `Repair updated: ${request.title}`, message: `Your repair is now ${status}.${resolutionNotes ? ' ' + resolutionNotes : ''}`,
          propertyId: request.propertyId, read: false,
        });
      }
      res.json(updated);
    }),
  );

  /** Landlord reviews, acknowledges, or resolves a report filed by one of their caretakers. */
  bffRouter.patch(
    '/landlord/caretaker-reports/:id',
    requireAuth,
    validateBody(updateCaretakerReportSchema),
    asyncHandler(async (req, res) => {
      const actor = toActor(req.profile!);
      const report = await db.query.caretakerReports.findFirst({
        where: eq(schema.caretakerReports.id, req.params.id),
      });
      if (!report) {
        res.status(404).json({error: 'Caretaker report not found'});
        return;
      }
      const canUpdateReport =
        canUpdateCaretakerReport(actor, report) ||
        (isAgencyAdmin(req.profile!) && (await isAgencyManagerOfLandlord(actor, report.landlordId)));
      if (!canUpdateReport) {
        res.status(403).json({error: 'Forbidden'});
        return;
      }

      const body = getValidatedBody<z.infer<typeof updateCaretakerReportSchema>>(req);
      const [updated] = await db
        .update(schema.caretakerReports)
        .set({
          status: body.status,
          ...(body.landlordNotes !== undefined ? {landlordNotes: body.landlordNotes} : {}),
          updatedAt: new Date(),
        })
        .where(eq(schema.caretakerReports.id, req.params.id))
        .returning();

      const caretaker = await db.query.users.findFirst({
        where: eq(schema.users.uid, report.caretakerId),
        columns: {email: true},
      });
      if (caretaker?.email) {
        const noteText = body.landlordNotes ? ` Note: "${body.landlordNotes}"` : '';
        await insertNotification({
          recipientEmail: caretaker.email.toLowerCase(),
          platformId: report.platformId,
          type: 'caretaker_report',
          title: `Report ${body.status}: ${report.title}`,
          message: `${req.profile!.displayName || 'Your landlord'} marked your report "${report.title}" as ${body.status}.${noteText}`,
          propertyId: report.propertyId,
          read: false,
        }).catch(() => undefined);
      }

      await recordAudit(req.profile!, 'CARETAKER_REPORT_UPDATE', 'caretaker_report', updated.id, {status: body.status});
      res.json({...updated, images: normalizeMediaArray(req, updated.images)});
    }),
  );

  /** Landlord changes which buildings/units a caretaker covers (empty list = all properties). */
  bffRouter.put(
    '/landlord/caretakers/:uid/assignments',
    requireAuth,
    validateBody(caretakerAssignmentsSchema),
    asyncHandler(async (req, res) => {
      const actor = toActor(req.profile!);
      const targetUid = req.params.uid;
      const caretaker = await db.query.users.findFirst({
        where: eq(schema.users.uid, targetUid),
        columns: {uid: true, role: true, managedByAdminId: true},
      });
      if (!caretaker || caretaker.role !== 'caretaker' || !caretaker.managedByAdminId) {
        res.status(404).json({error: 'Caretaker not found'});
        return;
      }
      const canChangeCaretaker =
        isSuperAdmin(actor) ||
        caretaker.managedByAdminId === actor.id ||
        (isAgencyAdmin(req.profile!) && (await isAgencyManagerOfLandlord(actor, caretaker.managedByAdminId)));
      if (!canChangeCaretaker) {
        res.status(403).json({error: 'You can only change caretakers on your own team.'});
        return;
      }
      const landlordId = caretaker.managedByAdminId;
      const {propertyIds} = getValidatedBody<z.infer<typeof caretakerAssignmentsSchema>>(req);
      const owned = propertyIds.length
        ? await db
            .select({id: schema.properties.id})
            .from(schema.properties)
            .where(and(eq(schema.properties.landlordId, landlordId), inArray(schema.properties.id, propertyIds)))
        : [];
      if (owned.length !== new Set(propertyIds).size) {
        res.status(400).json({error: 'Some of those units are not yours.'});
        return;
      }

      await withSystemAccess(() =>
        db.transaction(async (tx) => {
          await tx
            .delete(schema.propertyManagers)
            .where(and(eq(schema.propertyManagers.userId, targetUid), eq(schema.propertyManagers.landlordId, landlordId)));
          if (owned.length) {
            await tx
              .insert(schema.propertyManagers)
              .values(owned.map((row) => ({propertyId: row.id, userId: targetUid, landlordId, role: 'manager' as const})))
              .onConflictDoNothing();
          }
        }),
      );
      await recordAudit(req.profile!, 'CARETAKER_ASSIGNMENTS_UPDATED', 'user', targetUid, {units: owned.length});
      res.json({assignedPropertyIds: owned.map((row) => row.id)});
    }),
  );

  /** Landlord removes a caretaker account from their team (revokes caretaker link + manager assignments). */
  bffRouter.delete(
    '/landlord/caretakers/:uid',
    requireAuth,
    asyncHandler(async (req, res) => {
      const actor = toActor(req.profile!);
      const targetUid = req.params.uid;
      const caretaker = await db.query.users.findFirst({
        where: eq(schema.users.uid, targetUid),
        columns: {uid: true, email: true, role: true, managedByAdminId: true},
      });
      if (!caretaker || caretaker.role !== 'caretaker') {
        res.status(404).json({error: 'Caretaker not found'});
        return;
      }
      const canRemoveCaretaker =
        isSuperAdmin(actor) ||
        caretaker.managedByAdminId === actor.id ||
        (Boolean(caretaker.managedByAdminId) && isAgencyAdmin(req.profile!) && (await isAgencyManagerOfLandlord(actor, caretaker.managedByAdminId!)));
      if (!canRemoveCaretaker) {
        res.status(403).json({error: 'You can only remove caretakers on your own team.'});
        return;
      }

      await withSystemAccess(() =>
        db.transaction(async (tx) => {
          await tx
            .delete(schema.propertyManagers)
            .where(and(eq(schema.propertyManagers.userId, targetUid), eq(schema.propertyManagers.landlordId, caretaker.managedByAdminId ?? actor.id)));
          await tx
            .update(schema.users)
            .set({managedByAdminId: null, status: 'suspended'})
            .where(eq(schema.users.uid, targetUid));
          await tx
            .delete(schema.invitations)
            .where(and(sql`lower(${schema.invitations.email}) = ${caretaker.email.toLowerCase()}`, eq(schema.invitations.role, 'caretaker')));
        }),
      );
      await recordAudit(req.profile!, 'CARETAKER_REMOVED', 'user', targetUid, {email: caretaker.email});
      res.json({removed: true});
    }),
  );

  bffRouter.post(
    '/landlord/expenses',
    requireAuth,
    validateBody(expenseInputSchema),
    asyncHandler(async (req, res) => {
      const body = getValidatedBody<z.infer<typeof expenseInputSchema>>(req);
      const actor = req.profile!;
      let targetLandlordId = actor.uid;
      let targetPlatformId = actor.platformId ?? null;
      if (body.propertyId) {
        const property = await db.query.properties.findFirst({where: eq(schema.properties.id, body.propertyId)});
        if (!property || !(await canManageProperty(toActor(actor), property))) {
          res.status(403).json({error: 'You can only record expenses against your own units'});
          return;
        }
        // Attribute property expenses to the unit's actual owner so Agency statements are accurate (HIGH-10).
        targetLandlordId = property.landlordId;
        targetPlatformId = property.platformId ?? targetPlatformId;
      }
      const [expense] = await db
        .insert(schema.expenses)
        .values({...body, amount: String(body.amount), landlordId: targetLandlordId, platformId: targetPlatformId})
        .returning();
      res.status(201).json(expense);
    }),
  );
}
