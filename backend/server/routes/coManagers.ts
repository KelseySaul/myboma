import {createHash, randomBytes} from 'node:crypto';
import {and, desc, eq, sql} from 'drizzle-orm';
import {type Router} from 'express';
import {z} from 'zod';
import {rootDb as db, schema} from '../../db/client.ts';
import {appBaseUrl} from '../http/config.ts';
import {asyncHandler, getValidatedBody, recordAudit, requireAuth, validateBody} from '../http/middleware.ts';
import {emailSchema} from '../http/schemas.ts';
import {sendEmail} from '../services/notify.ts';
import {activateEligibleCoManagerInvites, listActiveCoManagedAccounts} from '../coManagerService.ts';

/**
 * Landlord co-managers: people a landlord or property manager trusts with their whole
 * portfolio (e.g. a spouse). The owner invites by email; the invitee signs in with their own
 * account and accepts the link; from then on the app can switch into the owner's workspace
 * (requireAuth swaps in the owner's profile for requests carrying X-Act-As).
 *
 * co_managers is read and written with the root connection: access is decided here and in
 * requireAuth, never by RLS.
 */

const MAX_CO_MANAGERS = 10;
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

const accessSchema = z.enum(['full', 'staff']);
const inviteSchema = z
  .object({email: emailSchema, displayName: z.string().trim().max(120).optional(), access: accessSchema.default('staff')})
  .strict();
const updateSchema = z.object({access: accessSchema, canEditRentDestination: z.boolean().default(false)}).strict();
const acceptSchema = z.object({token: z.string().min(20).max(200)}).strict();

const canHaveCoManagers = (profile: {role?: string; isDemo?: boolean | null}) =>
  (profile.role === 'landlord' || profile.role === 'admin') && !profile.isDemo;

async function sendCoManagerInvite(
  owner: {displayName?: string | null; email: string},
  email: string,
  token: string,
  access: 'full' | 'staff',
  hasAccount: boolean,
) {
  const ownerName = owner.displayName || owner.email;
  // Someone without a MyBoma login lands on "Create account" with their email filled in.
  const url = `${appBaseUrl.replace(/\/$/, '')}/?co_manager_invite=${encodeURIComponent(token)}${
    hasAccount ? '' : `&invite_email=${encodeURIComponent(email)}&new_account=1`
  }`;
  if (access === 'staff') {
    await sendEmail({
      to: email,
      subject: `${ownerName} added you to their team on MyBoma`,
      text: `${ownerName} added you to their team on MyBoma. Accept: ${url}`,
      template: {
        preheader: `Join ${ownerName}'s team on MyBoma.`,
        heading: `You've been added to ${ownerName}'s team`,
        paragraphs: [
          `${ownerName} added you as a staff member on MyBoma, so you can help with their properties, tenants, rent and repairs.`,
          hasAccount
            ? 'Sign in with this email address and accept the invitation to start.'
            : 'Create your free MyBoma login with this email address (it takes a minute), and you will go straight to their workspace.',
        ],
        button: {label: hasAccount ? 'Accept invitation' : 'Create my login', url},
        footerNote: 'If you were not expecting this, you can ignore this email.',
      },
    });
    return;
  }
  await sendEmail({
    to: email,
    subject: `${ownerName} invited you to help manage their rentals on MyBoma`,
    text: `${ownerName} invited you to help manage their properties on MyBoma. Accept: ${url}`,
    template: {
      preheader: `${ownerName} wants you to help manage their rentals.`,
      heading: 'You have been invited to co-manage a portfolio',
      paragraphs: [
        `${ownerName} invited you to help manage their properties, tenants and rent on MyBoma.`,
        'Sign in (or create a free account) with this email address, then accept the invitation. You can switch between your own account and theirs at any time.',
      ],
      button: {label: 'Accept invitation', url},
      footerNote: 'If you were not expecting this, you can ignore this email.',
    },
  });
}

