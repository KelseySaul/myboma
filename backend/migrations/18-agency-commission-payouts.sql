-- Phase 2: agency management fees, owner payouts (remittances), scheduled rent increases,
-- and statement-imported payments. Idempotent. Matches backend/db/schema/app.ts.

-- Management fee an agency takes from a landlord's collections (set by the agency).
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS "managementFeePercent" numeric(5, 2) NOT NULL DEFAULT '0';

-- Optional per-building override of the landlord's fee.
ALTER TABLE public.buildings
  ADD COLUMN IF NOT EXISTS "managementFeePercent" numeric(5, 2);

-- Scheduled rent increases on a tenancy.
ALTER TABLE public.leases
  ADD COLUMN IF NOT EXISTS "escalationPercent" numeric(5, 2) NOT NULL DEFAULT '0',
  ADD COLUMN IF NOT EXISTS "escalationIntervalMonths" integer NOT NULL DEFAULT 12,
  ADD COLUMN IF NOT EXISTS "nextEscalationDate" date,
  ADD COLUMN IF NOT EXISTS "escalationNoticeSentFor" date;

-- Where a received payment came from: Safaricom (STK / C2B) or an imported statement.
ALTER TABLE public.paybill_transactions
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'mpesa';

CREATE TABLE IF NOT EXISTS public.owner_payouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "platformId" uuid REFERENCES public.platforms (id) ON DELETE CASCADE,
  "landlordId" uuid NOT NULL REFERENCES public.users (uid) ON DELETE CASCADE,
  "paidById" uuid REFERENCES public.users (uid) ON DELETE SET NULL,
  amount numeric(14, 2) NOT NULL,
  "paidOn" date NOT NULL,
  method text NOT NULL DEFAULT 'bank',
  reference text,
  notes text,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS owner_payouts_landlord_paid_idx ON public.owner_payouts ("landlordId", "paidOn");

GRANT SELECT, INSERT, UPDATE, DELETE ON public.owner_payouts TO myboma_rls;
ALTER TABLE public.owner_payouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.owner_payouts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_read ON public.owner_payouts;
DROP POLICY IF EXISTS rls_insert ON public.owner_payouts;
DROP POLICY IF EXISTS rls_update ON public.owner_payouts;
DROP POLICY IF EXISTS rls_delete ON public.owner_payouts;
-- The landlord sees payouts made to them; their managing agency records and corrects them.
CREATE POLICY rls_read ON public.owner_payouts FOR SELECT USING (app_owns("landlordId", "platformId"));
CREATE POLICY rls_insert ON public.owner_payouts FOR INSERT WITH CHECK (
  app_is_system() OR app_is_super() OR app_manages_landlord("landlordId") OR app_admin_of("platformId")
);
CREATE POLICY rls_update ON public.owner_payouts FOR UPDATE
  USING (app_is_system() OR app_is_super() OR app_manages_landlord("landlordId") OR app_admin_of("platformId"))
  WITH CHECK (app_is_system() OR app_is_super() OR app_manages_landlord("landlordId") OR app_admin_of("platformId"));
CREATE POLICY rls_delete ON public.owner_payouts FOR DELETE USING (
  app_is_system() OR app_is_super() OR app_manages_landlord("landlordId") OR app_admin_of("platformId")
);
