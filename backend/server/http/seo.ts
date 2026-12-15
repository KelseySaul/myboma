/**
 * Per-route meta tags for the SPA shell. Every public path serves the same index.html, so
 * without this each page would share the home page's title, description and canonical URL,
 * and search engines would fold /about, /contact, /terms and /privacy into the home page.
 */

import {PUBLIC_PAGES} from '../../../shared/seoPages.ts';

export {PUBLIC_PAGES};

export const SITE_ORIGIN = 'https://myboma.org';

const escapeHtml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const normalizePath = (pathname: string) => (pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname) || '/';

const setMeta = (html: string, attr: 'name' | 'property', key: string, content: string) =>
  html.replace(
    new RegExp(`(<meta ${attr}="${key}" content=")[^"]*(")`),
    (_match, open: string, close: string) => `${open}${escapeHtml(content)}${close}`,
  );

/**
 * Returns index.html with the title, description, canonical and social tags for `pathname`.
 * Paths that aren't public marketing pages (sign-in flows, invites, the signed-in app) get
 * `noindex` so they never appear in search results as copies of the home page.
 */
/** The first-paint homepage hero only belongs on `/`; other paths start blank until the app renders them. */
const HOME_SHELL = /<!--home-shell-->[\s\S]*?<!--\/home-shell-->/g;

export const renderSpaShell = (rawTemplate: string, pathname: string, options: {appHost?: boolean} = {}) => {
  const path = normalizePath(pathname);
  // The app's own host never shows the marketing hero and is never indexed: the website
  // (myboma.org) is the one place search engines should find these pages.
  const template = path === '/' && !options.appHost ? rawTemplate : rawTemplate.replace(HOME_SHELL, '');
  const page = options.appHost ? undefined : PUBLIC_PAGES[path];
  if (!page) {
    return template.replace('</title>', '</title>\n    <meta name="robots" content="noindex, follow" />');
  }

  const url = `${SITE_ORIGIN}${path === '/' ? '/' : path}`;
  let html = template.replace(/<title>[^<]*<\/title>/, `<title>${escapeHtml(page.title)}</title>`);
  html = html.replace(/(<link rel="canonical" href=")[^"]*(")/, `$1${url}$2`);
  html = setMeta(html, 'name', 'description', page.description);
  html = setMeta(html, 'property', 'og:title', page.title);
  html = setMeta(html, 'property', 'og:description', page.description);
  html = setMeta(html, 'property', 'og:url', url);
  html = setMeta(html, 'name', 'twitter:title', page.title);
  html = setMeta(html, 'name', 'twitter:description', page.description);
  html = html.replace(
    /<h1 data-seo-heading([^>]*)>[^<]*<\/h1>/,
    `<h1 data-seo-heading$1>${escapeHtml(page.heading)}</h1>`,
  );
  html = html.replace(
    /<p data-seo-description([^>]*)>[^<]*<\/p>/,
    `<p data-seo-description$1>${escapeHtml(page.description)}</p>`,
  );
  return html;
};