export function registerCoManagerRoutes(bffRouter: Router) {
  /** Owner: people who can manage this portfolio. */
  bffRouter.get(
    '/landlord/co-managers',
    requireAuth,
    asyncHandler(async (req, res) => {
      const owner = req.profile!;
      const rows = await db
        .select({
          id: schema.coManagers.id,
          email: schema.coManagers.email,
          displayName: schema.coManagers.displayName,
          status: schema.coManagers.status,
          access: schema.coManagers.access,
          canEditRentDestination: schema.coManagers.canEditRentDestination,
          createdAt: schema.coManagers.createdAt,
          acceptedAt: schema.coManagers.acceptedAt,
          memberName: schema.users.displayName,
        })
        .from(schema.coManagers)
        .leftJoin(schema.users, eq(schema.users.uid, schema.coManagers.memberId))
        .where(eq(schema.coManagers.ownerId, owner.uid))
        .orderBy(desc(schema.coManagers.createdAt));
      res.json(rows);
    }),
  );

  /** Owner: invite (or re-invite) someone to co-manage. */
  bffRouter.post(
    '/landlord/co-managers',
    requireAuth,
    validateBody(inviteSchema),
    asyncHandler(async (req, res) => {
      const owner = req.profile!;
      if (!canHaveCoManagers(owner)) {
        res.status(403).json({error: 'Only landlord and property manager accounts can add co-managers.'});
        return;
      }
      const body = getValidatedBody<z.infer<typeof inviteSchema>>(req);
      const email = body.email.trim().toLowerCase();
      if (email === owner.email.toLowerCase()) {
        res.status(400).json({error: 'You already manage your own account.'});
        return;
      }
      const [{count}] = await db
        .select({count: sql<number>`count(*)::int`})
        .from(schema.coManagers)
        .where(eq(schema.coManagers.ownerId, owner.uid));
      const existing = await db.query.coManagers.findFirst({
        where: and(eq(schema.coManagers.ownerId, owner.uid), sql`lower(${schema.coManagers.email}) = ${email}`),
      });
      if (!existing && count >= MAX_CO_MANAGERS) {
        res.status(400).json({error: `You can have up to ${MAX_CO_MANAGERS} co-managers.`});
        return;
      }

      const token = randomBytes(24).toString('base64url');
      if (existing?.status === 'active') {
        res.status(409).json({error: 'This person can already manage your account.'});
        return;
      }
      const [row] = existing
        ? await db
            .update(schema.coManagers)
            .set({inviteTokenHash: hashToken(token), displayName: body.displayName || existing.displayName, access: body.access, canEditRentDestination: false})
            .where(and(eq(schema.coManagers.id, existing.id), eq(schema.coManagers.status, 'pending')))
            .returning()
        : await db
            .insert(schema.coManagers)
            .values({ownerId: owner.uid, email, displayName: body.displayName || null, inviteTokenHash: hashToken(token), access: body.access})
            .returning();

      if (!row) {
        res.status(409).json({error: 'This invitation changed. Refresh the team list.'});
        return;
      }
      const hasAccount = Boolean(
        await db.query.users.findFirst({where: sql`lower(${schema.users.email}) = ${email}`, columns: {uid: true}}),
      );
      try {
        await sendCoManagerInvite(owner, email, token, body.access, hasAccount);
      } catch (err) {
        console.error('[CoManagers] Invite email failed:', err);
        res.status(502).json({error: 'The invitation was saved but the email could not be sent. Try again shortly.'});
        return;
      }
      await recordAudit(owner, 'CO_MANAGER_INVITED', 'co_manager', row.id, {email, access: body.access});
      res.status(201).json({id: row.id, email: row.email, status: row.status, access: row.access});
    }),
  );

  /** Owner: change a team member's access level. Applies from their next request. */
  bffRouter.patch(
    '/landlord/co-managers/:id',
    requireAuth,
    validateBody(updateSchema),
    asyncHandler(async (req, res) => {
      const owner = req.profile!;
      const {access, canEditRentDestination} = getValidatedBody<z.infer<typeof updateSchema>>(req);
      if (canEditRentDestination && access !== 'full') {
        res.status(400).json({error: 'Staff cannot change rent collection details.'});
        return;
      }
      const updated = await db
        .update(schema.coManagers)
        .set({access, canEditRentDestination})
        .where(and(eq(schema.coManagers.id, req.params.id), eq(schema.coManagers.ownerId, owner.uid),
          canEditRentDestination ? eq(schema.coManagers.status, 'active') : undefined))
        .returning({id: schema.coManagers.id, email: schema.coManagers.email, access: schema.coManagers.access,
          canEditRentDestination: schema.coManagers.canEditRentDestination});
      if (updated.length === 0) {
        res.status(404).json({error: 'Not found'});
        return;
      }
      await recordAudit(owner, 'CO_MANAGER_ACCESS_CHANGED', 'co_manager', updated[0].id, {email: updated[0].email, access, canEditRentDestination});
      res.json(updated[0]);
    }),
  );

  /** Owner: remove a co-manager (or cancel a pending invite). Access ends immediately. */
  bffRouter.delete(
    '/landlord/co-managers/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      const owner = req.profile!;
      const removed = await db
        .delete(schema.coManagers)
        .where(and(eq(schema.coManagers.id, req.params.id), eq(schema.coManagers.ownerId, owner.uid)))
        .returning({id: schema.coManagers.id, email: schema.coManagers.email});
      if (removed.length === 0) {
        res.status(404).json({error: 'Not found'});
        return;
      }
      await recordAudit(owner, 'CO_MANAGER_REMOVED', 'co_manager', removed[0].id, {email: removed[0].email});
      res.json({ok: true});
    }),
  );

  /** Invitee: accept an invitation while signed in with the invited email address. */
  bffRouter.post(
    '/co-managers/accept',
    requireAuth,
    validateBody(acceptSchema),
    asyncHandler(async (req, res) => {
      const me = req.profile!;
      if (me.isDemo) {
        res.status(403).json({error: 'The demo account cannot accept invitations.'});
        return;
      }
      const {token} = getValidatedBody<z.infer<typeof acceptSchema>>(req);
      const invite = await db.query.coManagers.findFirst({where: eq(schema.coManagers.inviteTokenHash, hashToken(token))});
      if (!invite) {
        res.status(404).json({error: 'This invitation link is no longer valid. Ask for a new one.'});
        return;
      }
      if (invite.email.toLowerCase() !== me.email.toLowerCase()) {
        res.status(403).json({
          error: `This invitation was sent to ${invite.email}. Sign in with that email address to accept it.`,
        });
        return;
      }
      if (invite.ownerId === me.uid) {
        res.status(400).json({error: 'You cannot co-manage your own account.'});
        return;
      }
      const [accepted] = await db
        .update(schema.coManagers)
        .set({memberId: me.uid, status: 'active', acceptedAt: invite.acceptedAt ?? new Date(), inviteTokenHash: null})
        .where(and(
          eq(schema.coManagers.id, invite.id),
          eq(schema.coManagers.inviteTokenHash, hashToken(token)),
          sql`(${schema.coManagers.status} = 'pending' OR
            (${schema.coManagers.status} = 'active' AND ${schema.coManagers.memberId} = ${me.uid}))`,
        ))
        .returning({access: schema.coManagers.access});
      if (!accepted) {
        res.status(404).json({error: 'This invitation is no longer available.'});
        return;
      }
      const owner = await db.query.users.findFirst({
        where: eq(schema.users.uid, invite.ownerId),
        columns: {uid: true, displayName: true, email: true},
      });
      await recordAudit(me, 'CO_MANAGER_ACCEPTED', 'co_manager', invite.id, {ownerId: invite.ownerId});
      res.json({ownerId: invite.ownerId, ownerName: owner?.displayName || owner?.email || 'Landlord', access: accepted.access});
    }),
  );

  /** Invitee: the portfolios this account can switch into. */
  bffRouter.get(
    '/co-managers/accounts',
    requireAuth,
    asyncHandler(async (req, res) => {
      // Always the signed-in person, even while acting as an owner.
      const me = req.coManager ?? req.profile!;
      if (!req.impersonator && req.authUser && me.uid === req.authUser.id) {
        await activateEligibleCoManagerInvites({
          uid: me.uid,
          email: me.email,
          emailVerified: Boolean(req.authUser.emailVerified),
          userCreatedAt: req.authUser.createdAt ?? null,
        }).catch(() => undefined);
      }
      const rows = await listActiveCoManagedAccounts(me.uid);
      res.json(rows);
    }),
  );
}
