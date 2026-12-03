import {expireLapsedSubscriptions, processAutomatedSubscriptionReminders} from '../landlordSubscriptionHandlers.ts';
import {processAutomatedRentReminders} from '../notificationHandlers.ts';
import {syncAllRentInvoices} from '../rentInvoiceSync.ts';
import {insertNotification, sendEmail} from './notify.ts';
import {applyLateFees} from './ledger.ts';
import {processRentEscalations} from './agency.ts';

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
  return {expiredSubscriptions, subscriptionReminders, escalations, invoices, lateFees};
};
