import {createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes} from 'node:crypto';
import * as Sentry from '@sentry/node';
import {eq, sql} from 'drizzle-orm';
import {rootDb, schema} from '../../db/client.ts';

/**
 * Landlord-owned Daraja (M-Pesa Express) credentials.
 *
 * Rent is never collected into MyBoma's own shortcode. When a landlord saves their own
 * Daraja app keys + passkey, STK prompts are sent with *their* credentials so the money lands
 * directly in their Till / Paybill. Secrets are AES-256-GCM encrypted at rest and live in their
 * own table so they never ride along on the session profile sent to the browser.
 */

export interface LandlordMpesaCredentials {
  landlordId: string;
  shortcode: string;
  consumerKey: string;
  consumerSecret: string;
  passkey: string;
}

let tableReady: Promise<void> | null = null;
const ensureTable = () => {
  tableReady ??= (async () => {
    // A pre-release draft of this table kept the consumer key in plain text; it only ever
    // held test keys, so replace it rather than migrate.
    await rootDb.execute(sql`
      DO $$ BEGIN
        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'landlordMpesaCredentials' AND column_name = 'consumerKey'
        ) THEN
          DROP TABLE public."landlordMpesaCredentials";
        END IF;
      END $$
    `);
    await rootDb.execute(sql`
      CREATE TABLE IF NOT EXISTS public."landlordMpesaCredentials" (
        "landlordId" uuid PRIMARY KEY REFERENCES public.users ("uid") ON DELETE CASCADE,
        "shortcode" text NOT NULL,
        "consumerKeyEnc" text NOT NULL,
        "consumerKeyLast4" text NOT NULL,
        "consumerSecretEnc" text NOT NULL,
        "passkeyEnc" text NOT NULL,
        "verifiedAt" timestamptz,
        "updatedAt" timestamptz NOT NULL DEFAULT now()
      )
    `);
    // Owner-only table: the schema's default privileges would otherwise hand the
    // request-scoped myboma_rls role (and PUBLIC) read access to every secret here.
    // RLS with no policies is a second lock; the owner connection used below bypasses it.
    // Automatic Paybill matching (C2B): Safaricom calls back on a per-landlord secret URL;
    // only the SHA-256 of that secret is stored.
    await rootDb.execute(sql`
      ALTER TABLE public."landlordMpesaCredentials"
        ADD COLUMN IF NOT EXISTS "c2bTokenHash" text,
        ADD COLUMN IF NOT EXISTS "c2bRegisteredAt" timestamptz,
        ADD COLUMN IF NOT EXISTS "stkTokenHash" text,
        ADD COLUMN IF NOT EXISTS "stkTokenEnc" text
    `);
    await rootDb.execute(sql`
      CREATE UNIQUE INDEX IF NOT EXISTS landlord_mpesa_c2b_token_uq ON public."landlordMpesaCredentials" ("c2bTokenHash")
    `);
    await rootDb.execute(sql`
      CREATE UNIQUE INDEX IF NOT EXISTS landlord_mpesa_stk_token_uq ON public."landlordMpesaCredentials" ("stkTokenHash")
    `);
    await rootDb.execute(sql`ALTER TABLE public."landlordMpesaCredentials" ENABLE ROW LEVEL SECURITY`);
    await rootDb.execute(sql`REVOKE ALL ON public."landlordMpesaCredentials" FROM PUBLIC`);
    await rootDb.execute(sql`
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'myboma_rls') THEN
          REVOKE ALL ON public."landlordMpesaCredentials" FROM myboma_rls;
        END IF;
      END $$
    `);
  })()
    .catch((error) => {
      tableReady = null;
      throw error;
    });
  return tableReady;
};

let warnedMissingDedicatedKey = false;
const encryptionKey = () => {
  const dedicated = process.env.MPESA_CREDENTIALS_KEY;
  if (!dedicated && !warnedMissingDedicatedKey && process.env.NODE_ENV === 'production') {
    warnedMissingDedicatedKey = true;
    console.warn('[M-Pesa Vault] MPESA_CREDENTIALS_KEY is not set; falling back to BETTER_AUTH_SECRET. Set a dedicated MPESA_CREDENTIALS_KEY so auth secret rotation never breaks Daraja decryption.');
  }
  const secret = dedicated || process.env.BETTER_AUTH_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('MPESA_CREDENTIALS_KEY must be set (32+ random characters) to store landlord M-Pesa keys.');
  }
  return Buffer.from(hkdfSync('sha256', secret, 'myboma', 'landlord-mpesa-credentials:v1', 32));
};

/**
 * AES-256-GCM with a fresh IV per value. The landlord id is bound in as associated data, so
 * an encrypted secret copied onto another landlord's row fails to decrypt instead of working.
 */
const encrypt = (value: string, landlordId: string) => {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  cipher.setAAD(Buffer.from(landlordId));
  const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return ['v1', ...[iv, cipher.getAuthTag(), data].map((part) => part.toString('base64'))].join('.');
};

