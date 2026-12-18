import {and, eq, inArray, or, sql} from 'drizzle-orm';
import {type RequestHandler, type Router} from 'express';
import multer from 'multer';
import {fromNodeHeaders} from 'better-auth/node';
import {z} from 'zod';
import {auth} from '../auth.ts';
import {db, schema} from '../../db/client.ts';
import {withSystemAccess} from '../../db/requestContext.ts';
import {ACCOUNT_DELETION_GRACE_DAYS} from '../../../shared/accountLifecycle.ts';
import {appBaseUrl} from '../http/config.ts';
import {invalidatePublicListings} from '../http/cache.ts';
import {canReadPlatformBranding, canUpdateNotification} from '../../db/authz.ts';
import {
  handleDeleteUser,
  handleProvisionUser,
  handleSuspendUser,
  provisionUserSchema,
  suspendUserSchema,
} from '../adminHandlers.ts';
import {handleSendBulkRentReminders, handleSendRentReminder} from '../notificationHandlers.ts';
import {buildObjectKey, uploadObject} from '../storage.ts';
import {toActor} from '../types.ts';
import {normalizeStoredFileUrl} from '../http/fileUrls.ts';
import {
  ACCOUNT_RESTORE_PATH,
  asyncHandler,
  getValidatedBody,
  isAgencyAdmin,
  recordAudit,
  reminderLimiter,
  requireAdmin,
  requireAuth,
  inviteSendLimiter,
  uploadLimiter,
  paymentLimiter,
  validateBody,
} from '../http/middleware.ts';
import {mediaUrlSchema, uuidSchema} from '../http/schemas.ts';
import {streamStoredObject} from '../services/files.ts';
import {ImageRejectedError, imageKindForSubpath, MAX_UPLOAD_BYTES, toWebp} from '../services/images.ts';
import {isScanRequired, scanBuffer} from '../services/malwareScan.ts';
import {insertNotification, sendEmail} from '../services/notify.ts';
import {ensureAccountLifecycleColumns} from '../services/accountLifecycleSchema.ts';
import {
  deleteLandlordMpesaCredentials,
  getDarajaAccessToken,
  getLandlordMpesaStatus,
  saveLandlordMpesaCredentials,
} from '../services/landlordMpesa.ts';
import {hasLivePlanPerk} from '../services/subscriptionPlans.ts';
import {
  activateEligibleCoManagerInvites,
  listActiveCoManagedAccounts,
  listPendingCoManagerInvitesForEmail,
  userHasOwnPortfolio,
} from '../coManagerService.ts';

/** Turning on M-Pesa prompts / online checkout is a Pro perk; keys already saved keep working. */
const MPESA_AUTO_MATCH_LOCKED = {
  error: 'M-Pesa prompts and automatic Paybill matching come with the Pro plan. Upgrade in Settings, Plan & billing.',
  code: 'plan_upgrade_required',
  perk: 'mpesaAutoMatch',
} as const;

// Photos are re-encoded to WebP on the server (services/images.ts), so the stored file is
// small no matter what the phone sends.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {fileSize: MAX_UPLOAD_BYTES, files: 1},
});

/** multer's own errors (e.g. file too large) become clean 413/400 JSON responses. */
const singleUpload: RequestHandler = (req, res, next) => {
  upload.single('file')(req, res, (err: unknown) => {
    if (err instanceof multer.MulterError) {
      const tooLarge = err.code === 'LIMIT_FILE_SIZE';
      res.status(tooLarge ? 413 : 400).json({
        error: tooLarge ? `Images must be smaller than ${MAX_UPLOAD_BYTES / (1024 * 1024)} MB.` : 'Upload one image at a time.',
      });
      return;
    }
    next(err);
  });
};

const sanitizeUploadSubpath = (value: unknown) => {
  if (typeof value !== 'string') return undefined;
  const segments = value
    .split('/')
    .map((segment) => segment.replace(/[^a-zA-Z0-9_-]/g, ''))
    .filter(Boolean);
  return segments.length ? segments.slice(0, 4).join('/') : undefined;
};

/**
 * Self-service profile update, shared by every role's "edit profile" form. Deliberately
 * excludes role/isAdmin/isSuperAdmin/email/platformId — canWriteUser (db/authz.ts) would
 * reject a self-escalation attempt anyway, but this schema keeps such fields from ever
 * reaching that check in the first place.
 */
