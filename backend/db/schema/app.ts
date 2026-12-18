import {
  pgTable,
  pgEnum,
  uuid,
  text,
  boolean,
  timestamp,
  numeric,
  date,
  jsonb,
  unique,
  index,
  uniqueIndex,
  integer,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { authUser } from './auth';
import type { InvoiceLine, LateFeeType, RecurringCharge } from '../../../shared/billing';

// Mirrors supabase-setup.sql 1:1. Every text column that previously had a
// Postgres CHECK against a fixed set becomes a pgEnum here; everything else
// (including deliberately loose columns like properties.tenantId /
// rentPayments.tenantId, which historically hold either a uid or an email)
// keeps its original type.

export const userRoleEnum = pgEnum('user_role', ['landlord', 'tenant', 'hunter', 'admin', 'caretaker']);
export const activeSuspendedEnum = pgEnum('active_suspended_status', ['active', 'suspended']);
export const propertyTypeEnum = pgEnum('property_type', ['residential', 'commercial', 'bnb']);
export const propertyStatusEnum = pgEnum('property_status', ['available', 'rented', 'booked']);
export const maintenanceStatusEnum = pgEnum('maintenance_status', ['pending', 'in-progress', 'resolved']);
export const maintenancePriorityEnum = pgEnum('maintenance_priority', ['low', 'medium', 'high', 'urgent']);
export const caretakerReportStatusEnum = pgEnum('caretaker_report_status', ['open', 'acknowledged', 'resolved']);
export const caretakerReportCategoryEnum = pgEnum('caretaker_report_category', [
  'maintenance',
  'security',
  'cleanliness',
  'utility',
  'tenant_issue',
  'inspection',
  'other',
]);
// 'verifying' isn't in supabase-setup.sql's CHECK constraint but is genuinely used by
// the app (tenant-submitted manual receipts awaiting landlord confirmation) — see
// app.ts's /rent-payments/:paymentId/mark-manual and TenantDashboard.tsx. The checked-in
// SQL file was stale; this matches actual behavior.
export const rentPaymentStatusEnum = pgEnum('rent_payment_status', ['paid', 'pending', 'overdue', 'verifying']);
export const paymentProviderEnum = pgEnum('payment_provider', ['stripe', 'mpesa', 'manual', 'pesapal']);
export const settlementStatusEnum = pgEnum('settlement_status', ['pending', 'initiated', 'settled', 'failed']);
export const bookingStatusEnum = pgEnum('booking_status', ['pending', 'confirmed', 'cancelled']);
export const propertyManagerRoleEnum = pgEnum('property_manager_role', ['manager', 'co-owner']);
export const waitlistStatusEnum = pgEnum('waitlist_status', ['subscribed', 'unsubscribed']);
export const subscriptionStatusEnum = pgEnum('subscription_status', ['none', 'pending', 'active', 'expired', 'suspended']);
export const landlordSubPaymentChannelEnum = pgEnum('landlord_sub_payment_channel', ['mpesa', 'bank', 'stripe', 'pesapal', 'paystack']);
export const landlordSubPaymentStatusEnum = pgEnum('landlord_sub_payment_status', ['pending', 'confirmed', 'rejected']);
export const rentPayoutMethodEnum = pgEnum('rent_payout_method', ['cash', 'mpesa', 'bank']);
export const leaseStatusEnum = pgEnum('lease_status', ['active', 'ended']);

export const platforms = pgTable('platforms', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  ownerEmail: text('ownerEmail'),
  brandLogoUrl: text('brandLogoUrl'),
  brandPrimaryColor: text('brandPrimaryColor'),
  brandSecondaryColor: text('brandSecondaryColor'),
  brandFont: text('brandFont'),
  status: activeSuspendedEnum('status').notNull().default('active'),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
});

