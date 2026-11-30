-- Explicit registration provenance columns on public.users so self-signups can never be
-- misattributed to stale historical USER_PROVISION audit logs from previously deleted accounts.

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS "registrationSource" text,
  ADD COLUMN IF NOT EXISTS "invitedByUserId" uuid REFERENCES auth_users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "onboardingTourVersion" text;

ALTER TABLE public.platforms
  ADD COLUMN IF NOT EXISTS "brandFont" text;

CREATE INDEX IF NOT EXISTS users_registration_source_idx
  ON public.users ("registrationSource");
