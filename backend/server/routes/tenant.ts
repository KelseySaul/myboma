import {desc, eq, or, sql} from 'drizzle-orm';
import {type Router} from 'express';
import {z} from 'zod';
import {db, schema} from '../../db/client.ts';
import {canCreateMaintenanceRequest} from '../../db/authz.ts';
import {toActor, type UserProfileRecord} from '../types.ts';
import {normalizeMediaArray, normalizeStoredFileUrl} from '../http/fileUrls.ts';
import {asyncHandler, getValidatedBody, hasActiveSubscription, requireAuth, validateBody} from '../http/middleware.ts';
import {insertNotification} from '../services/notify.ts';
import {resolveLivePlanEntitlements} from '../services/subscriptionPlans.ts';
import {ensureAccountLifecycleColumns} from '../services/accountLifecycleSchema.ts';
import {getLandlordMpesaStatus} from '../services/landlordMpesa.ts';

const createMaintenanceRequestSchema = z
  .object({
    propertyId: z.string().uuid(),
    landlordId: z.string().uuid(),
    title: z.string().min(1).max(160),
    description: z.string().min(1).max(2000),
    priority: z.enum(['low', 'medium', 'high', 'urgent']),
  })
  .strict();

export function registerTenantRoutes(bffRouter: Router) {
  /**
   * Consolidates the tenant dashboard's old property + landlord + maintenanceRequests +
   * rentPayments + notifications fetches (and their four Realtime channels) into one
   * polled endpoint. tenantId columns historically hold either the tenant's email or uid
   * (see db/authz.ts), so both are matched, exactly like the old tenantRentOrFilter.
   */
  bffRouter.get(
    '/tenant/dashboard',
    requireAuth,
    asyncHandler(async (req, res) => {
      await ensureAccountLifecycleColumns();
      const uid = req.profile!.uid;
      const email = req.profile!.email.toLowerCase();
      const tenantMatch = (column: typeof schema.properties.tenantId | typeof schema.rentPayments.tenantId) =>
        or(sql`lower(${column}) = ${email}`, eq(column, uid));

      // A tenant can rent more than one unit; return all of them (newest first) and keep
      // `property` as the primary one so existing clients keep working deterministically.
      const tenantProperties = await db.query.properties.findMany({
        where: or(sql`lower(${schema.properties.tenantId}) = ${email}`, eq(schema.properties.tenantId, uid)),
        orderBy: desc(schema.properties.createdAt),
      });
      const property = tenantProperties[0] ?? null;

      let landlord = null;
      if (property) {
        const landlordColumns = {
          uid: true,
          displayName: true,
          email: true,
          phone: true,
          bankName: true,
          bankAccountNumber: true,
          bankAccountName: true,
          rentRecipientId: true,
          rentPayoutMethod: true,
          cashPayoutNotes: true,
          mpesaSettlementPhone: true,
          mpesaAccountType: true,
          mpesaPaybillNumber: true,
          mpesaPaybillAccount: true,
          mpesaTillNumber: true,
          rentOnlineCheckoutEnabled: true,
        } as const;
        const landlordRow = await db.query.users.findFirst({
          where: eq(schema.users.uid, property.landlordId),
          columns: landlordColumns,
        });
        if (landlordRow?.rentRecipientId && landlordRow.rentRecipientId !== landlordRow.uid) {
          landlord = (await db.query.users.findFirst({
            where: eq(schema.users.uid, landlordRow.rentRecipientId),
            columns: landlordColumns,
          })) ?? landlordRow;
        } else {
          landlord = landlordRow ?? null;
        }
      }

      if (landlord) {
        const stkCredentials = await getLandlordMpesaStatus(landlord.uid).catch(() => ({configured: false}));
        landlord = {
          ...landlord,
          paybillMatching: Boolean(stkCredentials.configured && 'paybillMatchingSince' in stkCredentials && stkCredentials.paybillMatchingSince),
          rentOnlineCheckoutEnabled: process.env.RENT_PLATFORM_CHECKOUT_ENABLED === 'true' && landlord.rentOnlineCheckoutEnabled,
          mpesaStkEnabled:
            stkCredentials.configured &&
            landlord.rentPayoutMethod === 'mpesa' &&
            ((landlord.mpesaAccountType === 'till' && Boolean(landlord.mpesaTillNumber)) ||
              (landlord.mpesaAccountType === 'paybill' && Boolean(landlord.mpesaPaybillNumber))),
        };
      }

      const requests = await db.query.maintenanceRequests.findMany({where: eq(schema.maintenanceRequests.tenantId, uid)});

      const payments = await db.query.rentPayments.findMany({
        where: tenantMatch(schema.rentPayments.tenantId),
        orderBy: desc(schema.rentPayments.dueDate),
      });

      const notifications = await db.query.notifications.findMany({
        where: sql`lower(${schema.notifications.recipientEmail}) = ${email}`,
        orderBy: desc(schema.notifications.createdAt),
      });

      const leases = await db.query.leases.findMany({
        where: or(eq(schema.leases.tenantUserId, uid), sql`lower(${schema.leases.tenantEmail}) = ${email}`),
        orderBy: desc(schema.leases.startDate),
      });

      // Repairs are controlled by the unit owner's live plan; platform admins always have them.
      let repairsEnabled = false;
      if (property) {
        const owner = await db.query.users.findFirst({where: eq(schema.users.uid, property.landlordId)});
        if (owner) {
          const entitlements = await resolveLivePlanEntitlements(owner);
          repairsEnabled = Boolean(owner.isAdmin || owner.isSuperAdmin || entitlements.maintenanceHub);
        }
      }

      const normalizedProperties = tenantProperties.map((p) => ({
        ...p,
        price: Number(p.price),
        images: normalizeMediaArray(req, p.images),
      }));
      const normalizedPayments = payments.map((p) => ({
        ...p,
        amount: Number(p.amount),
        amountPaid: Number(p.amountPaid ?? 0),
        invoiceType: p.invoiceType || 'rent',
        depositPortion: Number(p.depositPortion ?? 0),
        receiptUrl: p.receiptUrl ? normalizeStoredFileUrl(req, p.receiptUrl) : p.receiptUrl,
      }));
      const normalizedLeases = leases.map((l) => ({
        ...l,
        rentAmount: Number(l.rentAmount),
        depositAmount: Number(l.depositAmount ?? 0),
        depositDeductionsTotal: Number(l.depositDeductionsTotal ?? 0),
        depositRefundAmount: Number(l.depositRefundAmount ?? 0),
        depositBalanceOwed: Number(l.depositBalanceOwed ?? 0),
      }));

      res.json({
        property: normalizedProperties[0] ?? null,
        properties: normalizedProperties,
        leases: normalizedLeases,
        landlord,
        requests,
        payments: normalizedPayments,
        notifications,
        repairsEnabled,
      });
    }),
  );

  bffRouter.post(
    '/tenant/maintenance-requests',
    requireAuth,
    validateBody(createMaintenanceRequestSchema),
    asyncHandler(async (req, res) => {
      const body = getValidatedBody<z.infer<typeof createMaintenanceRequestSchema>>(req);
      const actor = toActor(req.profile!);

      if (!canCreateMaintenanceRequest(actor, actor.id)) {
        res.status(403).json({error: 'Forbidden'});
        return;
      }

      // The request must be for the unit the caller actually rents; landlord and platform
      // come from the property row, never from the client.
      const property = await db.query.properties.findFirst({
        where: eq(schema.properties.id, body.propertyId),
        columns: {id: true, landlordId: true, platformId: true, tenantId: true},
      });
      const tenantRef = String(property?.tenantId ?? '').toLowerCase();
      if (!property || (tenantRef !== actor.email.toLowerCase() && tenantRef !== actor.id.toLowerCase())) {
        res.status(403).json({error: 'You can only file maintenance requests for your own unit'});
        return;
      }

      // Enforce landlord's live maintenanceHub subscription gate server-side
      const owner = await db.query.users.findFirst({where: eq(schema.users.uid, property.landlordId)});
      if (owner && !owner.isAdmin && !owner.isSuperAdmin) {
        const entitlements = await resolveLivePlanEntitlements(owner);
        if (!entitlements.maintenanceHub) {
          res.status(402).json({error: 'Online repair tracking is not enabled on your landlord’s current plan.'});
          return;
        }
      }

      const [request] = await db
        .insert(schema.maintenanceRequests)
        .values({
          tenantId: actor.id,
          propertyId: property.id,
          landlordId: property.landlordId,
          platformId: property.platformId,
          title: body.title,
          description: body.description,
          priority: body.priority,
          status: 'pending',
        })
        .returning();

      // Alert landlord and any caretakers assigned to this landlord via push + in-app notification.
      const [landlordUser, caretakers] = await Promise.all([
        db.query.users.findFirst({where: eq(schema.users.uid, property.landlordId), columns: {email: true}}),
        db.query.users.findMany({
          where: eq(schema.users.managedByAdminId, property.landlordId),
          columns: {email: true, role: true, status: true},
        }),
      ]);
      const recipientEmails = new Set<string>();
      if (landlordUser?.email) recipientEmails.add(landlordUser.email.toLowerCase());
      for (const ct of caretakers) {
        if (ct.role === 'caretaker' && ct.status === 'active') {
          recipientEmails.add(ct.email.toLowerCase());
        }
      }
      await Promise.allSettled(
        [...recipientEmails].map((recipientEmail) =>
          insertNotification({
            recipientEmail,
            platformId: property.platformId,
            type: 'maintenance',
            title: `New ${body.priority} repair request: ${body.title}`,
            message: `${req.profile!.displayName || req.profile!.email} reported: ${body.description.slice(0, 180)}`,
            propertyId: property.id,
            read: false,
          }),
        ),
      );

      res.status(201).json(request);
    }),
  );
}