export const users = pgTable('users', {
  uid: uuid('uid').primaryKey().references(() => authUser.id, { onDelete: 'cascade' }),
  platformId: uuid('platformId').references(() => platforms.id, { onDelete: 'set null' }),
  managedByAdminId: uuid('managedByAdminId').references(() => authUser.id, { onDelete: 'set null' }),
  rentRecipientId: uuid('rentRecipientId').references(() => authUser.id, { onDelete: 'set null' }),
  email: text('email').notNull().unique(),
  displayName: text('displayName').notNull().default('User'),
  role: userRoleEnum('role').notNull().default('hunter'),
  isAdmin: boolean('isAdmin').notNull().default(false),
  isSuperAdmin: boolean('isSuperAdmin').notNull().default(false),
  phone: text('phone'),
  address: text('address'),
  avatarUrl: text('avatarUrl'),
  termsAcceptedAt: timestamp('termsAcceptedAt', { withTimezone: true }),
  termsVersion: text('termsVersion'),
  privacyVersion: text('privacyVersion'),
  stripeAccountId: text('stripeAccountId'),
  mpesaSettlementPhone: text('mpesaSettlementPhone'),
  mpesaSettlementShortCode: text('mpesaSettlementShortCode'),
  mpesaAccountType: text('mpesaAccountType').default('phone'),
  mpesaPaybillNumber: text('mpesaPaybillNumber'),
  mpesaPaybillAccount: text('mpesaPaybillAccount'),
  mpesaTillNumber: text('mpesaTillNumber'),
  rentOnlineCheckoutEnabled: boolean('rentOnlineCheckoutEnabled').notNull().default(false),
  bankName: text('bankName'),
  bankAccountNumber: text('bankAccountNumber'),
  bankAccountName: text('bankAccountName'),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
  mustChangePassword: boolean('mustChangePassword').notNull().default(false),
  status: activeSuspendedEnum('status').notNull().default('active'),
  rentPayoutMethod: rentPayoutMethodEnum('rentPayoutMethod'),
  cashPayoutNotes: text('cashPayoutNotes'),
  subscriptionPlan: text('subscriptionPlan'),
  subscriptionStatus: subscriptionStatusEnum('subscriptionStatus').notNull().default('none'),
  subscriptionExpiresAt: timestamp('subscriptionExpiresAt', { withTimezone: true }),
  registrationSource: text('registrationSource'),
  invitedByUserId: uuid('invitedByUserId').references(() => authUser.id, { onDelete: 'set null' }),
  onboardingTourVersion: text('onboardingTourVersion'),
  // Late payment penalty policy, applied once per invoice by the daily job (shared/billing.ts).
  lateFeeType: text('lateFeeType').$type<LateFeeType>().notNull().default('none'),
  lateFeeValue: numeric('lateFeeValue', { precision: 14, scale: 2 }).notNull().default('0'),
  lateFeeGraceDays: integer('lateFeeGraceDays').notNull().default(5),
  // Rent reminders and receipts also go out by SMS when the platform has an SMS provider.
  smsNotificationsEnabled: boolean('smsNotificationsEnabled').notNull().default(true),
  // Share of collections an agency keeps when it manages this landlord (set by the agency).
  managementFeePercent: numeric('managementFeePercent', { precision: 5, scale: 2 }).notNull().default('0'),
  // Units bought on top of the plan's limit; billed with every renewal (shared/landlordSubscription.ts).
  extraUnits: integer('extraUnits').notNull().default(0),
  // Set by a Super Admin: the account never pays (plan never expires, no renewal prompts).
  complimentary: boolean('complimentary').notNull().default(false),
  // Set by a Super Admin: the plan is a free trial ending at this moment (shared/freeTrial.ts).
  // The account pauses then until the owner picks a plan; paying clears it.
  trialEndsAt: timestamp('trialEndsAt', { withTimezone: true }),
  // Super Admin overrides of the plan's limits. null = plan default, 0 = unlimited.
  customUnitLimit: integer('customUnitLimit'),
  customBuildingLimit: integer('customBuildingLimit'),
  // The shared public demo landlord: strictly read-only (blocked in requireAuth and /api/auth).
  isDemo: boolean('isDemo').notNull().default(false),
  // Self-service account deletion: the account is archived (signed out, hidden from listings)
  // when requested and permanently deleted by the daily job once deletionScheduledFor passes.
  // Signing back in before then offers to restore it.
  deletionRequestedAt: timestamp('deletionRequestedAt', { withTimezone: true }),
  deletionScheduledFor: timestamp('deletionScheduledFor', { withTimezone: true }),
}, (t) => [
  index('users_platform_idx').on(t.platformId),
  index('users_managed_by_idx').on(t.managedByAdminId),
  index('users_email_lower_idx').on(sql`lower(${t.email})`),
  index('users_role_status_idx').on(t.role, t.status),
  index('users_platform_created_idx').on(t.platformId, t.createdAt),
  index('users_phone_idx').on(t.phone),
  index('users_sub_status_expires_idx').on(t.subscriptionStatus, t.subscriptionExpiresAt),
  index('users_deletion_scheduled_idx').on(t.deletionScheduledFor).where(sql`"deletionScheduledFor" IS NOT NULL`),
]);

