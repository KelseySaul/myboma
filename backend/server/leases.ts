/**
 * Tenancy lifecycle. Every assignment of a tenant to a unit creates a lease row; every
 * unassignment ends it. The legacy properties.tenantId column is still written alongside
 * (by the callers) so existing screens keep working while reads migrate to leases.
 */
import {and, eq, inArray, sql} from 'drizzle-orm';
import {db, schema} from '../db/client.ts';
import {billingToday} from '../../shared/rentInvoices.ts';
import {
  calculateMoveOutSettlement,
  type DepositRefundStatus,
  type DepositStatus,
  type MoveOutDeduction,
} from '../../shared/depositSettlement.ts';

type Property = {id: string; landlordId: string; platformId: string | null; price: string | number};

const resolveTenantUserId = async (tenantRef: string) => {
  const ref = tenantRef.trim().toLowerCase();
  if (!ref.includes('@')) return ref; // already a uid
  // Link only an account that really belongs to this mailbox: a tenant account (created
  // through an invitation or provisioning) or one whose email is verified. An unverified
  // self-signup using someone else's address must not be attached to their tenancy.
  const rows = await db
    .select({uid: schema.users.uid, role: schema.users.role, emailVerified: schema.authUser.emailVerified})
    .from(schema.users)
    .leftJoin(schema.authUser, eq(schema.authUser.id, schema.users.uid))
    .where(sql`lower(${schema.users.email}) = ${ref}`)
    .limit(1);
  const user = rows[0];
  if (!user || !(user.role === 'tenant' || user.emailVerified)) return null;
  return user.uid;
};

const resolveTenantEmail = async (tenantRef: string) => {
  const ref = tenantRef.trim().toLowerCase();
  if (ref.includes('@')) return ref;
  const user = await db.query.users.findFirst({where: eq(schema.users.uid, ref), columns: {email: true}});
  return user?.email.toLowerCase() ?? ref;
};

export interface StartLeaseOptions {
  depositAmount?: number | null;
  depositStatus?: DepositStatus;
  depositPaymentMethod?: string | null;
  depositPaymentReference?: string | null;
  depositPaidAt?: Date | null;
  dueDay?: number | null;
}

/** Ends any active lease on the unit and starts a new one for `tenantRef` (email or uid). */
export const startLease = async (property: Property, tenantRef: string, options: StartLeaseOptions = {}) => {
  return db.transaction(async (tx) => {
    // Lock the unit so concurrent assignments serialize, then follow whatever tenant the
    // property row holds NOW: if another request assigned someone else after the caller's
    // property update, the lease must match the property, not the stale argument.
    const [locked] = await tx.execute<{tenantId: string | null}>(
      sql`SELECT "tenantId" FROM properties WHERE id = ${property.id} FOR UPDATE`,
    ).then((result) => result.rows);
    const effectiveRef = locked?.tenantId ?? tenantRef;
    const [tenantUserId, tenantEmail] = await Promise.all([resolveTenantUserId(effectiveRef), resolveTenantEmail(effectiveRef)]);
    const depositNum =
      typeof options.depositAmount === 'number' && Number.isFinite(options.depositAmount) && options.depositAmount >= 0
        ? options.depositAmount
        : undefined;
    const depositVal = depositNum !== undefined ? String(depositNum) : undefined;
    const effectiveDepositStatus: DepositStatus | undefined =
      options.depositStatus ??
      (depositNum !== undefined ? (depositNum > 0 ? 'held' : 'none') : undefined);
    const dueDayVal =
      typeof options.dueDay === 'number' && Number.isInteger(options.dueDay) && options.dueDay >= 1 && options.dueDay <= 28
        ? options.dueDay
        : undefined;

    const depositFields = {
      ...(depositVal !== undefined ? {depositAmount: depositVal} : {}),
      ...(effectiveDepositStatus !== undefined ? {depositStatus: effectiveDepositStatus} : {}),
      ...(options.depositPaymentMethod !== undefined ? {depositPaymentMethod: options.depositPaymentMethod} : {}),
      ...(options.depositPaymentReference !== undefined ? {depositPaymentReference: options.depositPaymentReference} : {}),
      ...(options.depositPaidAt !== undefined
        ? {depositPaidAt: options.depositPaidAt}
        : effectiveDepositStatus === 'held'
          ? {depositPaidAt: new Date()}
          : {}),
    };

    const current = await tx.query.leases.findFirst({
      where: and(eq(schema.leases.propertyId, property.id), eq(schema.leases.status, 'active')),
    });
    if (current && (current.tenantEmail === tenantEmail || (tenantUserId && current.tenantUserId === tenantUserId))) {
      if (Object.keys(depositFields).length > 0 || dueDayVal !== undefined) {
        const [updatedLease] = await tx
          .update(schema.leases)
          .set({
            ...depositFields,
            ...(dueDayVal !== undefined ? {dueDay: dueDayVal} : {}),
          })
          .where(eq(schema.leases.id, current.id))
          .returning();
        return updatedLease;
      }
      return current; // same tenant re-assigned: keep the existing tenancy
    }
    if (current) {
      await tx
        .update(schema.leases)
        .set({status: 'ended', endDate: billingToday(), endedAt: new Date()})
        .where(eq(schema.leases.id, current.id));
    }
    const [lease] = await tx
      .insert(schema.leases)
      .values({
        propertyId: property.id,
        landlordId: property.landlordId,
        platformId: property.platformId,
        tenantUserId,
        tenantEmail,
        startDate: billingToday(),
        rentAmount: String(property.price ?? 0),
        ...depositFields,
        ...(dueDayVal !== undefined ? {dueDay: dueDayVal} : {}),
      })
      .returning();
    return lease;
  });
};

