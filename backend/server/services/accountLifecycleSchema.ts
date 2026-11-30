import {sql} from 'drizzle-orm';
import {rootDb} from '../../db/client.ts';

let ensured = false;
let ensurePromise: Promise<void> | null = null;

/**
 * Idempotently guarantees the explicit `registrationSource` and `invitedByUserId` columns
 * exist on `public.users` so Render deploys never crash before manual SQL migrations run.
 */
export async function ensureAccountLifecycleColumns(): Promise<void> {
  if (ensured) return;
  if (ensurePromise) return ensurePromise;

  ensurePromise = (async () => {
    await rootDb.execute(sql`
      ALTER TABLE public.users
        ADD COLUMN IF NOT EXISTS "registrationSource" text,
        ADD COLUMN IF NOT EXISTS "invitedByUserId" uuid,
        ADD COLUMN IF NOT EXISTS "onboardingTourVersion" text
    `);
    await rootDb.execute(sql`
      ALTER TABLE public.platforms
        ADD COLUMN IF NOT EXISTS "brandFont" text
    `);
    await rootDb.execute(sql`
      CREATE INDEX IF NOT EXISTS users_registration_source_idx
        ON public.users ("registrationSource")
    `);
    ensured = true;
  })().finally(() => {
    ensurePromise = null;
  });

  return ensurePromise;
}