export const buildings = pgTable('buildings', {
  id: uuid('id').primaryKey().defaultRandom(),
  platformId: uuid('platformId').references(() => platforms.id, { onDelete: 'cascade' }),
  landlordId: uuid('landlordId').notNull().references(() => users.uid, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  address: text('address'),
  latitude: numeric('latitude', { precision: 9, scale: 6 }),
  longitude: numeric('longitude', { precision: 9, scale: 6 }),
  // KES per unit (m³) for metered water billed from meter readings.
  waterRatePerUnit: numeric('waterRatePerUnit', { precision: 14, scale: 2 }),
  // Overrides the landlord's management fee for this building when set.
  managementFeePercent: numeric('managementFeePercent', { precision: 5, scale: 2 }),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('buildings_landlord_idx').on(t.landlordId),
  index('buildings_platform_idx').on(t.platformId),
  index('buildings_landlord_created_idx').on(t.landlordId, t.createdAt),
]);

export const properties = pgTable('properties', {
  id: uuid('id').primaryKey().defaultRandom(),
  platformId: uuid('platformId').references(() => platforms.id, { onDelete: 'cascade' }),
  landlordId: uuid('landlordId').notNull().references(() => users.uid, { onDelete: 'cascade' }),
  buildingId: uuid('buildingId').references(() => buildings.id, { onDelete: 'set null' }),
  unitNumber: text('unitNumber'),
  title: text('title').notNull(),
  description: text('description'),
  type: propertyTypeEnum('type').notNull(),
  price: numeric('price', { precision: 14, scale: 2 }).notNull(),
  location: text('location').notNull(),
  images: text('images').array().notNull().default([]),
  status: propertyStatusEnum('status').notNull().default('available'),
  amenities: text('amenities').array().notNull().default([]),
  // Historically loose: holds either a uid or an email. Preserved as-is.
  tenantId: text('tenantId'),
  // Fixed monthly charges added to every rent invoice (service charge, garbage, parking…).
  recurringCharges: jsonb('recurringCharges').$type<RecurringCharge[]>().notNull().default(sql`'[]'::jsonb`),
  // The account number tenants type on the landlord's Paybill; matched by the C2B webhook.
  accountRef: text('accountRef'),
  // Reachable number the MyBoma team calls to verify the listing before it goes public.
  contactPhone: text('contactPhone'),
  // Set by a super admin once the listing is verified; only verified units with at least
  // two photos appear on the public homepage feed. Everything else works without it.
  listingVerifiedAt: timestamp('listingVerifiedAt', { withTimezone: true }),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('properties_landlord_idx').on(t.landlordId),
  index('properties_platform_idx').on(t.platformId),
  index('properties_building_idx').on(t.buildingId),
  index('properties_status_created_idx').on(t.status, t.createdAt),
  index('properties_tenant_lower_idx').on(sql`lower(${t.tenantId})`),
  index('properties_landlord_status_idx').on(t.landlordId, t.status),
  index('properties_platform_status_created_idx').on(t.platformId, t.status, t.createdAt),
  index('properties_type_status_idx').on(t.type, t.status),
  index('properties_pending_verification_idx').on(t.createdAt).where(sql`"listingVerifiedAt" IS NULL`),
]);

export const maintenanceRequests = pgTable('maintenanceRequests', {
  id: uuid('id').primaryKey().defaultRandom(),
  platformId: uuid('platformId').references(() => platforms.id, { onDelete: 'cascade' }),
  tenantId: uuid('tenantId').notNull().references(() => users.uid, { onDelete: 'cascade' }),
  propertyId: uuid('propertyId').notNull().references(() => properties.id, { onDelete: 'cascade' }),
  landlordId: uuid('landlordId').notNull().references(() => users.uid, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  description: text('description').notNull(),
  status: maintenanceStatusEnum('status').notNull().default('pending'),
  priority: maintenancePriorityEnum('priority').notNull().default('medium'),
  resolutionNotes: text('resolutionNotes'),
  updatedById: uuid('updatedById').references(() => users.uid, { onDelete: 'set null' }),
  updatedAt: timestamp('updatedAt', { withTimezone: true }),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('maintenance_landlord_idx').on(t.landlordId),
  index('maintenance_property_idx').on(t.propertyId),
  index('maintenance_tenant_idx').on(t.tenantId),
  index('maintenance_landlord_status_created_idx').on(t.landlordId, t.status, t.createdAt),
  index('maintenance_platform_status_idx').on(t.platformId, t.status),
  index('maintenance_property_status_idx').on(t.propertyId, t.status),
]);

export const caretakerReports = pgTable('caretaker_reports', {
  id: uuid('id').primaryKey().defaultRandom(),
  platformId: uuid('platformId').references(() => platforms.id, { onDelete: 'cascade' }),
  landlordId: uuid('landlordId').notNull().references(() => users.uid, { onDelete: 'cascade' }),
  caretakerId: uuid('caretakerId').notNull().references(() => users.uid, { onDelete: 'cascade' }),
  propertyId: uuid('propertyId').references(() => properties.id, { onDelete: 'set null' }),
  buildingId: uuid('buildingId').references(() => buildings.id, { onDelete: 'set null' }),
  category: caretakerReportCategoryEnum('category').notNull().default('maintenance'),
  priority: maintenancePriorityEnum('priority').notNull().default('medium'),
  title: text('title').notNull(),
  description: text('description').notNull(),
  images: text('images').array().notNull().default([]),
  status: caretakerReportStatusEnum('status').notNull().default('open'),
  landlordNotes: text('landlordNotes'),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updatedAt', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('caretaker_reports_landlord_status_created_idx').on(t.landlordId, t.status, t.createdAt),
  index('caretaker_reports_caretaker_created_idx').on(t.caretakerId, t.createdAt),
  index('caretaker_reports_property_idx').on(t.propertyId),
  index('caretaker_reports_building_idx').on(t.buildingId),
]);

export const rentPayments = pgTable('rentPayments', {
  id: uuid('id').primaryKey().defaultRandom(),
  platformId: uuid('platformId').references(() => platforms.id, { onDelete: 'cascade' }),
  // Historically loose: holds either a uid or an email. Preserved as-is.
  tenantId: text('tenantId').notNull(),
  propertyId: uuid('propertyId').notNull().references(() => properties.id, { onDelete: 'cascade' }),
  landlordId: uuid('landlordId').notNull().references(() => users.uid, { onDelete: 'cascade' }),
  amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
  // Itemised charges; `amount` is always their sum. Empty on invoices that predate line items.
  lineItems: jsonb('lineItems').$type<InvoiceLine[]>().notNull().default(sql`'[]'::jsonb`),
  // Running total received against this invoice. Partial payments keep status pending/overdue.
  amountPaid: numeric('amountPaid', { precision: 14, scale: 2 }).notNull().default('0'),
  lateFeeAppliedAt: timestamp('lateFeeAppliedAt', { withTimezone: true }),
  invoiceType: text('invoiceType').notNull().default('rent'),
  depositPortion: numeric('depositPortion', { precision: 14, scale: 2 }).notNull().default('0'),
  status: rentPaymentStatusEnum('status').notNull().default('pending'),
  dueDate: date('dueDate').notNull(),
  paidAt: timestamp('paidAt', { withTimezone: true }),
  receiptUrl: text('receiptUrl'),
  paymentProvider: paymentProviderEnum('paymentProvider'),
  providerReference: text('providerReference'),
  providerCheckoutRequestId: text('providerCheckoutRequestId'),
  providerMerchantRequestId: text('providerMerchantRequestId'),
  paymentMetadata: jsonb('paymentMetadata').notNull().default({}),
  // The tenancy this invoice bills. Nullable for invoices created before leases existed.
  leaseId: uuid('leaseId').references((): AnyPgColumn => leases.id, { onDelete: 'set null' }),
  settlementStatus: settlementStatusEnum('settlementStatus'),
  settlementReference: text('settlementReference'),
  settledAt: timestamp('settledAt', { withTimezone: true }),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('rent_payments_landlord_due_idx').on(t.landlordId, t.dueDate),
  index('rent_payments_landlord_status_due_idx').on(t.landlordId, t.status, t.dueDate),
  index('rent_payments_platform_status_paid_idx').on(t.platformId, t.status, t.paidAt),
  index('rent_payments_lease_idx').on(t.leaseId),
  index('rent_payments_property_idx').on(t.propertyId),
  index('rent_payments_tenant_lower_idx').on(sql`lower(${t.tenantId})`),
  index('rent_payments_status_due_idx').on(t.status, t.dueDate),
  index('rent_payments_checkout_idx').on(t.providerCheckoutRequestId),
  index('rent_payments_merchant_idx').on(t.providerMerchantRequestId),
  // One invoice per tenancy per billing month. Makes concurrent invoice syncs safe
  // (inserts use ON CONFLICT DO NOTHING). See backend/migrations/05-* for the dedupe step.
  uniqueIndex('rent_payments_one_per_month_uq').on(
    t.propertyId,
    sql`lower(${t.tenantId})`,
    sql`date_trunc('month', ${t.dueDate}::timestamp)`,
  ),
]);

export const bookings = pgTable('bookings', {
  id: uuid('id').primaryKey().defaultRandom(),
  platformId: uuid('platformId').references(() => platforms.id, { onDelete: 'cascade' }),
  hunterId: uuid('hunterId').notNull().references(() => users.uid, { onDelete: 'cascade' }),
  propertyId: uuid('propertyId').notNull().references(() => properties.id, { onDelete: 'cascade' }),
  landlordId: uuid('landlordId').notNull().references(() => users.uid, { onDelete: 'cascade' }),
  startDate: date('startDate').notNull(),
  endDate: date('endDate').notNull(),
  totalPrice: numeric('totalPrice', { precision: 14, scale: 2 }).notNull(),
  status: bookingStatusEnum('status').notNull().default('confirmed'),
  paymentReference: text('paymentReference'),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('bookings_landlord_idx').on(t.landlordId),
  index('bookings_property_idx').on(t.propertyId),
  index('bookings_hunter_idx').on(t.hunterId),
]);

export const expenses = pgTable('expenses', {
  id: uuid('id').primaryKey().defaultRandom(),
  platformId: uuid('platformId').references(() => platforms.id, { onDelete: 'cascade' }),
  landlordId: uuid('landlordId').notNull().references(() => users.uid, { onDelete: 'cascade' }),
  propertyId: uuid('propertyId').references(() => properties.id, { onDelete: 'set null' }),
  category: text('category').notNull().default('general'),
  description: text('description').notNull(),
  amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
  expenseDate: date('expenseDate').notNull().defaultNow(),
  receiptUrl: text('receiptUrl'),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('expenses_landlord_idx').on(t.landlordId),
  index('expenses_property_idx').on(t.propertyId),
]);

export const notifications = pgTable('notifications', {
  id: uuid('id').primaryKey().defaultRandom(),
  platformId: uuid('platformId').references(() => platforms.id, { onDelete: 'cascade' }),
  recipientEmail: text('recipientEmail').notNull(),
  type: text('type'),
  title: text('title').notNull(),
  message: text('message'),
  propertyId: uuid('propertyId').references(() => properties.id, { onDelete: 'set null' }),
  read: boolean('read').notNull().default(false),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('notifications_recipient_read_idx').on(sql`lower(${t.recipientEmail})`, t.read),
  index('notifications_recipient_created_idx').on(sql`lower(${t.recipientEmail})`, t.createdAt),
  index('notifications_property_idx').on(t.propertyId),
]);

export const invitations = pgTable('invitations', {
  email: text('email').primaryKey(),
  platformId: uuid('platformId').references(() => platforms.id, { onDelete: 'cascade' }),
  displayName: text('displayName'),
  phone: text('phone'),
  role: userRoleEnum('role').notNull().default('tenant'),
  landlordId: uuid('landlordId').references(() => users.uid, { onDelete: 'cascade' }),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('invitations_landlord_idx').on(t.landlordId),
  index('invitations_landlord_created_idx').on(t.landlordId, t.createdAt),
  index('invitations_platform_idx').on(t.platformId),
]);

export const propertyManagers = pgTable('property_managers', {
  id: uuid('id').primaryKey().defaultRandom(),
  propertyId: uuid('propertyId').notNull().references(() => properties.id, { onDelete: 'cascade' }),
  userId: uuid('userId').notNull().references(() => users.uid, { onDelete: 'cascade' }),
  landlordId: uuid('landlordId').notNull().references(() => users.uid, { onDelete: 'cascade' }),
  role: propertyManagerRoleEnum('role').notNull().default('manager'),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  unique().on(table.propertyId, table.userId),
  index('property_managers_user_idx').on(table.userId),
  index('property_managers_landlord_idx').on(table.landlordId),
  index('property_managers_property_idx').on(table.propertyId),
]);

/**
 * People a landlord trusts to manage their whole portfolio (e.g. a spouse). The co-manager
 * signs in with their own account, accepts the emailed invite, and can then act as the owner
 * (requireAuth swaps in the owner's profile when X-Act-As matches an active row).
 */
export const coManagers = pgTable('co_managers', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerId: uuid('ownerId').notNull().references(() => users.uid, { onDelete: 'cascade' }),
  email: text('email').notNull(),
  displayName: text('displayName'),
  memberId: uuid('memberId').references(() => users.uid, { onDelete: 'cascade' }),
  inviteTokenHash: text('inviteTokenHash'),
  status: text('status').$type<'pending' | 'active'>().notNull().default('pending'),
  // 'full' = the whole portfolio, as the owner; 'staff' = day-to-day work only (server/staffAccess.ts).
  access: text('access').$type<'full' | 'staff'>().notNull().default('staff'),
  canEditRentDestination: boolean('canEditRentDestination').notNull().default(false),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
  acceptedAt: timestamp('acceptedAt', { withTimezone: true }),
}, (t) => [
  uniqueIndex('co_managers_owner_email_uq').on(t.ownerId, sql`lower(${t.email})`),
  index('co_managers_member_idx').on(t.memberId),
]);

export const auditLogs = pgTable('audit_logs', {
  id: uuid('id').primaryKey().defaultRandom(),
  platformId: uuid('platformId').references(() => platforms.id, { onDelete: 'set null' }),
  userId: uuid('userId').references(() => authUser.id, { onDelete: 'set null' }),
  userEmail: text('userEmail'),
  action: text('action').notNull(),
  resource: text('resource'),
  resourceId: text('resourceId'),
  metadata: jsonb('metadata'),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('audit_logs_created_idx').on(t.createdAt),
  index('audit_logs_user_idx').on(t.userId),
  index('audit_logs_platform_created_idx').on(t.platformId, t.createdAt),
  index('audit_logs_email_created_idx').on(sql`lower(${t.userEmail})`, t.createdAt),
]);

export const waitlistSignups = pgTable('waitlistSignups', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull().unique(),
  source: text('source').notNull().default('landing-page'),
  status: waitlistStatusEnum('status').notNull().default('subscribed'),
  unsubscribeToken: uuid('unsubscribeToken').notNull().defaultRandom(),
  consentAt: timestamp('consentAt', { withTimezone: true }).notNull().defaultNow(),
  unsubscribedAt: timestamp('unsubscribedAt', { withTimezone: true }),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updatedAt', { withTimezone: true }).notNull().defaultNow(),
});

