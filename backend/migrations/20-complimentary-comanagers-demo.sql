-- Complimentary accounts with custom limits, landlord co-managers, and the read-only demo account.
-- Idempotent. Matches backend/db/schema/app.ts.

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS "complimentary" boolean NOT NULL DEFAULT false,
  -- Super Admin overrides of the plan's limits: null = plan default, 0 = unlimited.
  ADD COLUMN IF NOT EXISTS "customUnitLimit" integer,
  ADD COLUMN IF NOT EXISTS "customBuildingLimit" integer,
  ADD COLUMN IF NOT EXISTS "isDemo" boolean NOT NULL DEFAULT false;

-- People a landlord trusts to manage their whole portfolio (e.g. a spouse).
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
);
CREATE UNIQUE INDEX IF NOT EXISTS co_managers_owner_email_uq ON public.co_managers ("ownerId", lower(email));
CREATE INDEX IF NOT EXISTS co_managers_member_idx ON public.co_managers ("memberId");

-- Read through rootDb only (requireAuth and the co-manager routes), like users.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'myboma_rls') THEN
    GRANT SELECT ON TABLE public.co_managers TO myboma_rls;
  END IF;
END $$;