const decrypt = (value: string, landlordId: string) => {
  const [version, ...parts] = value.split('.');
  if (version !== 'v1' || parts.length !== 3) throw new Error('Unknown credential format');
  const [iv, tag, data] = parts.map((part) => Buffer.from(part, 'base64'));
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), iv);
  decipher.setAAD(Buffer.from(landlordId));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
};

type CredentialRow = {
  landlordId: string;
  shortcode: string;
  consumerKeyEnc: string;
  consumerKeyLast4: string;
  consumerSecretEnc: string;
  passkeyEnc: string;
  verifiedAt: string | null;
  updatedAt: string;
  c2bRegisteredAt?: string | null;
};

const fetchRow = async (landlordId: string) => {
  await ensureTable();
  const result = await rootDb.execute(sql`
    SELECT "landlordId", "shortcode", "consumerKeyEnc", "consumerKeyLast4", "consumerSecretEnc", "passkeyEnc", "verifiedAt", "updatedAt", "c2bRegisteredAt"
    FROM public."landlordMpesaCredentials" WHERE "landlordId" = ${landlordId} LIMIT 1
  `);
  return ((result as unknown as {rows?: CredentialRow[]}).rows ?? (result as unknown as CredentialRow[]))[0] ?? null;
};

/** Safe summary for the landlord's own Settings page (no secrets). */
export const getLandlordMpesaStatus = async (landlordId: string) => {
  const row = await fetchRow(landlordId);
  if (!row) return {configured: false as const};
  return {
    configured: true as const,
    shortcode: row.shortcode,
    consumerKeyHint: `••••${row.consumerKeyLast4}`,
    verifiedAt: row.verifiedAt,
    paybillMatchingSince: row.c2bRegisteredAt ?? null,
    environment: process.env.MPESA_ENV === 'production' ? 'production' : 'sandbox',
  };
};

export const getLandlordMpesaCredentials = async (landlordId: string): Promise<LandlordMpesaCredentials | null> => {
  const row = await fetchRow(landlordId);
  if (!row) return null;
  try {
    return {
      landlordId,
      shortcode: row.shortcode,
      consumerKey: decrypt(row.consumerKeyEnc, landlordId),
      consumerSecret: decrypt(row.consumerSecretEnc, landlordId),
      passkey: decrypt(row.passkeyEnc, landlordId),
    };
  } catch (error) {
    // Encryption key rotated: report loudly to Sentry and fall back to direct manual payment.
    Sentry.captureException(error, {extra: {landlordId, context: 'landlord_mpesa_decrypt_failed'}});
    console.error(`[M-Pesa Vault] Failed to decrypt Daraja credentials for landlord ${landlordId}`);
    return null;
  }
};

export const saveLandlordMpesaCredentials = async (input: LandlordMpesaCredentials) => {
  await ensureTable();
  const previous = await getLandlordMpesaCredentials(input.landlordId).catch(() => null);
  await rootDb.execute(sql`
    INSERT INTO public."landlordMpesaCredentials"
      ("landlordId", "shortcode", "consumerKeyEnc", "consumerKeyLast4", "consumerSecretEnc", "passkeyEnc", "verifiedAt", "updatedAt")
    VALUES (
      ${input.landlordId},
      ${input.shortcode},
      ${encrypt(input.consumerKey, input.landlordId)},
      ${input.consumerKey.slice(-4)},
      ${encrypt(input.consumerSecret, input.landlordId)},
      ${encrypt(input.passkey, input.landlordId)},
      now(),
      now()
    )
    ON CONFLICT ("landlordId") DO UPDATE SET
      "shortcode" = EXCLUDED."shortcode",
      "consumerKeyEnc" = EXCLUDED."consumerKeyEnc",
      "consumerKeyLast4" = EXCLUDED."consumerKeyLast4",
      "consumerSecretEnc" = EXCLUDED."consumerSecretEnc",
      "passkeyEnc" = EXCLUDED."passkeyEnc",
      "verifiedAt" = now(),
      "updatedAt" = now()
  `);
  mpesaTokenCache.delete(input.consumerKey);
  if (previous) mpesaTokenCache.delete(previous.consumerKey);
};

export const deleteLandlordMpesaCredentials = async (landlordId: string) => {
  const previous = await getLandlordMpesaCredentials(landlordId).catch(() => null);
  if (previous) mpesaTokenCache.delete(previous.consumerKey);
  await ensureTable();
  await rootDb.execute(sql`DELETE FROM public."landlordMpesaCredentials" WHERE "landlordId" = ${landlordId}`);
};

/**
 * Rent is paid to the landlord's designated rent recipient (e.g. a property manager or
 * company account) when one is set, matching what the tenant dashboard shows.
 */