export const landlordSubscriptionPayments = pgTable('landlordSubscriptionPayments', {
  id: uuid('id').primaryKey().defaultRandom(),
  landlordId: uuid('landlordId').notNull().references(() => users.uid, { onDelete: 'cascade' }),
  plan: text('plan').notNull(),
  providerCheckoutRequestId: text('providerCheckoutRequestId'),
  paymentProvider: text('paymentProvider'),
  amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
  paymentChannel: landlordSubPaymentChannelEnum('paymentChannel').notNull(),
  paymentReference: text('paymentReference').notNull(),
  status: landlordSubPaymentStatusEnum('status').notNull().default('confirmed'),
  receiptNumber: text('receiptNumber').notNull().unique(),
  receiptText: text('receiptText'),
  periodStart: timestamp('periodStart', { withTimezone: true }).notNull().defaultNow(),
  periodEnd: timestamp('periodEnd', { withTimezone: true }).notNull(),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('landlord_sub_payments_landlord_idx').on(t.landlordId),
  index('landlord_sub_payments_checkout_idx').on(t.providerCheckoutRequestId),
]);

/**
 * One row per provider checkout attempt (Stripe session, Pesapal order, M-Pesa STK push).
 * Previously every attempt overwrote rentPayments.providerCheckoutRequestId, so a payment
 * completed on an earlier attempt could no longer be matched to its invoice. Callbacks now
 * resolve the invoice through this ledger; providerReference is unique so a provider
 * reference can never be attached to two invoices.
 */
