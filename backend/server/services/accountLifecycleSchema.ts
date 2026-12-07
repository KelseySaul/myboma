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
        ADD COLUMN IF NOT EXISTS "extraUnits" integer NOT NULL DEFAULT 0
    `);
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