/** Marks a tenancy's security deposit as held once a move-in or deposit invoice clears. */
export const markLeaseDepositHeld = async (input: {
  leaseId?: string | null;
  propertyId: string;
  depositAmount?: number | null;
  paymentMethod?: string | null;
  paymentReference?: string | null;
}) => {
  const targetLease = input.leaseId
    ? await db.query.leases.findFirst({where: eq(schema.leases.id, input.leaseId)})
    : await db.query.leases.findFirst({
        where: and(eq(schema.leases.propertyId, input.propertyId), eq(schema.leases.status, 'active')),
      });
  if (!targetLease) return null;

  const amount =
    input.depositAmount && input.depositAmount > 0
      ? input.depositAmount
      : Number(targetLease.depositAmount || 0);
  if (amount <= 0) return targetLease;

  const [updated] = await db
    .update(schema.leases)
    .set({
      depositAmount: String(amount),
      depositStatus: 'held',
      depositPaidAt: new Date(),
      ...(input.paymentMethod ? {depositPaymentMethod: input.paymentMethod} : {}),
      ...(input.paymentReference ? {depositPaymentReference: input.paymentReference} : {}),
    })
    .where(eq(schema.leases.id, targetLease.id))
    .returning();
  return updated ?? targetLease;
};

/**
 * Ends an active lease with an itemized Kenyan move-out security deposit settlement
 * (deductions for damages, repairs, cleaning, utilities, or arrears -> net refund due).
 */
export const settleLeaseOnMoveOut = async (input: {
  leaseId: string;
  deductions: MoveOutDeduction[];
  refundStatus: 'pending' | 'refunded';
  refundMethod?: 'mpesa' | 'bank' | 'cash' | null;
  refundReference?: string | null;
  moveOutNotes?: string | null;
}) => {
  const lease = await db.query.leases.findFirst({where: eq(schema.leases.id, input.leaseId)});
  if (!lease) return null;

  const depositHeld =
    lease.depositStatus === 'unpaid' || lease.depositStatus === 'none'
      ? 0
      : Number(lease.depositAmount || 0);
  const summary = calculateMoveOutSettlement(depositHeld, input.deductions);

  const effectiveRefundStatus: DepositRefundStatus =
    summary.refundDue <= 0
      ? 'settled'
      : input.refundStatus === 'refunded'
        ? 'refunded'
        : 'pending';

  const now = new Date();
  const [updated] = await db
    .update(schema.leases)
    .set({
      status: 'ended',
      endDate: billingToday(),
      endedAt: now,
      depositStatus: summary.resultingDepositStatus,
      moveOutDeductions: input.deductions,
      depositDeductionsTotal: String(summary.totalDeductions),
      depositRefundAmount: String(summary.refundDue),
      depositBalanceOwed: String(summary.tenantOwes),
      depositRefundStatus: effectiveRefundStatus,
      depositRefundMethod: effectiveRefundStatus === 'refunded' ? (input.refundMethod ?? null) : null,
      depositRefundReference: effectiveRefundStatus === 'refunded' ? (input.refundReference?.trim() || null) : null,
      depositRefundedAt: effectiveRefundStatus === 'refunded' ? now : null,
      moveOutNotes: input.moveOutNotes?.trim() || null,
    })
    .where(eq(schema.leases.id, lease.id))
    .returning();

  return {lease: updated ?? lease, summary, effectiveRefundStatus};
};

