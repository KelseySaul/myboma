import type {Request} from 'express';
import type {Actor} from '../db/authz.ts';

export type ClientKind = 'web' | 'mobile';

/** Minimal shape of a Better-Auth session user, as used by requireAuth in app.ts. */
export interface AuthUser {
  id: string;
  email: string;
  emailVerified?: boolean;
  createdAt?: Date | string | null;
}

export interface AuthenticatedRequest extends Request {
  clientKind?: ClientKind;
  authUser?: AuthUser;
  profile?: UserProfileRecord;
  /** Set when a super admin is viewing as `profile` via X-Impersonate-User (read-only). */
  impersonator?: UserProfileRecord;
  /** Set when a co-manager acts as the owner (req.profile is then the owner). */
  coManager?: UserProfileRecord;
  /** The co-manager's access level in the owner's account (server/staffAccess.ts). */
  coManagerAccess?: 'full' | 'staff';
  canEditRentDestination?: boolean;
  validatedBody?: unknown;
}

export interface UserProfileRecord {
  uid: string;
  email: string;
  displayName?: string;
  role?: string;
  platformId?: string | null;
  managedByAdminId?: string | null;
  phone?: string | null;
  address?: string | null;
  mustChangePassword?: boolean;
  avatarUrl?: string | null;
  isAdmin?: boolean;
  isSuperAdmin?: boolean;
  stripeAccountId?: string | null;
  mpesaSettlementPhone?: string | null;
  mpesaSettlementShortCode?: string | null;
  mpesaAccountType?: string | null;
  mpesaPaybillNumber?: string | null;
  mpesaPaybillAccount?: string | null;
  mpesaTillNumber?: string | null;
  rentOnlineCheckoutEnabled?: boolean;
  subscriptionPlan?: string | null;
  subscriptionStatus?: string | null;
  subscriptionExpiresAt?: string | null;
  /** Units bought on top of the plan limit (shared/landlordSubscription.ts). */
  extraUnits?: number | null;
  /** Super Admin: never pays; custom limits (null = plan default, 0 = unlimited). */
  complimentary?: boolean | null;
  /** Super Admin free trial: the plan is free until this moment (shared/freeTrial.ts). */
  trialEndsAt?: string | Date | null;
  customUnitLimit?: number | null;
  customBuildingLimit?: number | null;
  /** The shared read-only demo landlord. */
  isDemo?: boolean | null;
}

/** Adapts a requireAuth-loaded profile (uid-keyed) to db/authz.ts's Actor shape (id-keyed). */
export const toActor = (profile: UserProfileRecord): Actor => ({
  id: profile.uid,
  email: profile.email,
  role: (profile.role as Actor['role']) ?? 'hunter',
  isAdmin: Boolean(profile.isAdmin),
  isSuperAdmin: Boolean(profile.isSuperAdmin),
  platformId: profile.platformId ?? null,
  managedByAdminId: profile.managedByAdminId ?? null,
});

export interface RentPaymentRecord {
  id: string;
  leaseId?: string | null;
  invoiceType?: string | null;
  depositPortion?: number | string | null;
  paymentMetadata?: Record<string, unknown> | null;
  tenantId: string;
  propertyId: string;
  landlordId: string;
  platformId?: string | null;
  amount: number | string;
  amountPaid?: number | string | null;
  lineItems?: unknown;
  status: string;
  dueDate?: string;
}
