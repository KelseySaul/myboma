/**
 * Emails the listing-policy update (2+ photos and a reachable phone, then MyBoma verifies)
 * to landlords whose listings were taken off the homepage. Dry run by default.
 *   npx tsx backend/scripts/send-listing-policy-notice.ts <email> [<email>...]          prints the email
 *   npx tsx backend/scripts/send-listing-policy-notice.ts <email> [<email>...] --send   sends it
 */
import '../env.ts';
import {sql} from 'drizzle-orm';
import {rootDb as db} from '../db/client.ts';
import * as schema from '../db/schema/index.js';
import {appBaseUrl} from '../server/http/config.ts';
import {buildListingPolicyNoticeEmail} from '../server/listingPolicy.ts';
import {renderEmail, sendEmail} from '../server/services/email.ts';

const args = process.argv.slice(2);
const send = args.includes('--send');
const emails = args.filter((a) => a !== '--send').map((a) => a.trim().toLowerCase());
if (!emails.length) {
  console.error('Usage: npx tsx backend/scripts/send-listing-policy-notice.ts <email> [<email>...] [--send]');
  process.exit(2);
}

for (const email of emails) {
  const user = await db.query.users.findFirst({
    where: sql`lower(${schema.users.email}) = ${email}`,
    columns: {email: true, displayName: true, role: true},
  });
  if (!user) {
    console.warn(`!! No account for ${email}; skipped`);
    continue;
  }
  const message = buildListingPolicyNoticeEmail({
    to: user.email,
    name: user.displayName?.trim() || user.email,
    dashboardUrl: `${appBaseUrl}/?tab=properties`,
    termsUrl: `${appBaseUrl}/terms`,
  });
  if (!send) {
    console.log(`--- DRY RUN to ${user.email} (${user.role}) ---\nSubject: ${message.subject}\n\n${renderEmail(message.template!).text}\n`);
    continue;
  }
  await sendEmail(message);
  console.log(`Sent listing policy notice to ${user.email}`);
}
process.exit(0);
