import {isEmailConfigured} from '../services/email.ts';

// Render (and most hosts) inject PORT; SERVER_PORT is the local-dev override.
export const PORT = Number(process.env.PORT || process.env.SERVER_PORT || 3002);
/** Interface to listen on. Behind a local reverse proxy set HOST=127.0.0.1 so the app is never reachable directly. */
export const HOST = process.env.HOST?.trim() || '0.0.0.0';
export const isProduction = process.env.NODE_ENV === 'production';
export const defaultCorsOrigins = 'http://localhost:5173,http://localhost:4173';
/** The public website: marketing pages, listings, legal. */
export const officialSiteUrl = 'https://myboma.org';
/**
 * The signed-in app. Its own host so the website and the app can evolve separately; moving it
 * (e.g. to app.myboma.cloud) is APP_BASE_URL here plus VITE_APP_HOST in the frontend build.
 */
export const officialAppUrl = 'https://app.myboma.org';
export const publicSiteUrl = (process.env.PUBLIC_SITE_URL?.trim() || officialSiteUrl).replace(/\/+$/, '');

// Legacy hostnames (Render preview or earlier custom domain) must never be used in
// user-facing links, payment callbacks, or stored file URLs in production.
const LEGACY_HOSTS_RE = /(^|\/\/)(myboma\.onrender\.com|myboma\.kelseysaul\.dev)(\/|$)/i;
export const isLegacyHostUrl = (value?: string | null) => Boolean(value && LEGACY_HOSTS_RE.test(value.trim()));

export const appBaseUrl =
  isProduction && (!process.env.APP_BASE_URL || isLegacyHostUrl(process.env.APP_BASE_URL))
    ? officialAppUrl
    : (process.env.APP_BASE_URL || `http://localhost:${PORT}`).replace(/\/+$/, '');

/**
 * Resolves a callback/webhook URL from env, automatically rewriting legacy domains
 * (e.g. myboma.kelseysaul.dev or myboma.onrender.com) to https://myboma.org in production.
 */
export const canonicalCallbackUrl = (rawEnvValue: string | undefined | null, fallbackPath: string): string => {
  const cleanPath = fallbackPath.startsWith('/') ? fallbackPath : `/${fallbackPath}`;
  const trimmed = (rawEnvValue || '').trim();
  const isPlaceholder = !trimmed || /^your[-_]/i.test(trimmed) || trimmed.includes('your-domain.com');
  if (isPlaceholder) {
    return `${appBaseUrl.replace(/\/+$/, '')}${cleanPath}`;
  }
  if (isProduction && isLegacyHostUrl(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      return `${officialAppUrl}${parsed.pathname}${parsed.search}`;
    } catch {
      return `${officialAppUrl}${cleanPath}`;
    }
  }
  return trimmed;
};

/**
 * Builds an account-scoped link so clicking "Open MyBoma" from any email opens that
 * exact user's account (and forces a clean account switch if another user is signed in).
 */
export const buildAccountPortalUrl = (
  email: string,
  options?: {tab?: string; baseUrl?: string},
): string => {
  const base = (options?.baseUrl || appBaseUrl).replace(/\/+$/, '');
  const params = new URLSearchParams();
  const normalized = email.trim().toLowerCase();
  if (normalized) params.set('account', normalized);
  if (options?.tab) params.set('tab', options.tab);
  const qs = params.toString();
  return qs ? `${base}/?${qs}` : base;
};

export const buildDeploymentOrigins = (): string[] => {
  const origins = new Set<string>();
  const add = (value?: string) => {
    if (!value?.trim()) return;
    const normalized = value.trim().startsWith('http') ? value.trim() : `https://${value.trim()}`;
    try {
      origins.add(new URL(normalized).origin);
    } catch {
      // ignore invalid URLs
    }
  };

  for (const entry of (process.env.CORS_ORIGINS || defaultCorsOrigins).split(',')) {
    add(entry);
  }
  add(appBaseUrl);
  // The website and the app share this server: both may sign in and receive payment returns.
  add(officialAppUrl);
  add(publicSiteUrl);
  add(`https://www.${hostnameOf(publicSiteUrl)}`);
  add(process.env.VERCEL_URL);
  add(process.env.VERCEL_BRANCH_URL);
  add(process.env.RENDER_EXTERNAL_URL);

  // Capacitor WebView origins (iOS uses capacitor://localhost; Android serves from
  // https://localhost). These aren't http(s) URLs with a parseable origin, so add verbatim.
  for (const nativeOrigin of ['capacitor://localhost', 'ionic://localhost', 'https://localhost', 'http://localhost']) {
    origins.add(nativeOrigin);
  }

  return [...origins];
};

export const deploymentOrigins = buildDeploymentOrigins();
// Payment redirects may only return to real web origins, never the native WebView origins.
export const NATIVE_ORIGINS = new Set(['capacitor://localhost', 'ionic://localhost', 'https://localhost', 'http://localhost']);
export const allowedRedirectOrigins = new Set(deploymentOrigins.filter((origin) => !NATIVE_ORIGINS.has(origin)));

export const nonSecretConfigStatus = () => ({
  database: Boolean(process.env.DATABASE_URL),
  storage: Boolean(process.env.R2_ACCOUNT_ID && process.env.R2_ACCESS_KEY_ID),
  stripe: Boolean(process.env.STRIPE_SECRET_KEY && process.env.STRIPE_WEBHOOK_SECRET),
  pesapal: Boolean(
    process.env.PESAPAL_CONSUMER_KEY &&
      process.env.PESAPAL_CONSUMER_SECRET &&
      !/^your[-_]/i.test(process.env.PESAPAL_CONSUMER_KEY),
  ),
  mpesa: Boolean(
    process.env.MPESA_CONSUMER_KEY &&
      process.env.MPESA_CONSUMER_SECRET &&
      process.env.MPESA_BUSINESS_SHORTCODE &&
      process.env.MPESA_PASSKEY &&
      process.env.MPESA_CALLBACK_URL,
  ),
  email: isEmailConfigured(),
  sentry: Boolean(process.env.SENTRY_DSN),
});

function hostnameOf(url: string) {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

const SITE_HOSTNAMES = new Set([hostnameOf(publicSiteUrl), `www.${hostnameOf(publicSiteUrl)}`]);
/** Hostnames that serve the signed-in app (and so must stay out of search results). */
const APP_HOSTNAMES = new Set([hostnameOf(officialAppUrl), hostnameOf(appBaseUrl)].filter((h) => h && !SITE_HOSTNAMES.has(h)));
export const isAppHostname = (hostname?: string | null) => Boolean(hostname && APP_HOSTNAMES.has(hostname.toLowerCase()));
