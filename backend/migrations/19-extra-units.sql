-- Pay-per-unit add-ons: landlords on a paid plan can buy units on top of the plan limit.
-- Idempotent. Matches backend/db/schema/app.ts.

-- Units bought on top of the plan's maxListings; renewals bill the plan plus these units.
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS "extraUnits" integer NOT NULL DEFAULT 0;

-- Optional Super Admin override of the monthly price of one extra unit (null = derived).
ALTER TABLE public.subscription_plans
  ADD COLUMN IF NOT EXISTS "extraUnitPriceKes" integer;
