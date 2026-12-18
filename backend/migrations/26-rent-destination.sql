ALTER TABLE public.co_managers
      ALTER COLUMN access SET DEFAULT 'staff',
      ADD COLUMN IF NOT EXISTS "canEditRentDestination" boolean NOT NULL DEFAULT false;
