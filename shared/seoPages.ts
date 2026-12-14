/**
 * Title, description and crawlable heading for each public page. The server writes them into
 * index.html (backend/server/http/seo.ts); the app sets the title again on in-app navigation.
 */
export interface PageMeta {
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
