import { Capacitor } from '@capacitor/core';
import type { AuthIntent } from '../components/auth/AuthDialog';

/**
 * MyBoma runs on two web hosts served by the same server:
 * - the website (myboma.org): marketing pages, listings, legal;
 * - the app (app.myboma.org): sign-in and everything signed in.
 * Any other host (localhost, the native app, a white-label custom domain) keeps doing both.
 * Moving the app (e.g. to app.myboma.cloud) is VITE_APP_HOST here plus APP_BASE_URL on the server.
 */
const SITE_HOST = (import.meta.env?.VITE_SITE_HOST || 'myboma.org').toLowerCase();
const APP_HOST = (import.meta.env?.VITE_APP_HOST || 'app.myboma.org').toLowerCase();

export const SITE_ORIGIN = `https://${SITE_HOST}`;
export const APP_ORIGIN = `https://${APP_HOST}`;

export type HostRole = 'site' | 'app' | 'combined';

export const hostRole = (hostname = typeof window === 'undefined' ? '' : window.location.hostname): HostRole => {
  if (Capacitor.isNativePlatform()) return 'combined';
  const host = hostname.toLowerCase();
  if (host === SITE_HOST || host === `www.${SITE_HOST}`) return 'site';
  if (host === APP_HOST) return 'app';
  return 'combined';
};

/** Pages that belong to the website. */
const SITE_PATHS = new Set(['/', '/listings', '/about', '/contact', '/terms', '/privacy']);
/** Query parameters only the app understands (email account links, invites, payment returns…). */
const APP_PARAMS = [
  'account',
  'tab',
  'co_manager_invite',
  'invite_email',
  'new_account',
  'subscription_payment',
  'rent_payment',
  'pesapal_payment',
  'signup',
];
/** Query parameters only the website understands. */
const SITE_PARAMS = ['unsubscribe', 'q', 'listing'];

const normalizePath = (path: string) => (path.replace(/\/+$/, '') || '/').toLowerCase();

/**
 * Where this URL should really be opened, or null when the current host is right. Called before
 * the app renders, so links in old emails and bookmarks keep working after the split:
 * - on the website, sign-in pages, invites, password resets, white-label portals and anything
 *   carrying app parameters move to the app (same path and query);
 * - on the app, the marketing pages and website-only links move back to the website.
 */
export const crossHostRedirect = (url: URL, role: HostRole = hostRole(url.hostname)): string | null => {
  const path = normalizePath(url.pathname);
  const rest = `${url.pathname}${url.search}${url.hash}`;
  if (role === 'site') {
    const appOnlyPath = !SITE_PATHS.has(path);
    const appParams = APP_PARAMS.some((key) => url.searchParams.has(key));
    return appOnlyPath || appParams ? `${APP_ORIGIN}${rest}` : null;
  }
  if (role === 'app') {
    // "/" is the app itself (sign-in when signed out); "/contact" works on both.
    const sitePage = path !== '/' && path !== '/contact' && SITE_PATHS.has(path);
    const siteParams = SITE_PARAMS.some((key) => url.searchParams.has(key)) && !APP_PARAMS.some((key) => url.searchParams.has(key));
    return sitePage || siteParams ? `${SITE_ORIGIN}${rest}` : null;
  }
  return null;
};

/** The app URL that opens sign-in or sign-up the way the website's button asked. */
export const appAuthUrl = (intent: Pick<AuthIntent, 'mode' | 'role'>) => {
  if (intent.mode === 'signin') return `${APP_ORIGIN}/login`;
  return intent.role === 'landlord' ? `${APP_ORIGIN}/signup` : `${APP_ORIGIN}/signup?as=hunter`;
};
