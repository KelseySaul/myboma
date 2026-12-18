import {sql} from 'drizzle-orm';
import {rootDb} from '../../db/client.ts';

let ensured = false;
let ensurePromise: Promise<void> | null = null;

/**
 * Idempotently guarantees the explicit `registrationSource` and `invitedByUserId` columns
 * exist on `public.users` so Render deploys never crash before manual SQL migrations run.
 */
export async function ensureAccountLifecycleColumns(): Promise<void> {
  if (ensured) return;
  if (ensurePromise) return ensurePromise;

  ensurePromise = (async () => {
    await rootDb.execute(sql`
      ALTER TABLE public.users
        ADD COLUMN IF NOT EXISTS "registrationSource" text,
        ADD COLUMN IF NOT EXISTS "invitedByUserId" uuid,
        ADD COLUMN IF NOT EXISTS "onboardingTourVersion" text,
        ADD COLUMN IF NOT EXISTS "mpesaAccountType" text DEFAULT 'phone',
        ADD COLUMN IF NOT EXISTS "mpesaPaybillNumber" text,
        ADD COLUMN IF NOT EXISTS "mpesaPaybillAccount" text,
        ADD COLUMN IF NOT EXISTS "mpesaTillNumber" text,
        ADD COLUMN IF NOT EXISTS "rentOnlineCheckoutEnabled" boolean NOT NULL DEFAULT false,
        ADD COLUMN IF NOT EXISTS "extraUnits" integer NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS "complimentary" boolean NOT NULL DEFAULT false,
        ADD COLUMN IF NOT EXISTS "trialEndsAt" timestamptz,
        ADD COLUMN IF NOT EXISTS "customUnitLimit" integer,
        ADD COLUMN IF NOT EXISTS "customBuildingLimit" integer,
        ADD COLUMN IF NOT EXISTS "isDemo" boolean NOT NULL DEFAULT false,
        ADD COLUMN IF NOT EXISTS "deletionRequestedAt" timestamptz,
        ADD COLUMN IF NOT EXISTS "deletionScheduledFor" timestamptz
    `);
    // Self-service account deletion (backend/migrations/23-account-deletion.sql).
    await rootDb.execute(sql`
      CREATE INDEX IF NOT EXISTS users_deletion_scheduled_idx
        ON public.users ("deletionScheduledFor") WHERE "deletionScheduledFor" IS NOT NULL
    `);
    // Landlord co-managers (backend/migrations/20-complimentary-comanagers-demo.sql).
    await rootDb.execute(sql`
      CREATE TABLE IF NOT EXISTS public.co_managers (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "ownerId" uuid NOT NULL REFERENCES public.users(uid) ON DELETE CASCADE,
        email text NOT NULL,
        "displayName" text,
        "memberId" uuid REFERENCES public.users(uid) ON DELETE CASCADE,
        "inviteTokenHash" text,
        status text NOT NULL DEFAULT 'pending',
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "acceptedAt" timestamptz
      )
    `);
    // Team access levels (backend/migrations/25-team-staff-access.sql).
    await rootDb.execute(sql`ALTER TABLE public.co_managers ADD COLUMN IF NOT EXISTS access text NOT NULL DEFAULT 'staff'`);
    await rootDb.execute(sql`ALTER TABLE public.co_managers
      ALTER COLUMN access SET DEFAULT 'staff',
      ADD COLUMN IF NOT EXISTS "canEditRentDestination" boolean NOT NULL DEFAULT false`);
    await rootDb.execute(sql`
      CREATE UNIQUE INDEX IF NOT EXISTS co_managers_owner_email_uq ON public.co_managers ("ownerId", lower(email))
    `);
    await rootDb.execute(sql`
      CREATE INDEX IF NOT EXISTS co_managers_member_idx ON public.co_managers ("memberId")
    `);
    // Paystack as a subscription payment channel (backend/migrations/21-paystack.sql).
    await rootDb.execute(sql`ALTER TYPE public.landlord_sub_payment_channel ADD VALUE IF NOT EXISTS 'paystack'`);
    // Extra units (backend/migrations/19-extra-units.sql).
    await rootDb.execute(sql`
      ALTER TABLE IF EXISTS public.subscription_plans
        ADD COLUMN IF NOT EXISTS "extraUnitPriceKes" integer
    `);
    await rootDb.execute(sql`
      ALTER TABLE public.platforms
        ADD COLUMN IF NOT EXISTS "brandFont" text
    `);
    await rootDb.execute(sql`
      ALTER TABLE public.leases
        ADD COLUMN IF NOT EXISTS "depositStatus" text NOT NULL DEFAULT 'none',
        ADD COLUMN IF NOT EXISTS "depositPaidAt" timestamptz,
        ADD COLUMN IF NOT EXISTS "depositPaymentMethod" text,
        ADD COLUMN IF NOT EXISTS "depositPaymentReference" text,
        ADD COLUMN IF NOT EXISTS "moveOutDeductions" jsonb NOT NULL DEFAULT '[]'::jsonb,
        ADD COLUMN IF NOT EXISTS "depositDeductionsTotal" numeric(14, 2) NOT NULL DEFAULT '0',
        ADD COLUMN IF NOT EXISTS "depositRefundAmount" numeric(14, 2) NOT NULL DEFAULT '0',
        ADD COLUMN IF NOT EXISTS "depositBalanceOwed" numeric(14, 2) NOT NULL DEFAULT '0',
        ADD COLUMN IF NOT EXISTS "depositRefundStatus" text NOT NULL DEFAULT 'none',
        ADD COLUMN IF NOT EXISTS "depositRefundMethod" text,
        ADD COLUMN IF NOT EXISTS "depositRefundReference" text,
        ADD COLUMN IF NOT EXISTS "depositRefundedAt" timestamptz,
        ADD COLUMN IF NOT EXISTS "moveOutNotes" text
    `);
    await rootDb.execute(sql`
      UPDATE public.leases
      SET "depositStatus" = 'held'
      WHERE "depositAmount" > 0 AND "depositStatus" = 'none'
    `);
    await rootDb.execute(sql`
      ALTER TABLE public."rentPayments"
        ADD COLUMN IF NOT EXISTS "invoiceType" text NOT NULL DEFAULT 'rent',
        ADD COLUMN IF NOT EXISTS "depositPortion" numeric(14, 2) NOT NULL DEFAULT '0'
    `);
    await rootDb.execute(sql`
      CREATE INDEX IF NOT EXISTS users_registration_source_idx
        ON public.users ("registrationSource")
    `);
    ensured = true;
  })().finally(() => {
    ensurePromise = null;
  });

  return ensurePromise;
}
