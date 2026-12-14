import {DEFAULT_SUPPORT_EMAIL} from '../contactPolicy.ts';
import {appBaseUrl} from '../http/config.ts';
import {buildListingReviewEmail, buildSignupAlertEmail} from '../listingPolicy.ts';
import {sendEmail} from './email.ts';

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

export const alertSupportOfNewListings = (input: Omit<Parameters<typeof buildListingReviewEmail>[0], 'supportEmail' | 'adminUrl'>) => {
  deliver(
    'Listing review',
    buildListingReviewEmail({...input, supportEmail: supportInbox(), adminUrl: `${appBaseUrl}/?tab=properties`}),
  );
};