export const paymentAttempts = pgTable('payment_attempts', {
  id: uuid('id').primaryKey().defaultRandom(),
  rentPaymentId: uuid('rentPaymentId').references(() => rentPayments.id, { onDelete: 'cascade' }),
  provider: paymentProviderEnum('provider').notNull(),
  providerReference: text('providerReference').notNull().unique(),
  merchantReference: text('merchantReference'),
  amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
  status: text('status').notNull().default('pending'),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('payment_attempts_rent_payment_idx').on(t.rentPaymentId),
  index('payment_attempts_merchant_idx').on(t.merchantReference),
]);

/**
 * A tenancy: who rents which unit, from when, on what terms. Replaces the overloaded
 * properties.tenantId text column (email OR uid) as the source of truth for the
 * tenant relationship. `tenantUserId` is the normalized reference (set as soon as the
 * tenant has an account); `tenantEmail` is kept for invited tenants who haven't signed up.
 * properties.tenantId / rentPayments.tenantId remain as denormalized legacy references
 * so existing clients keep working.
 */
export const leases = pgTable('leases', {
  id: uuid('id').primaryKey().defaultRandom(),
  platformId: uuid('platformId').references(() => platforms.id, { onDelete: 'cascade' }),
  propertyId: uuid('propertyId').notNull().references(() => properties.id, { onDelete: 'cascade' }),
  landlordId: uuid('landlordId').notNull().references(() => users.uid, { onDelete: 'cascade' }),
  tenantUserId: uuid('tenantUserId').references(() => users.uid, { onDelete: 'set null' }),
  tenantEmail: text('tenantEmail').notNull(),
  status: leaseStatusEnum('status').notNull().default('active'),
  startDate: date('startDate').notNull(),
  endDate: date('endDate'),
  rentAmount: numeric('rentAmount', { precision: 14, scale: 2 }).notNull(),
  dueDay: integer('dueDay').notNull().default(1),
  depositAmount: numeric('depositAmount', { precision: 14, scale: 2 }).notNull().default('0'),
  depositStatus: text('depositStatus').notNull().default('none'),
  depositPaidAt: timestamp('depositPaidAt', { withTimezone: true }),
  depositPaymentMethod: text('depositPaymentMethod'),
  depositPaymentReference: text('depositPaymentReference'),
  moveOutDeductions: jsonb('moveOutDeductions').$type<Array<{ id: string; category: string; description: string; amount: number }>>().notNull().default(sql`'[]'::jsonb`),
  depositDeductionsTotal: numeric('depositDeductionsTotal', { precision: 14, scale: 2 }).notNull().default('0'),
  depositRefundAmount: numeric('depositRefundAmount', { precision: 14, scale: 2 }).notNull().default('0'),
  depositBalanceOwed: numeric('depositBalanceOwed', { precision: 14, scale: 2 }).notNull().default('0'),
  depositRefundStatus: text('depositRefundStatus').notNull().default('none'),
  depositRefundMethod: text('depositRefundMethod'),
  depositRefundReference: text('depositRefundReference'),
  depositRefundedAt: timestamp('depositRefundedAt', { withTimezone: true }),
  moveOutNotes: text('moveOutNotes'),
  // Scheduled rent increase: rent rises by escalationPercent every escalationIntervalMonths.
  escalationPercent: numeric('escalationPercent', { precision: 5, scale: 2 }).notNull().default('0'),
  escalationIntervalMonths: integer('escalationIntervalMonths').notNull().default(12),
  nextEscalationDate: date('nextEscalationDate'),
  // The escalation date the tenant was last given advance notice for.
  escalationNoticeSentFor: date('escalationNoticeSentFor'),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
  endedAt: timestamp('endedAt', { withTimezone: true }),
}, (t) => [
  // At most one active tenancy per unit.
  uniqueIndex('leases_one_active_per_property_uq').on(t.propertyId).where(sql`${t.status} = 'active'`),
  index('leases_tenant_user_idx').on(t.tenantUserId),
  index('leases_tenant_email_idx').on(sql`lower(${t.tenantEmail})`),
  index('leases_landlord_idx').on(t.landlordId),
  index('leases_landlord_status_idx').on(t.landlordId, t.status),
  index('leases_property_status_idx').on(t.propertyId, t.status),
]);