/** Ends the active lease on a unit (tenant moved out / unassigned). */
export const endLeaseForProperty = async (propertyId: string) => {
  await db
    .update(schema.leases)
    .set({status: 'ended', endDate: billingToday(), endedAt: new Date()})
    .where(and(eq(schema.leases.propertyId, propertyId), eq(schema.leases.status, 'active')));
};

/** Ends every active lease a tenant holds, optionally only with one landlord. */
export const endLeasesForTenant = async (tenantEmail: string, tenantUserId?: string | null, landlordId?: string) => {
  const email = tenantEmail.trim().toLowerCase();
  const tenantMatch = tenantUserId
    ? sql`(lower(${schema.leases.tenantEmail}) = ${email} OR ${schema.leases.tenantUserId} = ${tenantUserId})`
    : sql`lower(${schema.leases.tenantEmail}) = ${email}`;
  await db
    .update(schema.leases)
    .set({status: 'ended', endDate: billingToday(), endedAt: new Date()})
    .where(
      and(
        eq(schema.leases.status, 'active'),
        tenantMatch,
        ...(landlordId ? [eq(schema.leases.landlordId, landlordId)] : []),
      ),
    );
};

/** Due day of each property's active lease (properties without one are absent). */
export const activeLeaseDueDaysByProperty = async (propertyIds: string[]) => {
  if (propertyIds.length === 0) return new Map<string, number>();
  const rows = await db
    .select({propertyId: schema.leases.propertyId, dueDay: schema.leases.dueDay})
    .from(schema.leases)
    .where(and(inArray(schema.leases.propertyId, propertyIds), eq(schema.leases.status, 'active')));
  return new Map(rows.map((row) => [row.propertyId, row.dueDay]));
};

/** Active lease id per property, for stamping invoices. */
export const activeLeaseIdsByProperty = async (propertyIds: string[]) => {
  if (propertyIds.length === 0) return new Map<string, string>();
  const rows = await db
    .select({id: schema.leases.id, propertyId: schema.leases.propertyId})
    .from(schema.leases)
    .where(and(inArray(schema.leases.propertyId, propertyIds), eq(schema.leases.status, 'active')));
  return new Map(rows.map((row) => [row.propertyId, row.id]));
};

/**
 * A person who registered themselves starts as a house hunter (a self-chosen "tenant" role
 * grants nothing). Once they have proven they own the mailbox AND a landlord has given them
 * an active tenancy, they become a tenant so they see their rent dashboard. Runs from the
 * assignment (already-verified accounts) and from email verification (assigned first).
 */
export const promoteVerifiedTenant = async (email: string) => {
  const normalized = email.trim().toLowerCase();
  const [account] = await db
    .select({uid: schema.users.uid, role: schema.users.role, emailVerified: schema.authUser.emailVerified})
    .from(schema.users)
    .innerJoin(schema.authUser, eq(schema.authUser.id, schema.users.uid))
    .where(sql`lower(${schema.users.email}) = ${normalized}`)
    .limit(1);
  if (!account || account.role !== 'hunter' || !account.emailVerified) return false;
  const lease = await db.query.leases.findFirst({
    where: and(sql`lower(${schema.leases.tenantEmail}) = ${normalized}`, eq(schema.leases.status, 'active')),
    columns: {id: true},
  });
  if (!lease) return false;
  await db.update(schema.users).set({role: 'tenant'}).where(and(eq(schema.users.uid, account.uid), eq(schema.users.role, 'hunter')));
  await db
    .update(schema.leases)
    .set({tenantUserId: account.uid})
    .where(and(sql`lower(${schema.leases.tenantEmail}) = ${normalized}`, sql`${schema.leases.tenantUserId} is null`));
  return true;
};
