-- Billing engine: itemised invoices, partial payments, recurring unit charges, metered
-- utilities, late fees and automatic Paybill (M-Pesa C2B) reconciliation.
-- Idempotent: safe to run more than once. Matches backend/db/schema/app.ts.

ALTER TABLE public."rentPayments"
  ADD COLUMN IF NOT EXISTS "lineItems" jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS "amountPaid" numeric(14, 2) NOT NULL DEFAULT '0',
  ADD COLUMN IF NOT EXISTS "lateFeeAppliedAt" timestamptz;

-- Invoices already paid in full keep reading as fully paid.
UPDATE public."rentPayments" SET "amountPaid" = "amount" WHERE status = 'paid' AND "amountPaid" = 0;

ALTER TABLE public.properties
  ADD COLUMN IF NOT EXISTS "recurringCharges" jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS "accountRef" text;

ALTER TABLE public.buildings
  ADD COLUMN IF NOT EXISTS "waterRatePerUnit" numeric(14, 2);

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS "lateFeeType" text NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS "lateFeeValue" numeric(14, 2) NOT NULL DEFAULT '0',
  ADD COLUMN IF NOT EXISTS "lateFeeGraceDays" integer NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS "smsNotificationsEnabled" boolean NOT NULL DEFAULT true;

DO $$ BEGIN
  CREATE TYPE meter_utility AS ENUM ('water', 'electricity');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE paybill_transaction_status AS ENUM ('matched', 'unmatched', 'ignored');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS public.meter_readings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "platformId" uuid REFERENCES public.platforms (id) ON DELETE CASCADE,
  "landlordId" uuid NOT NULL REFERENCES public.users (uid) ON DELETE CASCADE,
  "propertyId" uuid NOT NULL REFERENCES public.properties (id) ON DELETE CASCADE,
  utility meter_utility NOT NULL DEFAULT 'water',
  "readingDate" date NOT NULL,
  "previousReading" numeric(14, 2) NOT NULL,
  "currentReading" numeric(14, 2) NOT NULL,
  units numeric(14, 2) NOT NULL,
  "ratePerUnit" numeric(14, 2) NOT NULL,
  amount numeric(14, 2) NOT NULL,
  "rentPaymentId" uuid REFERENCES public."rentPayments" (id) ON DELETE SET NULL,
  "recordedById" uuid REFERENCES public.users (uid) ON DELETE SET NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS meter_readings_property_utility_date_idx ON public.meter_readings ("propertyId", utility, "readingDate");
CREATE INDEX IF NOT EXISTS meter_readings_landlord_date_idx ON public.meter_readings ("landlordId", "readingDate");

CREATE TABLE IF NOT EXISTS public.paybill_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "platformId" uuid REFERENCES public.platforms (id) ON DELETE CASCADE,
  "landlordId" uuid NOT NULL REFERENCES public.users (uid) ON DELETE CASCADE,
  "transId" text NOT NULL UNIQUE,
  "transTime" timestamptz,
  amount numeric(14, 2) NOT NULL,
  "shortCode" text,
  "billRefNumber" text,
  msisdn text,
  "payerName" text,
  status paybill_transaction_status NOT NULL DEFAULT 'unmatched',
  "propertyId" uuid REFERENCES public.properties (id) ON DELETE SET NULL,
  "tenantRef" text,
  allocations jsonb NOT NULL DEFAULT '[]'::jsonb,
  "creditAmount" numeric(14, 2) NOT NULL DEFAULT '0',
  "resolvedById" uuid REFERENCES public.users (uid) ON DELETE SET NULL,
  "resolvedAt" timestamptz,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS paybill_transactions_landlord_status_created_idx ON public.paybill_transactions ("landlordId", status, "createdAt");
CREATE INDEX IF NOT EXISTS paybill_transactions_property_idx ON public.paybill_transactions ("propertyId");

-- Row-level security (helpers from 13-strict-rls-hardening.sql). Caretakers may read and
-- record meter readings for their landlord; only the landlord side sees Paybill money.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.meter_readings, public.paybill_transactions TO myboma_rls;

ALTER TABLE public.meter_readings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meter_readings FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_read ON public.meter_readings;
DROP POLICY IF EXISTS rls_insert ON public.meter_readings;
DROP POLICY IF EXISTS rls_update ON public.meter_readings;
DROP POLICY IF EXISTS rls_delete ON public.meter_readings;
CREATE POLICY rls_read ON public.meter_readings FOR SELECT USING (
  app_owns("landlordId", "platformId") OR app_manages_property("propertyId") OR app_is_caretaker_of("landlordId")
);
CREATE POLICY rls_insert ON public.meter_readings FOR INSERT WITH CHECK (
  app_owns("landlordId", "platformId") OR app_manages_property("propertyId") OR app_is_caretaker_of("landlordId")
);
CREATE POLICY rls_update ON public.meter_readings FOR UPDATE
  USING (app_owns("landlordId", "platformId") OR app_manages_property("propertyId"))
  WITH CHECK (app_owns("landlordId", "platformId") OR app_manages_property("propertyId"));
CREATE POLICY rls_delete ON public.meter_readings FOR DELETE USING (
  app_owns("landlordId", "platformId") OR app_manages_property("propertyId")
);

ALTER TABLE public.paybill_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paybill_transactions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_read ON public.paybill_transactions;
DROP POLICY IF EXISTS rls_insert ON public.paybill_transactions;
DROP POLICY IF EXISTS rls_update ON public.paybill_transactions;
DROP POLICY IF EXISTS rls_delete ON public.paybill_transactions;
CREATE POLICY rls_read ON public.paybill_transactions FOR SELECT USING (app_owns("landlordId", "platformId"));
-- Rows are only created by the (system) webhook.
CREATE POLICY rls_insert ON public.paybill_transactions FOR INSERT WITH CHECK (app_is_system() OR app_is_super());
CREATE POLICY rls_update ON public.paybill_transactions FOR UPDATE
  USING (app_owns("landlordId", "platformId"))
  WITH CHECK (app_owns("landlordId", "platformId"));
CREATE POLICY rls_delete ON public.paybill_transactions FOR DELETE USING (app_is_system() OR app_is_super());