export const membershipRoleEnum = pgEnum('membership_role', ['owner', 'admin', 'manager', 'landlord', 'tenant', 'member']);

/**
 * Who belongs to which platform (organization), and as what. Replaces the single
 * users.platformId column as the long-term source of truth: a person can belong to more
 * than one platform (e.g. a tenant of two agencies), and staff roles (owner, admin,
 * manager) are explicit instead of being inferred from isAdmin/role. users.platformId is
 * kept in sync as the user's primary platform while authorization migrates.
 */
export const platformMemberships = pgTable('platform_memberships', {
  id: uuid('id').primaryKey().defaultRandom(),
  platformId: uuid('platformId').notNull().references(() => platforms.id, { onDelete: 'cascade' }),
  userId: uuid('userId').notNull().references(() => users.uid, { onDelete: 'cascade' }),
  role: membershipRoleEnum('role').notNull().default('member'),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  unique('platform_memberships_platform_user_uq').on(t.platformId, t.userId),
  index('platform_memberships_user_idx').on(t.userId),
]);

/**
 * Dynamic prepaid subscription plans editable by Super Admins (prices, unit limits,
 * building limits, feature flags, and unlimited custom tiers).
 */
export const subscriptionPlans = pgTable('subscription_plans', {
  id: text('id').primaryKey(),
  label: text('label').notNull(),
  badge: text('badge'),
  audienceType: text('audienceType').notNull().default('landlord'),
  description: text('description').notNull().default(''),
  monthlyPriceKes: integer('monthlyPriceKes').notNull().default(0),
  quarterlyPriceKes: integer('quarterlyPriceKes'),
  yearlyPriceKes: integer('yearlyPriceKes'),
  maxListings: integer('maxListings'),
  maxBuildings: integer('maxBuildings'),
  // Monthly price of one extra unit; null = derived from the plan price.
  extraUnitPriceKes: integer('extraUnitPriceKes'),
  maintenanceHub: boolean('maintenanceHub').notNull().default(true),
  caretakerAccess: boolean('caretakerAccess').notNull().default(false),
  agencyAccess: boolean('agencyAccess').notNull().default(false),
  highlights: jsonb('highlights').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  sortOrder: integer('sortOrder').notNull().default(0),
  isActive: boolean('isActive').notNull().default(true),
  isSystem: boolean('isSystem').notNull().default(false),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updatedAt', { withTimezone: true }).notNull().defaultNow(),
});

