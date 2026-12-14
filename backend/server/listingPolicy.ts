import type {SendEmailInput} from './services/email.ts';

/**
 * Homepage listing policy. A unit appears on the public feed only when it is vacant, has at
 * least MIN_LISTING_PHOTOS photos, and the MyBoma team has verified it (by calling the
 * contact number the landlord gave). Nothing else in the product depends on verification.
 */
export const MIN_LISTING_PHOTOS = 2;

export const qualifiesForPublicListing = (property: {
  status: string;
  images: readonly string[] | null | undefined;
  listingVerifiedAt: Date | string | null | undefined;
}) => property.status === 'available' && Boolean(property.listingVerifiedAt) && (property.images?.length ?? 0) >= MIN_LISTING_PHOTOS;

const ROLE_LABELS: Record<string, string> = {
  landlord: 'Landlord',
  tenant: 'Tenant',
  hunter: 'House hunter',
  caretaker: 'Caretaker',
  admin: 'Property manager / admin',
};

const nairobiTime = (date: Date) =>
  date.toLocaleString('en-KE', {dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Nairobi'});

/** Sent to the support inbox for every new account, however it was created. */
export const buildSignupAlertEmail = (input: {
  supportEmail: string;
  email: string;
  displayName?: string | null;
  role: string;
  phone?: string | null;
  method: string;
  invited: boolean;
  adminUrl: string;
  at?: Date;
}): SendEmailInput => {
  const role = ROLE_LABELS[input.role] ?? input.role;
  const name = input.displayName?.trim() || input.email;
  return {
    to: input.supportEmail,
    subject: `New MyBoma signup: ${name} (${role})`,
    replyTo: input.email.endsWith('@phone.myboma.app') ? undefined : input.email,
    template: {
      preheader: `${name} just created a ${role.toLowerCase()} account.`,
      heading: 'New user signed up',
      paragraphs: [`${name} just created a MyBoma account.`],
      details: [
        ['Name', input.displayName?.trim() || '—'],
        ['Email', input.email],
        ['Phone', input.phone?.trim() || '—'],
        ['Account type', role],
        ['Signed up with', input.method],
        ['Source', input.invited ? 'Invited' : 'Self-registered'],
        ['Time', nairobiTime(input.at ?? new Date())],
      ],
      button: {label: 'Open admin', url: input.adminUrl},
      footerNote: 'Internal alert sent to the MyBoma support inbox for every new account.',
    },
  };
};

type ListingSummary = {title: string; location: string; unitNumber?: string | null; images: readonly string[]; contactPhone?: string | null};

const unitLabel = (p: ListingSummary) => `${p.title}${p.unitNumber ? ` (${p.unitNumber})` : ''}`;

/** Tells the landlord their new listing is waiting for verification before it goes public. */
export const buildListingSubmittedEmail = (input: {to: string; name: string; listings: ListingSummary[]; dashboardUrl: string}): SendEmailInput => {
  const many = input.listings.length > 1;
  const missingPhotos = input.listings.filter((p) => p.images.length < MIN_LISTING_PHOTOS);
  return {
    to: input.to,
    subject: many ? 'Your listings are awaiting verification' : 'Your listing is awaiting verification',
    template: {
      preheader: 'The MyBoma team will call you to verify before it appears on the homepage.',
      heading: many ? 'Your listings are being verified' : 'Your listing is being verified',
      paragraphs: [
        `Hi ${input.name}, thanks for listing on MyBoma. Before a property appears on the public homepage listings, our team verifies it. We will call you on the contact number you gave us.`,
        'You can keep managing the property, tenants and rent in your dashboard while verification is in progress.',
        ...(missingPhotos.length
          ? [`Listings need at least ${MIN_LISTING_PHOTOS} photos to appear on the homepage. Please add photos to: ${missingPhotos.map(unitLabel).join(', ')}.`]
          : []),
      ],
      details: input.listings.slice(0, 10).map((p) => [unitLabel(p), p.location]),
      button: {label: 'Open your dashboard', url: input.dashboardUrl},
      footerNote: 'Sent because you added a property to MyBoma.',
    },
  };
};

/** Asks the support team to verify new listings. */
export const buildListingReviewEmail = (input: {
  supportEmail: string;
  landlordName: string;
  landlordEmail: string;
  landlordPhone?: string | null;
  listings: ListingSummary[];
  adminUrl: string;
}): SendEmailInput => ({
  to: input.supportEmail,
  subject: `Listing to verify: ${input.landlordName} (${input.listings.length} ${input.listings.length === 1 ? 'unit' : 'units'})`,
  replyTo: input.landlordEmail,
  template: {
    heading: 'New listing awaiting verification',
    paragraphs: [
      `${input.landlordName} added ${input.listings.length === 1 ? 'a property' : `${input.listings.length} properties`}. Call them to verify, then approve it in Admin → Properties → Listing verification.`,
    ],
    details: [
      ['Landlord', `${input.landlordName} <${input.landlordEmail}>`],
      ['Contact phone', input.listings.find((p) => p.contactPhone)?.contactPhone || input.landlordPhone || '—'],
      ...input.listings.slice(0, 10).map((p): [string, string] => [unitLabel(p), `${p.location} · ${p.images.length} photo${p.images.length === 1 ? '' : 's'}`]),
    ],
    button: {label: 'Review listings', url: input.adminUrl},
    footerNote: 'Internal alert sent to the MyBoma support inbox.',
  },
});

/** Tells the landlord their listing is now public. */
export const buildListingVerifiedEmail = (input: {to: string; name: string; listing: ListingSummary; listingsUrl: string}): SendEmailInput => ({
  to: input.to,
  subject: `Verified: ${unitLabel(input.listing)} is now live on MyBoma`,
  template: {
    heading: 'Your listing is verified',
    paragraphs: [`Hi ${input.name}, we have verified ${unitLabel(input.listing)} in ${input.listing.location}. It now appears on the MyBoma homepage listings for house hunters.`],
    button: {label: 'See the listings', url: input.listingsUrl},
    footerNote: 'Sent because you listed a property on MyBoma.',
  },
});

/** Policy update for landlords whose existing listings no longer meet the homepage rules. */
export const buildListingPolicyNoticeEmail = (input: {to: string; name: string; dashboardUrl: string; termsUrl: string}): SendEmailInput => ({
  to: input.to,
  subject: 'We have updated our listing policy and Terms of Use',
  template: {
    preheader: `Add at least ${MIN_LISTING_PHOTOS} photos and a reachable phone number to appear on the homepage.`,
    heading: 'An update to our listing policy',
    paragraphs: [
      `Hi ${input.name}, we have updated our listing policy and Terms of Use. Every landlord and property manager must now upload at least ${MIN_LISTING_PHOTOS} photos of each property and give a reachable contact phone number. The MyBoma team calls that number to verify a listing before it appears on the public homepage.`,
      'Your property does not yet meet these requirements, so we have removed it from the homepage listings for now. Nothing else has changed: you can keep managing it, your tenants and rent in your dashboard as usual.',
      `To get it listed again, open the property in your dashboard, add at least ${MIN_LISTING_PHOTOS} photos and your contact phone number, and save. We will call you to verify it.`,
    ],
    button: {label: 'Update my property', url: input.dashboardUrl},
    closing: [`Read the updated Terms of Use: ${input.termsUrl}`],
    footerNote: 'Sent to MyBoma landlords and property managers about a change to our listing policy.',
  },
});
