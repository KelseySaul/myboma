-- Kenyan landlord direct payout methods (M-Pesa Phone / Paybill / Till + optional online checkout)
-- and full security deposit + move-out damage deduction & refund settlement tracking.

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS "mpesaAccountType" text DEFAULT 'phone',
  ADD COLUMN IF NOT EXISTS "mpesaPaybillNumber" text,
  ADD COLUMN IF NOT EXISTS "mpesaPaybillAccount" text,
  ADD COLUMN IF NOT EXISTS "mpesaTillNumber" text,
  ADD COLUMN IF NOT EXISTS "rentOnlineCheckoutEnabled" boolean NOT NULL DEFAULT false;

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
  ADD COLUMN IF NOT EXISTS "moveOutNotes" text;

-- Backfill existing active leases that already had a deposit recorded at assignment.
UPDATE public.leases
SET "depositStatus" = 'held'
WHERE "depositAmount" > 0 AND "depositStatus" = 'none';

ALTER TABLE public."rentPayments"
  ADD COLUMN IF NOT EXISTS "invoiceType" text NOT NULL DEFAULT 'rent',
  ADD COLUMN IF NOT EXISTS "depositPortion" numeric(14, 2) NOT NULL DEFAULT '0';
