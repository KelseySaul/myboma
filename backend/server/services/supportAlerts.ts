import {DEFAULT_SUPPORT_EMAIL} from '../contactPolicy.ts';
import {appBaseUrl} from '../http/config.ts';
import {buildListingReviewEmail, buildSignupAlertEmail} from '../listingPolicy.ts';
import {and, eq} from 'drizzle-orm';
import {db, schema} from '../../db/client.ts';
import {withSystemAccess} from '../../db/requestContext.ts';
import {sendEmail} from './email.ts';
import {insertNotification} from './notify.ts';

/** The inbox that receives internal alerts (new signups, listings to verify). */
export const supportInbox = () => (process.env.SUPPORT_EMAIL || DEFAULT_SUPPORT_EMAIL).trim();

/** Fire-and-forget: an alert that fails to send must never fail the signup itself. */
const deliver = (label: string, message: Parameters<typeof sendEmail>[0]) => {
  void sendEmail(message).catch((error) => console.error(`[SupportAlert] ${label} email failed:`, error));
};

export const alertSupportOfSignup = (input: {
  email: string;
  displayName?: string | null;
  role: string;
  phone?: string | null;
  method: string;
  invited: boolean;
}) => {
  deliver(
    'Signup',
    buildSignupAlertEmail({...input, supportEmail: supportInbox(), adminUrl: `${appBaseUrl}/?tab=registered`}),
  );
};

export const alertSupportOfNewListings = (
  emailInput: Omit<Parameters<typeof buildListingReviewEmail>[0], 'supportEmail' | 'adminUrl'>,
) => {
  const adminUrl = `${appBaseUrl}/?tab=properties`;
  deliver('Listing review', buildListingReviewEmail({...emailInput, supportEmail: supportInbox(), adminUrl}));
  void notifySuperAdminsOfNewListings(emailInput.landlordName, emailInput.listings, adminUrl).catch((error) =>
    console.error('[SupportAlert] Listing review notification failed:', error),
  );
};

/** In-app + push alert to every super admin: a landlord posted listings that need verifying. */
const notifySuperAdminsOfNewListings = (
  landlordName: string,
  listings: {title: string; location: string}[],
  url: string,
) =>
  // Runs outside the landlord's RLS scope: they cannot see super admin accounts.
  withSystemAccess(async () => {
    const admins = await db.query.users.findMany({
      where: and(eq(schema.users.isSuperAdmin, true), eq(schema.users.status, 'active')),
      columns: {email: true},
    });
    const first = listings[0];
    const title = listings.length === 1 ? 'New listing to verify' : `${listings.length} new listings to verify`;
    const message =
      listings.length === 1
        ? `${landlordName} posted ${first.title} in ${first.location}. Review the photos and contact details, then verify it.`
        : `${landlordName} posted ${listings.length} units, starting with ${first.title}. Review and verify them.`;
    for (const admin of admins) {
      if (!admin.email) continue;
      await insertNotification({
        recipientEmail: admin.email,
        type: 'listing_review',
        title,
        message,
        url,
      }).catch((error) => console.error('[SupportAlert] Admin notification failed:', error));
    }
  });
