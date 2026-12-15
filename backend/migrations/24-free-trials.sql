-- Super admin free trials: a landlord / property manager plan that is free until "trialEndsAt",
-- then pauses until the owner picks a plan (shared/freeTrial.ts). Idempotent. Matches
-- backend/db/schema/app.ts; also applied at boot by services/accountLifecycleSchema.ts.
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS "trialEndsAt" timestamptz;
