-- Self-service account deletion: a request archives the account for 30 days (signed out,
-- listings hidden), then the daily job deletes it permanently. Idempotent. Matches
-- backend/db/schema/app.ts; also applied at boot by services/accountLifecycleSchema.ts.
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS "deletionRequestedAt" timestamptz;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS "deletionScheduledFor" timestamptz;

CREATE INDEX IF NOT EXISTS users_deletion_scheduled_idx
  ON public.users ("deletionScheduledFor") WHERE "deletionScheduledFor" IS NOT NULL;