export const meterUtilityEnum = pgEnum('meter_utility', ['water', 'electricity']);

/**
 * One meter reading per unit per utility per period. Consumption is billed as a line item
 * onto the tenant's open invoice (rentPaymentId); a reading is never billed twice.
 */
export const meterReadings = pgTable('meter_readings', {
  id: uuid('id').primaryKey().defaultRandom(),
  platformId: uuid('platformId').references(() => platforms.id, { onDelete: 'cascade' }),
  landlordId: uuid('landlordId').notNull().references(() => users.uid, { onDelete: 'cascade' }),
  propertyId: uuid('propertyId').notNull().references(() => properties.id, { onDelete: 'cascade' }),
  utility: meterUtilityEnum('utility').notNull().default('water'),
  readingDate: date('readingDate').notNull(),
  previousReading: numeric('previousReading', { precision: 14, scale: 2 }).notNull(),
  currentReading: numeric('currentReading', { precision: 14, scale: 2 }).notNull(),
  units: numeric('units', { precision: 14, scale: 2 }).notNull(),
  ratePerUnit: numeric('ratePerUnit', { precision: 14, scale: 2 }).notNull(),
  amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
  rentPaymentId: uuid('rentPaymentId').references(() => rentPayments.id, { onDelete: 'set null' }),
  recordedById: uuid('recordedById').references(() => users.uid, { onDelete: 'set null' }),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('meter_readings_property_utility_date_idx').on(t.propertyId, t.utility, t.readingDate),
  index('meter_readings_landlord_date_idx').on(t.landlordId, t.readingDate),
]);

