-- Team access levels: a landlord or property manager's team member has 'full' access (the
-- whole portfolio, as before) or 'staff' access (day-to-day work only; server/staffAccess.ts).
-- Idempotent. Matches backend/db/schema/app.ts; also applied at boot by
-- services/accountLifecycleSchema.ts.
ALTER TABLE public.co_managers ADD COLUMN IF NOT EXISTS access text NOT NULL DEFAULT 'full';
