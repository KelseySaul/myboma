import {and, asc, desc, eq, isNull, ne, sql} from 'drizzle-orm';
import {rootDb as db, schema} from '../db/client.ts';
import {shouldAutoActivateCoManagerInvite, type CoManagedAccountSummary} from '../../shared/coManagerScope.ts';

/**
 * Activates any pending co_managers invitations for a user only after mailbox verification.
 * Always uses rootDb because co_managers access is enforced outside RLS.
 */
export async function activateEligibleCoManagerInvites(input: {
  uid: string;
  email: string;
  emailVerified: boolean;
  userCreatedAt?: Date | string | null;
}): Promise<number> {
  const normalizedEmail = input.email.trim().toLowerCase();
  if (!normalizedEmail) return 0;

  const pendingRows = await db
    .select({
      id: schema.coManagers.id,
      ownerId: schema.coManagers.ownerId,
      createdAt: schema.coManagers.createdAt,
      access: schema.coManagers.access,
    })
    .from(schema.coManagers)
    .where(
      and(
        sql`lower(${schema.coManagers.email}) = ${normalizedEmail}`,
        eq(schema.coManagers.status, 'pending'),
        ne(schema.coManagers.ownerId, input.uid),
      ),
    );

  if (pendingRows.length === 0) return 0;

  let activated = 0;
  for (const row of pendingRows) {
    if (
      !shouldAutoActivateCoManagerInvite({
        emailVerified: input.emailVerified,
        userCreatedAt: input.userCreatedAt,
        inviteCreatedAt: row.createdAt,
      })
    ) {
      continue;
    }

    const updated = await db
      .update(schema.coManagers)
      .set({
        memberId: input.uid,
        status: 'active',
        acceptedAt: new Date(),
        // Keep the hash so the email link still opens this workspace after auto-linking.
        // The accept handler binds active invitations to this member ID.
      })
      .where(and(eq(schema.coManagers.id, row.id), eq(schema.coManagers.status, 'pending')))
      .returning({id: schema.coManagers.id});

    if (updated.length > 0) {
      activated += 1;
      await db
        .insert(schema.auditLogs)
        .values({
          platformId: null,
          userId: input.uid,
          userEmail: normalizedEmail,
          action: 'CO_MANAGER_ACCEPTED',
          resource: 'co_manager',
          resourceId: row.id,
          metadata: {ownerId: row.ownerId, access: row.access, source: 'auto_link'},
        })
        .catch(() => undefined);
    }
  }

  return activated;
}

/** Active, non-suspended, non-archived landlord/agency accounts this user co-manages. */
export async function listActiveCoManagedAccounts(memberUid: string): Promise<CoManagedAccountSummary[]> {
  const rows = await db
    .select({
      ownerId: schema.coManagers.ownerId,
      displayName: schema.users.displayName,
      email: schema.users.email,
      role: schema.users.role,
      access: schema.coManagers.access,
    })
    .from(schema.coManagers)
    .innerJoin(schema.users, eq(schema.users.uid, schema.coManagers.ownerId))
    .where(
      and(
        eq(schema.coManagers.memberId, memberUid),
        eq(schema.coManagers.status, 'active'),
        eq(schema.users.status, 'active'),
        isNull(schema.users.deletionScheduledFor),
      ),
    )
    .orderBy(asc(schema.coManagers.access), desc(schema.coManagers.acceptedAt));

  return rows.map((row) => ({
    ownerId: row.ownerId,
    displayName: row.displayName,
    email: row.email,
    role: row.role,
    access: row.access === 'full' ? 'full' : 'staff',
  }));
}

/** Pending co-manager invites that still need email verification or the email invite link. */
export async function listPendingCoManagerInvitesForEmail(
  email: string,
  excludeUid: string,
): Promise<Array<{ownerName: string; access: 'full' | 'staff'}>> {
  const normalizedEmail = email.trim().toLowerCase();
  if (!normalizedEmail) return [];

  const rows = await db
    .select({
      ownerName: schema.users.displayName,
      ownerEmail: schema.users.email,
      access: schema.coManagers.access,
    })
    .from(schema.coManagers)
    .innerJoin(schema.users, eq(schema.users.uid, schema.coManagers.ownerId))
    .where(
      and(
        sql`lower(${schema.coManagers.email}) = ${normalizedEmail}`,
        eq(schema.coManagers.status, 'pending'),
        ne(schema.coManagers.ownerId, excludeUid),
        eq(schema.users.status, 'active'),
        isNull(schema.users.deletionScheduledFor),
      ),
    )
    .orderBy(desc(schema.coManagers.createdAt));

  return rows.map((row) => ({
    ownerName: row.ownerName || row.ownerEmail,
    access: row.access === 'full' ? 'full' : 'staff',
  }));
}

/** Whether a user owns at least one property or building directly under their own account. */
export async function userHasOwnPortfolio(uid: string): Promise<boolean> {
  const [prop, bldg] = await Promise.all([
    db.select({id: schema.properties.id}).from(schema.properties).where(eq(schema.properties.landlordId, uid)).limit(1),
    db.select({id: schema.buildings.id}).from(schema.buildings).where(eq(schema.buildings.landlordId, uid)).limit(1),
  ]);
  return prop.length > 0 || bldg.length > 0;
}