export const paybillTransactionStatusEnum = pgEnum('paybill_transaction_status', ['matched', 'unmatched', 'ignored']);

/**
 * Every payment Safaricom reports to a landlord's Paybill/Till (C2B confirmation). Money a
 * tenant pays without an STK prompt lands here, is matched to a unit by the account number,
 * and allocated to that tenant's open invoices. Unmatched rows wait for the landlord.
 */
export const paybillTransactions = pgTable('paybill_transactions', {
  id: uuid('id').primaryKey().defaultRandom(),
  platformId: uuid('platformId').references(() => platforms.id, { onDelete: 'cascade' }),
  landlordId: uuid('landlordId').notNull().references(() => users.uid, { onDelete: 'cascade' }),
  transId: text('transId').notNull().unique(),
  // 'mpesa' (STK / Paybill confirmation) or 'bank' / 'mpesa_statement' (imported statement).
  source: text('source').notNull().default('mpesa'),
  transTime: timestamp('transTime', { withTimezone: true }),
  amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
  shortCode: text('shortCode'),
  billRefNumber: text('billRefNumber'),
  msisdn: text('msisdn'),
  payerName: text('payerName'),
  status: paybillTransactionStatusEnum('status').notNull().default('unmatched'),
  propertyId: uuid('propertyId').references(() => properties.id, { onDelete: 'set null' }),
  tenantRef: text('tenantRef'),
  allocations: jsonb('allocations').$type<Array<{ invoiceId: string; applied: number }>>().notNull().default(sql`'[]'::jsonb`),
  creditAmount: numeric('creditAmount', { precision: 14, scale: 2 }).notNull().default('0'),
  resolvedById: uuid('resolvedById').references(() => users.uid, { onDelete: 'set null' }),
  resolvedAt: timestamp('resolvedAt', { withTimezone: true }),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('paybill_transactions_landlord_status_created_idx').on(t.landlordId, t.status, t.createdAt),
  index('paybill_transactions_property_idx').on(t.propertyId),
]);

/** Money an agency remitted to a landlord it manages (net of its management fee). */
export const ownerPayouts = pgTable('owner_payouts', {
  id: uuid('id').primaryKey().defaultRandom(),
  platformId: uuid('platformId').references(() => platforms.id, { onDelete: 'cascade' }),
  landlordId: uuid('landlordId').notNull().references(() => users.uid, { onDelete: 'cascade' }),
  paidById: uuid('paidById').references(() => users.uid, { onDelete: 'set null' }),
  amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
  paidOn: date('paidOn').notNull(),
  method: text('method').notNull().default('bank'),
  reference: text('reference'),
  notes: text('notes'),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('owner_payouts_landlord_paid_idx').on(t.landlordId, t.paidOn),
]);
