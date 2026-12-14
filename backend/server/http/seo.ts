/**
 * Per-route meta tags for the SPA shell. Every public path serves the same index.html, so
 * without this each page would share the home page's title, description and canonical URL,
 * and search engines would fold /about, /contact, /terms and /privacy into the home page.
 */

export const SITE_ORIGIN = 'https://myboma.org';

interface PageMeta {
  title: string;
  description: string;
  /** Visible heading in the pre-render splash, so crawlers that don't run JS still see content. */
  heading: string;
}

export const PUBLIC_PAGES: Record<string, PageMeta> = {
  '/': {
    title: 'MY-BOMA CLOUD | Property Management Software Kenya',
    description:
      'Property management software for Kenyan landlords, agents and caretakers. Invoice tenants, collect rent by M-Pesa Paybill, Till or bank, track arrears, repairs and listings. Free up to 2 units.',
    heading: 'Property management software for Kenyan landlords',
  },
  '/listings': {
    title: 'Listings | Houses and Apartments to Rent in Kenya | MY-BOMA CLOUD',
    description:
      'Browse verified houses, apartments, offices and short stays to rent across Kenya, with real photos, monthly rent and direct contact with the landlord.',
    heading: 'Listings: verified rentals in Kenya',
  },
  '/signup': {
    title: 'List Your Property Free | MY-BOMA CLOUD',
    description:
      'Landlords, agents and property managers: create a free MY-BOMA CLOUD account, list your vacant units and manage up to 2 units free.',
    heading: 'List your property on MY-BOMA CLOUD',
  },
  '/login': {
    title: 'Login | MY-BOMA CLOUD',
    description:
      'Log in to your MY-BOMA CLOUD account to manage your properties, tenants, rent invoices, M-Pesa payments and repairs.',
    heading: 'Log in to MY-BOMA CLOUD',
  },
  '/about': {
    title: 'About MY-BOMA CLOUD | Rental Management System for Kenya',
    description:
      'MY-BOMA CLOUD helps Kenyan landlords, property managers and agencies run rentals: tenant records, rent invoices, M-Pesa and bank payments, maintenance and caretaker tools.',
    heading: 'About MY-BOMA CLOUD',
  },
  '/contact': {
    title: 'Contact MY-BOMA CLOUD | Property Management Support Kenya',
    description:
      'Talk to the MY-BOMA CLOUD team about property management software for your rentals, a demo for your agency, or help with your account.',
    heading: 'Contact MY-BOMA CLOUD',
  },
  '/terms': {
    title: 'Terms of Use | MY-BOMA CLOUD',
    description: 'The terms that apply when you use MY-BOMA CLOUD property management software.',
    heading: 'MY-BOMA CLOUD Terms of Use',
  },
  '/privacy': {
    title: 'Privacy Policy | MY-BOMA CLOUD',
    description: 'How MY-BOMA CLOUD collects, uses and protects landlord, tenant and house hunter data.',
    heading: 'MY-BOMA CLOUD Privacy Policy',
  },
};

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

export const renderSpaShell = (rawTemplate: string, pathname: string) => {
  const path = normalizePath(pathname);
  const template = path === '/' ? rawTemplate : rawTemplate.replace(HOME_SHELL, '');
  const page = PUBLIC_PAGES[path];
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