/** Typing DELETE in Settings is the confirmation; there is no password for Google sign-ins. */
const accountDeletionSchema = z.object({confirm: z.literal('DELETE')}).strict();

const selfProfileUpdateSchema = z
  .object({
    displayName: z.string().min(1).max(120).optional(),
    phone: z.string().max(20).nullable().optional(),
    address: z.string().max(280).nullable().optional(),
    avatarUrl: mediaUrlSchema.nullable().optional(),
    bankName: z.string().max(120).nullable().optional(),
    bankAccountNumber: z.string().max(40).nullable().optional(),
    bankAccountName: z.string().max(120).nullable().optional(),
    rentPayoutMethod: z.enum(['cash', 'mpesa', 'bank']).nullable().optional(),
    cashPayoutNotes: z.string().max(280).nullable().optional(),
    mpesaSettlementPhone: z.string().max(20).nullable().optional(),
    mpesaSettlementShortCode: z.string().max(20).nullable().optional(),
    mpesaAccountType: z.enum(['phone', 'paybill', 'till']).nullable().optional(),
    mpesaPaybillNumber: z.string().max(24).nullable().optional(),
    mpesaPaybillAccount: z.string().max(60).nullable().optional(),
    mpesaTillNumber: z.string().regex(/^\d{0,24}$/).nullable().optional(),
    rentOnlineCheckoutEnabled: z.boolean().optional(),
    onboardingTourVersion: z.string().max(40).nullable().optional(),
  })
  .strict();

const mpesaStkCredentialsSchema = z
  .object({
    shortcode: z.string().trim().regex(/^\d{5,8}$/, 'Enter the 5–8 digit store / Paybill number.'),
    consumerKey: z.string().trim().regex(/^[A-Za-z0-9]{10,200}$/, 'The Consumer Key should only contain letters and numbers.'),
    consumerSecret: z.string().trim().regex(/^[A-Za-z0-9]{10,200}$/, 'The Consumer Secret should only contain letters and numbers.'),
    passkey: z.string().trim().regex(/^[A-Za-z0-9]{20,200}$/, 'The passkey should only contain letters and numbers.'),
  })
  .strict();

const auditLogSchema = z
  .object({
    action: z.string().min(1).max(60),
    resource: z.string().max(60).nullable().optional(),
    resourceId: z.string().max(200).nullable().optional(),
    metadata: z.record(z.string(), z.any()).nullable().optional(),
  })
  .strict();

const passwordResetCompleteSchema = z.object({newPassword: z.string().min(8).max(128)}).strict();