export const resolveRentRecipient = async (landlordId: string) => {
  const landlord = await rootDb.query.users.findFirst({
    where: eq(schema.users.uid, landlordId),
    columns: {uid: true, rentRecipientId: true, mpesaAccountType: true, mpesaTillNumber: true, mpesaPaybillNumber: true, mpesaPaybillAccount: true, rentPayoutMethod: true},
  });
  if (landlord?.rentRecipientId && landlord.rentRecipientId !== landlord.uid) {
    const recipient = await rootDb.query.users.findFirst({
      where: eq(schema.users.uid, landlord.rentRecipientId),
      columns: {uid: true, rentRecipientId: true, mpesaAccountType: true, mpesaTillNumber: true, mpesaPaybillNumber: true, mpesaPaybillAccount: true, rentPayoutMethod: true},
    });
    if (recipient) return recipient;
  }
  return landlord ?? null;
};

export const mpesaBaseUrl = () =>
  process.env.MPESA_ENV === 'production' ? 'https://api.safaricom.co.ke' : 'https://sandbox.safaricom.co.ke';

const mpesaTokenCache = new Map<string, {token: string; expiresAt: number}>();

/** OAuth token for any Daraja app (MyBoma's own or a landlord's), cached per consumer key. */
export const getDarajaAccessToken = async (consumerKey: string, consumerSecret: string) => {
  const cached = mpesaTokenCache.get(consumerKey);
  if (cached && cached.expiresAt > Date.now()) return cached.token;

  const auth = Buffer.from(`${consumerKey}:${consumerSecret}`).toString('base64');
  const response = await fetch(`${mpesaBaseUrl()}/oauth/v1/generate?grant_type=client_credentials`, {
    headers: {Authorization: `Basic ${auth}`},
  });
  if (!response.ok) throw new Error(`M-Pesa OAuth failed with status ${response.status}`);

  const data = (await response.json()) as {access_token?: string; expires_in?: string | number};
  if (!data.access_token) throw new Error('M-Pesa OAuth response did not include access_token.');
  const ttlSeconds = Number(data.expires_in) || 3599;
  mpesaTokenCache.set(consumerKey, {token: data.access_token, expiresAt: Date.now() + (ttlSeconds - 60) * 1000});
  return data.access_token;
};

/** Stores the hash of a landlord's C2B webhook secret after Safaricom accepted the URLs. */
export const saveC2bRegistration = async (landlordId: string, tokenHash: string) => {
  await ensureTable();
  await rootDb.execute(sql`
    UPDATE public."landlordMpesaCredentials"
    SET "c2bTokenHash" = ${tokenHash}, "c2bRegisteredAt" = now()
    WHERE "landlordId" = ${landlordId}
  `);
};

/** The landlord a C2B webhook secret belongs to, with the shortcode it was registered for. */
export const findLandlordByC2bTokenHash = async (tokenHash: string) => {
  await ensureTable();
  const result = await rootDb.execute(sql`
    SELECT "landlordId", "shortcode" FROM public."landlordMpesaCredentials" WHERE "c2bTokenHash" = ${tokenHash} LIMIT 1
  `);
  const rows = (result as unknown as {rows?: Array<{landlordId: string; shortcode: string}>}).rows ?? (result as unknown as Array<{landlordId: string; shortcode: string}>);
  return rows[0] ?? null;
};

/**
 * Returns a per-landlord opaque STK callback token (minting one on first use).
 * Stored encrypted at rest + SHA-256 hash so landlord Daraja apps NEVER receive the global
 * MPESA_CALLBACK_SECRET and can only ever settle rent invoices belonging to that landlord.
 */
export const ensureLandlordStkToken = async (landlordId: string): Promise<string> => {
  await ensureTable();
  const existing = await rootDb.execute(sql`
    SELECT "stkTokenEnc" FROM public."landlordMpesaCredentials" WHERE "landlordId" = ${landlordId} LIMIT 1
  `);
  const row = ((existing as unknown as {rows?: Array<{stkTokenEnc?: string | null}>}).rows ??
    (existing as unknown as Array<{stkTokenEnc?: string | null}>))[0];
  if (row?.stkTokenEnc) {
    try {
      return decrypt(row.stkTokenEnc, landlordId);
    } catch {
      // Key rotated — mint a fresh per-landlord callback token below.
    }
  }
  const token = randomBytes(24).toString('base64url');
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const tokenEnc = encrypt(token, landlordId);
  await rootDb.execute(sql`
    UPDATE public."landlordMpesaCredentials"
    SET "stkTokenHash" = ${tokenHash}, "stkTokenEnc" = ${tokenEnc}
    WHERE "landlordId" = ${landlordId}
  `);
  return token;
};

/** Resolves the landlord who owns a per-landlord rent STK callback token. */
export const findLandlordByStkTokenHash = async (tokenHash: string) => {
  await ensureTable();
  const result = await rootDb.execute(sql`
    SELECT "landlordId", "shortcode" FROM public."landlordMpesaCredentials" WHERE "stkTokenHash" = ${tokenHash} LIMIT 1
  `);
  const rows = (result as unknown as {rows?: Array<{landlordId: string; shortcode: string}>}).rows ?? (result as unknown as Array<{landlordId: string; shortcode: string}>);
  return rows[0] ?? null;
};
