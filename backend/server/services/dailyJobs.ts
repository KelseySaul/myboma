import {expireLapsedSubscriptions, processAutomatedSubscriptionReminders} from '../landlordSubscriptionHandlers.ts';
import {processAutomatedRentReminders} from '../notificationHandlers.ts';
import {syncAllRentInvoices} from '../rentInvoiceSync.ts';
import {insertNotification, sendEmail} from './notify.ts';
import {applyLateFees} from './ledger.ts';
import {processRentEscalations} from './agency.ts';
import {and, isNotNull, lte} from 'drizzle-orm';
import {db, schema} from '../../db/client.ts';
import {purgeUserAccount} from '../adminHandlers.ts';

/** Permanently deletes accounts whose 30-day self-service deletion window has passed. */
const purgeDeletedAccounts = async () => {
  const due = await db.query.users.findMany({
    where: and(isNotNull(schema.users.deletionScheduledFor), lte(schema.users.deletionScheduledFor, new Date())),
    columns: {uid: true, email: true, isSuperAdmin: true},
    limit: 200,
  });
  let purged = 0;
  for (const user of due) {
    if (user.isSuperAdmin) continue;
    try {
      await purgeUserAccount(user.uid, user.email);
      purged++;
    } catch (error) {
      console.error('[DailyJobs] Account purge failed:', user.uid, error);
    }
  }
  return purged;
};

/**
 * Daily scheduled work. On Render / Vercel this is invoked by GitHub Actions Cron hitting
 * /api/cron/daily with `Authorization: Bearer $CRON_SECRET`; in-process node-cron runs locally.
 * Order matters: expire lapsed plans, remind landlords/PMs about renewals, refresh rent invoices,
 * add late fees, then remind tenants about upcoming/overdue rent.
 */
export const runDailyJobs = async () => {
  const expiredSubscriptions = await expireLapsedSubscriptions();
  const subscriptionReminders = await processAutomatedSubscriptionReminders({sendEmail, insertNotification});
  // Rent increases first, so this month's new invoices already bill the new rent.
  const escalations = await processRentEscalations();
  const invoices = await syncAllRentInvoices();
  // After overdue statuses are refreshed by the sync, before reminders quote balances.
  const lateFees = await applyLateFees();
  await processAutomatedRentReminders({sendEmail, insertNotification});
  const purgedAccounts = await purgeDeletedAccounts();
  return {expiredSubscriptions, subscriptionReminders, escalations, invoices, lateFees, purgedAccounts};
};
