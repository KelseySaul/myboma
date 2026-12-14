-- Listing verification: only verified units with at least two photos appear on the public
-- homepage feed. Idempotent. Matches backend/db/schema/app.ts.
ALTER TABLE public.properties ADD COLUMN IF NOT EXISTS "contactPhone" text;
ALTER TABLE public.properties ADD COLUMN IF NOT EXISTS "listingVerifiedAt" timestamptz;

-- Existing listings were published before the policy, so they keep their place (the
-- two-photo rule still applies to them in the feed query). The one exception is the
-- landlord who listed without photos or a contact number; they must re-qualify.
UPDATE public.properties p
SET "listingVerifiedAt" = now()
WHERE p."listingVerifiedAt" IS NULL
  AND p."createdAt" < '2026-12-14T00:00:00Z'
  AND p."landlordId" NOT IN (SELECT uid FROM public.users WHERE lower(email) = 'lotus.vekaria@gmail.com');

-- Super admins review the queue of unverified, vacant listings.
CREATE INDEX IF NOT EXISTS properties_pending_verification_idx
  ON public.properties ("createdAt") WHERE "listingVerifiedAt" IS NULL;