/** Account-level BFF routes: uploads/files, session, profile, notifications, audit log, user provisioning. */
export function registerUserRoutes(bffRouter: Router) {
  /** Replaces supabase.storage.from('properties').upload(...) — every upload lands
   * under the caller's own uid folder, matching the old bucket's storage RLS policy. */
  bffRouter.post(
    '/uploads',
    requireAuth,
    uploadLimiter,
    singleUpload,
    asyncHandler(async (req, res) => {
      const file = (req as unknown as {file?: Express.Multer.File}).file;
      if (!file) {
        res.status(400).json({error: 'No file provided'});
        return;
      }
      // Every upload is scanned by ClamAV before anything else reads the bytes.
      const scan = await scanBuffer(file.buffer);
      if (scan.status === 'infected') {
        console.warn(`[Upload] Blocked malware from ${req.profile!.uid}: ${scan.signature}`);
        await recordAudit(req.profile!, 'UPLOAD_MALWARE_BLOCKED', 'upload', null, {signature: scan.signature, bytes: file.size});
        res.status(422).json({error: 'This file was flagged as unsafe by our malware scanner and was not uploaded.'});
        return;
      }
      if (scan.status === 'unavailable') {
        if (isScanRequired()) {
          console.error(`[Upload] Malware scanner unavailable, upload refused: ${scan.reason}`);
          res.status(503).json({error: 'Uploads are paused for a moment while our security scanner restarts. Please try again shortly.'});
          return;
        }
        console.warn(`[Upload] Malware scan skipped: ${scan.reason}`);
      }

      const subpath = sanitizeUploadSubpath(req.body?.subpath);
      // The client-declared type is never trusted: sharp decodes the bytes, and anything
      // that is not a real image is rejected before it reaches storage.
      let webp: Buffer;
      try {
        webp = (await toWebp(file.buffer, imageKindForSubpath(subpath))).buffer;
      } catch (err) {
        if (err instanceof ImageRejectedError) {
          res.status(err.status).json({error: err.message});
          return;
        }
        throw err;
      }
      const key = buildObjectKey(req.profile!.uid, 'upload.webp', subpath);
      await uploadObject(key, webp, 'image/webp');
      // `private/...` subpaths (receipts, IDs, expense evidence) are only reachable through
      // the authenticated route; everything else is a public marketing asset.
      // Return a relative path for web so uploads never break across ports/domains, and a
      // full origin URL for native Capacitor mobile clients.
      const isPrivate = subpath?.split('/')[0] === 'private';
      const relativeUrl = isPrivate ? `${req.baseUrl}/files/${key}` : `/api/files/${key}`;
      const url = normalizeStoredFileUrl(req, relativeUrl);
      res.status(201).json({url, private: isPrivate});
    }),
  );

  /** Private documents: the uploader, their landlord/agency/property manager, a platform
   * admin of their platform, a staff admin, or a super admin. Short private cache only. */
  bffRouter.get(
    '/files/*',
    requireAuth,
    asyncHandler(async (req, res) => {
      const rawKey = (req.params as unknown as string[])[0] || '';
      const normalized = rawKey.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/+/, '');
      const segments = normalized.split('/');
      if (!normalized || segments.length < 3 || segments.some((s) => !s || s === '.' || s === '..') || segments[1] !== 'private') {
        res.status(404).json({error: 'Not found'});
        return;
      }
      const ownerUid = segments[0];
      if (!uuidSchema.safeParse(ownerUid).success) {
        res.status(404).json({error: 'Not found'});
        return;
      }
      const actor = req.impersonator ?? req.profile!;
      let allowed = actor.uid === ownerUid || Boolean(actor.isSuperAdmin);
      if (!allowed && actor.isAdmin && !actor.platformId) {
        // Global staff admin
        allowed = true;
      }
      if (!allowed) {
        const owner = await db.query.users.findFirst({
          where: eq(schema.users.uid, ownerUid),
          columns: {uid: true, email: true, platformId: true, managedByAdminId: true, invitedByUserId: true},
        });
        if (owner) {
          if (actor.isAdmin && actor.platformId && owner.platformId === actor.platformId) {
            allowed = true;
          } else if (owner.managedByAdminId === actor.uid || owner.invitedByUserId === actor.uid) {
            allowed = true;
          } else {
            // Landlord / Agency / Property Manager viewing receipts uploaded by their tenant or managed landlord
            const managedLandlords = isAgencyAdmin(actor)
              ? (
                  await db
                    .select({uid: schema.users.uid})
                    .from(schema.users)
                    .where(eq(schema.users.managedByAdminId, actor.uid))
                ).map((row) => row.uid)
              : [];
            const landlordIds = [actor.uid, ...managedLandlords];
            const ownerEmail = owner.email.toLowerCase();
            const tenancy = await db.query.properties.findFirst({
              where: and(
                inArray(schema.properties.landlordId, landlordIds),
                or(
                  sql`lower(coalesce(${schema.properties.tenantId}, '')) = ${ownerEmail}`,
                  eq(schema.properties.tenantId, owner.uid),
                ),
              ),
              columns: {id: true},
            });
            if (tenancy) {
              allowed = true;
            } else {
              const lease = await db.query.leases.findFirst({
                where: and(
                  inArray(schema.leases.landlordId, landlordIds),
                  or(eq(schema.leases.tenantUserId, owner.uid), sql`lower(${schema.leases.tenantEmail}) = ${ownerEmail}`),
                ),
                columns: {id: true},
              });
              if (lease) allowed = true;
            }
          }
        }
      }
      if (!allowed) {
        res.status(404).json({error: 'Not found'});
        return;
      }
      await streamStoredObject(normalized, res, 'private, max-age=300');
    }),
  );

  bffRouter.get('/session', requireAuth, asyncHandler(async (req, res) => {
    const realActor = req.coManager ?? req.profile!;
    let coManagedAccounts: Awaited<ReturnType<typeof listActiveCoManagedAccounts>> = [];
    let pendingCoManagerInvites: Awaited<ReturnType<typeof listPendingCoManagerInvitesForEmail>> = [];
    let hasOwnPortfolio = false;

    if (!req.impersonator && !realActor.isDemo) {
      if (req.authUser && realActor.uid === req.authUser.id) {
        await activateEligibleCoManagerInvites({
          uid: realActor.uid,
          email: realActor.email,
          emailVerified: Boolean(req.authUser.emailVerified),
          userCreatedAt: req.authUser.createdAt ?? null,
        }).catch(() => undefined);
      }
      [coManagedAccounts, pendingCoManagerInvites] = await Promise.all([
        listActiveCoManagedAccounts(realActor.uid),
        listPendingCoManagerInvitesForEmail(realActor.email, realActor.uid),
      ]);
      if (coManagedAccounts.length > 0 && !req.coManager) {
        hasOwnPortfolio = await userHasOwnPortfolio(realActor.uid);
      }
    }

    const profile = req.profile
      ? {
          ...req.profile,
          // Subscription and limits belong to the portfolio. Password resets belong to the login.
          mustChangePassword: Boolean(realActor.mustChangePassword),
          avatarUrl: req.profile.avatarUrl ? normalizeStoredFileUrl(req, req.profile.avatarUrl) : req.profile.avatarUrl,
        }
      : req.profile;
    res.json({
      client: req.clientKind,
      user: {
        id: req.authUser?.id,
        email: req.authUser?.email,
      },
      profile,
      // Set while a co-manager is working in the owner's account (profile is the owner's).
      coManager: req.coManager
        ? {
            uid: req.coManager.uid,
            displayName: req.coManager.displayName,
            email: req.coManager.email,
            phone: req.coManager.phone ?? null,
            address: req.coManager.address ?? null,
            avatarUrl: req.coManager.avatarUrl ? normalizeStoredFileUrl(req, req.coManager.avatarUrl) : null,
            access: req.coManagerAccess ?? 'staff',
            canEditRentDestination: req.canEditRentDestination === true,
          }
        : null,
      coManagedAccounts,
      pendingCoManagerInvites,
      hasOwnPortfolio,
    });
  }));

  // canViewNotification (db/authz.ts) just checks recipientEmail === actor's email,
  // so this is naturally scoped to the caller's own notifications.
  bffRouter.get('/notifications/unread-count', requireAuth, asyncHandler(async (req, res) => {
    const email = req.profile!.email.toLowerCase();
    const [row] = await db
      .select({count: sql<number>`count(*)::int`})
      .from(schema.notifications)
      .where(and(sql`lower(${schema.notifications.recipientEmail}) = ${email}`, eq(schema.notifications.read, false)));
    res.json({count: row?.count ?? 0});
  }));

  // Separate from /me so the grant cannot change identity, checkout or Daraja keys.
  const destinationSchema = selfProfileUpdateSchema.pick({
    rentPayoutMethod: true, cashPayoutNotes: true,
    bankName: true, bankAccountName: true, bankAccountNumber: true,
    mpesaAccountType: true, mpesaSettlementPhone: true, mpesaPaybillNumber: true,
    mpesaPaybillAccount: true, mpesaTillNumber: true,
  }).required().strict().refine((details) => {
    if (details.rentPayoutMethod === 'cash') return true;
    if (details.rentPayoutMethod === 'bank') {
      return Boolean(details.bankName?.trim() && details.bankAccountName?.trim() && details.bankAccountNumber?.trim());
    }
    if (details.rentPayoutMethod !== 'mpesa') return false;
    switch (details.mpesaAccountType) {
      case 'phone': return /^\+?\d{9,15}$/.test(details.mpesaSettlementPhone ?? '');
      case 'till': return /^\d{4,24}$/.test(details.mpesaTillNumber ?? '');
      case 'paybill': return /^[A-Za-z0-9-]{4,24}$/.test(details.mpesaPaybillNumber ?? '') && Boolean(details.mpesaPaybillAccount?.trim());
      default: return false;
    }
  }, 'Enter complete rent collection details for the selected method.');
  bffRouter.patch(
    '/landlord/rent-destination',
    requireAuth,
    validateBody(destinationSchema),
    asyncHandler(async (req, res) => {
      if (!req.coManager || !req.canEditRentDestination) {
        res.status(403).json({error: 'The owner must allow rent collection changes first.'});
        return;
      }
      const body = getValidatedBody<z.infer<typeof destinationSchema>>(req);
      await db.update(schema.users).set(body).where(eq(schema.users.uid, req.profile!.uid));
      await recordAudit(req.coManager, 'RENT_DESTINATION_CHANGED', 'user', req.profile!.uid, {method: body.rentPayoutMethod});
      res.json({updated: true});
    }),
  );

  bffRouter.patch(
    '/me',
    requireAuth,
    validateBody(selfProfileUpdateSchema),
    asyncHandler(async (req, res) => {
      await ensureAccountLifecycleColumns();
      const body = getValidatedBody<z.infer<typeof selfProfileUpdateSchema>>(req);
      if (body.rentOnlineCheckoutEnabled === true && !(await hasLivePlanPerk(req.profile!, 'mpesaAutoMatch'))) {
        res.status(403).json(MPESA_AUTO_MATCH_LOCKED);
        return;
      }
      await db.update(schema.users).set(body).where(eq(schema.users.uid, req.profile!.uid));
      res.json({updated: true});
    }),
  );

  /**
   * Self-service account deletion. The account is archived straight away (every session is
   * signed out and its listings leave the homepage) and the daily job deletes it for good
   * after ACCOUNT_DELETION_GRACE_DAYS. Signing back in before then offers to restore it.
   */
  bffRouter.post(
    '/me/account/delete',
    requireAuth,
    validateBody(accountDeletionSchema),
    asyncHandler(async (req, res) => {
      const profile = req.profile!;
      if (profile.isSuperAdmin) {
        res.status(403).json({error: 'Super admin accounts cannot be deleted from Settings.'});
        return;
      }
      await ensureAccountLifecycleColumns();
      const requestedAt = new Date();
      const scheduledFor = new Date(requestedAt.getTime() + ACCOUNT_DELETION_GRACE_DAYS * 24 * 60 * 60 * 1000);
      await withSystemAccess(async () => {
        await db
          .update(schema.users)
          .set({deletionRequestedAt: requestedAt, deletionScheduledFor: scheduledFor})
          .where(eq(schema.users.uid, profile.uid));
        await db.delete(schema.authSession).where(eq(schema.authSession.userId, profile.uid));
      });
      invalidatePublicListings();
      await recordAudit(profile, 'ACCOUNT_DELETION_REQUESTED', 'user', profile.uid, {scheduledFor: scheduledFor.toISOString()});

      const when = scheduledFor.toLocaleDateString('en-KE', {day: 'numeric', month: 'long', year: 'numeric'});
      void sendEmail({
        to: profile.email,
        subject: 'Your MyBoma account will be deleted',
        template: {
          preheader: `Sign in before ${when} to keep it.`,
          heading: 'Your account is scheduled for deletion',
          paragraphs: [
            `We have archived your MyBoma account. It will be permanently deleted on ${when}, together with your properties, records and files.`,
            'Changed your mind? Sign in before then and choose Restore my account.',
          ],
          button: {label: 'Restore my account', url: appBaseUrl},
          closing: ['If you did not ask for this, sign in now and restore your account, then change your password.'],
          footerNote: `Sent to ${profile.email} because account deletion was requested.`,
        },
      }).catch((error) => console.error('[Account] Deletion email failed:', error));

      res.json({deletionScheduledFor: scheduledFor.toISOString()});
    }),
  );

  bffRouter.post(
    ACCOUNT_RESTORE_PATH,
    requireAuth,
    asyncHandler(async (req, res) => {
      const profile = req.profile!;
      await withSystemAccess(() =>
        db
          .update(schema.users)
          .set({deletionRequestedAt: null, deletionScheduledFor: null})
          .where(eq(schema.users.uid, profile.uid)),
      );
      invalidatePublicListings();
      await recordAudit(profile, 'ACCOUNT_DELETION_CANCELLED', 'user', profile.uid);
      res.json({restored: true});
    }),
  );

  /** Landlord's own Daraja keys, so M-Pesa prompts pay straight into their Till / Paybill. */
  // Only rent recipients (landlords / property managers) may hold Daraja keys. Responses are
  // never cached and only ever contain the shortcode + last 4 of the consumer key.
  const requireRentRecipient = asyncHandler(async (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    const role = req.profile?.role;
    if (role !== 'landlord' && role !== 'admin') {
      res.status(403).json({error: 'Only landlords and property managers can manage M-Pesa keys.'});
      return;
    }
    next();
  });

  bffRouter.get(
    '/me/mpesa-stk',
    requireAuth,
    requireRentRecipient,
    asyncHandler(async (req, res) => {
      res.json(await getLandlordMpesaStatus(req.profile!.uid));
    }),
  );

  bffRouter.put(
    '/me/mpesa-stk',
    paymentLimiter,
    requireAuth,
    requireRentRecipient,
    validateBody(mpesaStkCredentialsSchema),
    asyncHandler(async (req, res) => {
      const body = getValidatedBody<z.infer<typeof mpesaStkCredentialsSchema>>(req);
      if (!(await hasLivePlanPerk(req.profile!, 'mpesaAutoMatch'))) {
        res.status(403).json(MPESA_AUTO_MATCH_LOCKED);
        return;
      }
      // Prove the keys work before saving, so tenants never see a prompt that fails.
      try {
        await getDarajaAccessToken(body.consumerKey, body.consumerSecret);
      } catch {
        res.status(400).json({
          error: `Safaricom rejected these keys. Check the Consumer Key and Secret are from your ${
            process.env.MPESA_ENV === 'production' ? 'live (production)' : 'sandbox'
          } Daraja app.`,
        });
        return;
      }
      await saveLandlordMpesaCredentials({landlordId: req.profile!.uid, ...body});
      // Audit the change, never the secrets themselves.
      await recordAudit(req.profile!, 'MPESA_STK_KEYS_SAVED', 'user', req.profile!.uid, {shortcode: body.shortcode});
      res.json(await getLandlordMpesaStatus(req.profile!.uid));
    }),
  );

  bffRouter.delete(
    '/me/mpesa-stk',
    requireAuth,
    requireRentRecipient,
    asyncHandler(async (req, res) => {
      await deleteLandlordMpesaCredentials(req.profile!.uid);
      await recordAudit(req.profile!, 'MPESA_STK_KEYS_REMOVED', 'user', req.profile!.uid);
      res.json({configured: false});
    }),
  );

  bffRouter.patch(
    '/notifications/:id/read',
    requireAuth,
    asyncHandler(async (req, res) => {
      const actor = toActor(req.profile!);
      const notification = await db.query.notifications.findFirst({
        where: eq(schema.notifications.id, req.params.id),
        columns: {id: true, recipientEmail: true},
      });
      if (!notification) {
        res.status(404).json({error: 'Notification not found'});
        return;
      }
      if (!canUpdateNotification(actor, notification)) {
        res.status(403).json({error: 'Forbidden'});
        return;
      }
      await db.update(schema.notifications).set({read: true}).where(eq(schema.notifications.id, req.params.id));
      res.json({updated: true});
    }),
  );

  bffRouter.post(
    '/notifications/mark-all-read',
    requireAuth,
    asyncHandler(async (req, res) => {
      const email = req.profile!.email.toLowerCase();
      // Optional `type` clears just one kind (e.g. the admin listing-review queue).
      const type = typeof req.body?.type === 'string' ? req.body.type.slice(0, 64) : null;
      await db
        .update(schema.notifications)
        .set({read: true})
        .where(
          and(
            sql`lower(${schema.notifications.recipientEmail}) = ${email}`,
            eq(schema.notifications.read, false),
            type ? eq(schema.notifications.type, type) : undefined,
          ),
        );
      res.json({updated: true});
    }),
  );

  /** supabase-setup.sql never granted a DELETE policy on notifications to anyone but the
   * service role — not even the recipient — so this preserves that: nobody but a super
   * admin can delete one. The old client-side delete button always failed under RLS. */
  bffRouter.delete(
    '/notifications/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      if (!req.profile!.isSuperAdmin) {
        res.status(403).json({error: 'Forbidden'});
        return;
      }
      await db.delete(schema.notifications).where(eq(schema.notifications.id, req.params.id));
      res.json({deleted: true});
    }),
  );

  /** canInsertAuditLog (db/authz.ts) requires userId === actor.id, so this is always a
   * self-insert — matches the original "Users insert own audit logs" RLS policy exactly. */
  bffRouter.post(
    '/audit-logs',
    requireAuth,
    validateBody(auditLogSchema),
    asyncHandler(async (req, res) => {
      const body = getValidatedBody<z.infer<typeof auditLogSchema>>(req);
      const actor = req.coManager ?? req.profile!;
      await db.insert(schema.auditLogs).values({
        userId: actor.uid,
        userEmail: actor.email,
        platformId: actor.platformId ?? null,
        action: body.action,
        resource: body.resource ?? null,
        resourceId: body.resourceId ?? null,
        metadata: body.metadata ?? null,
      });
      res.status(201).json({logged: true});
    }),
  );

  /** Non-sensitive branding fields only — see canReadPlatformBranding (db/authz.ts) for
   * why this is deliberately more permissive than the platforms table's own RLS policy. */
  bffRouter.get(
    '/platforms/:id/branding',
    requireAuth,
    asyncHandler(async (req, res) => {
      const actor = toActor(req.profile!);
      if (!canReadPlatformBranding(actor, req.params.id)) {
        res.status(403).json({error: 'Forbidden'});
        return;
      }
      const platform = await db.query.platforms.findFirst({
        where: eq(schema.platforms.id, req.params.id),
        columns: {name: true, brandLogoUrl: true, brandPrimaryColor: true, brandSecondaryColor: true, brandFont: true},
      });
      if (!platform) {
        res.status(404).json({error: 'Not found'});
        return;
      }
      res.json({
        ...platform,
        brandLogoUrl: platform.brandLogoUrl ? normalizeStoredFileUrl(req, platform.brandLogoUrl) : platform.brandLogoUrl,
      });
    }),
  );

  /**
   * Forced first-login password change (see users.mustChangePassword, set by
   * server/adminHandlers.ts when an admin/landlord provisions an account with a
   * temp password). Uses Better-Auth's setPassword — unlike changePassword, it
   * doesn't require the caller to already know a current password, matching the
   * old Supabase `auth.updateUser({ password })` behavior this replaces.
   */
  bffRouter.post(
    '/me/password-reset-complete',
    requireAuth,
    validateBody(passwordResetCompleteSchema),
    asyncHandler(async (req, res) => {
      const {newPassword} = getValidatedBody<z.infer<typeof passwordResetCompleteSchema>>(req);
      await auth.api.setPassword({body: {newPassword}, headers: fromNodeHeaders(req.headers)});
      await db.update(schema.users).set({mustChangePassword: false}).where(eq(schema.users.uid, req.profile!.uid));
      res.json({updated: true});
    }),
  );

  bffRouter.post(
    '/users/provision',
    requireAuth,
    inviteSendLimiter,
    validateBody(provisionUserSchema),
    asyncHandler(async (req, res) => {
      await handleProvisionUser(req, res, isAgencyAdmin(req.profile!), recordAudit);
    }),
  );

  bffRouter.patch(
    '/users/:uid/status',
    requireAuth,
    requireAdmin,
    validateBody(suspendUserSchema),
    asyncHandler(async (req, res) => {
      await handleSuspendUser(req, res, recordAudit);
    }),
  );

  bffRouter.delete(
    '/users/:uid',
    requireAuth,
    requireAdmin,
    asyncHandler(async (req, res) => {
      await handleDeleteUser(req, res, recordAudit);
    }),
  );

  bffRouter.post(
    '/notifications/remind-rent',
    requireAuth,
    reminderLimiter,
    validateBody(z.object({ rentPaymentId: uuidSchema })),
    asyncHandler(async (req, res) => {
      await handleSendRentReminder(req, res, { sendEmail, insertNotification });
    }),
  );

  bffRouter.post(
    '/notifications/remind-rent/bulk',
    requireAuth,
    reminderLimiter,
    validateBody(z.object({ rentPaymentIds: z.array(uuidSchema).min(1).max(50) }).strict()),
    asyncHandler(async (req, res) => {
      await handleSendBulkRentReminders(req, res, { sendEmail, insertNotification });
    }),
  );
}
