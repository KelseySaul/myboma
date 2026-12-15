import {and, eq, gte, inArray, lte, sql} from 'drizzle-orm';
import {invoiceBalance} from '../../shared/billing.ts';
import {billingDateInDays, billingToday, daysUntilDueDate} from '../../shared/rentInvoices.ts';
import {db, schema} from '../db/client.ts';
import {canManageRentPayment} from '../db/authz.ts';
import {appBaseUrl, buildAccountPortalUrl} from './http/config.ts';
import type {SendEmailInput} from './services/email.ts';
import {smsTenant} from './services/ledger.ts';
import {sendPushToEmail} from './services/notify.ts';
import {resolveLivePlanEntitlements} from './services/subscriptionPlans.ts';
import {toActor} from './types.ts';
import type {AuthenticatedRequest} from './types.ts';

export type NotificationDependencies = {
  sendEmail: (args: SendEmailInput) => Promise<void>;
  insertNotification: (payload: {
    recipientEmail: string;
    platformId?: string | null;
    type?: string | null;
    title: string;
    message?: string | null;
    propertyId?: string | null;
    read?: boolean;
    url?: string;
  }) => Promise<void>;
};

export const sendOneSignalPushNotification = async (
  email: string,
  title: string,
  message: string,
  url?: string,
) => sendPushToEmail(email, title, message, {url, data: {type: 'reminder'}});

/** Looks up a rent payment plus its property's display fields in one query. */
async function findRentPaymentWithProperty(rentPaymentId: string) {
  const [row] = await db
    .select({
      payment: schema.rentPayments,
      propertyTitle: schema.properties.title,
      propertyUnitNumber: schema.properties.unitNumber,
      propertyLocation: schema.properties.location,
    })
    .from(schema.rentPayments)
    .innerJoin(schema.properties, eq(schema.properties.id, schema.rentPayments.propertyId))
    .where(eq(schema.rentPayments.id, rentPaymentId))
    .limit(1);
  return row;
}

async function dispatchRentReminderForPayment(
  rentPaymentId: string,
  actor: ReturnType<typeof toActor>,
  deps: NotificationDependencies,
): Promise<{ok: true; tenantEmail: string} | {ok: false; status: number; error: string}> {
  const {sendEmail, insertNotification} = deps;
  const row = await findRentPaymentWithProperty(rentPaymentId);
  if (!row) {
    return {ok: false, status: 404, error: 'Rent payment not found.'};
  }
  const payment = row.payment;

  if (actor.role === 'caretaker' || !(await canManageRentPayment(actor, payment))) {
    return {ok: false, status: 403, error: 'You do not have permission to send reminders for this property.'};
  }

  if (payment.status === 'paid') {
    return {ok: false, status: 400, error: 'This rent payment is already paid.'};
  }

  // Fetch tenant info (tenantId historically holds either an email or a uid)
  const tenantId = String(payment.tenantId);
  const tenant = tenantId.includes('@')
    ? await db.query.users.findFirst({where: sql`lower(${schema.users.email}) = ${tenantId.toLowerCase()}`, columns: {email: true}})
    : await db.query.users.findFirst({where: eq(schema.users.uid, tenantId), columns: {email: true}});

  const tenantEmail = tenant?.email || payment.tenantId;
  if (!tenantEmail || !tenantEmail.includes('@')) {
    return {ok: false, status: 422, error: 'Tenant email not found or invalid.'};
  }

  const amount = invoiceBalance(payment).toLocaleString('en-KE');
  const propertyLabel = row.propertyTitle || row.propertyUnitNumber || 'your unit';
  const dueDateStr = new Date(payment.dueDate).toLocaleDateString('en-KE', {weekday: 'short', month: 'short', day: 'numeric'});
  const todayIso = new Date().toISOString().split('T')[0];
  const isOverdue = payment.status === 'overdue' || payment.dueDate < todayIso;
  const title = isOverdue ? 'Overdue Rent Reminder' : 'Rent Reminder';
  const message = isOverdue
    ? `Reminder: Your rent payment of KES ${amount} for ${propertyLabel} was due on ${dueDateStr} and is now overdue. Please pay promptly via MyBoma.`
    : `Friendly reminder: Your rent payment of KES ${amount} for ${propertyLabel} is due on ${dueDateStr}.`;

  // insertNotification persists the in-app alert and triggers the OneSignal push once,
  // avoiding duplicate push notifications on the tenant's device.
  await Promise.allSettled([
    insertNotification({
      recipientEmail: tenantEmail.toLowerCase(),
      platformId: payment.platformId,
      type: 'reminder',
      title,
      message,
      propertyId: payment.propertyId,
      read: false,
    }),
    sendEmail({
      to: tenantEmail,
      subject: `${title}: KES ${amount} for ${propertyLabel}`,
      template: {
        preheader: message,
        heading: title,
        paragraphs: [message],
        details: [
          ['Property', propertyLabel],
          ['Amount', `KES ${amount}`],
          ['Due date', dueDateStr],
        ],
        button: {label: 'Pay rent', url: buildAccountPortalUrl(tenantEmail, {tab: 'finances'})},
        footerNote: 'Already paid? You can ignore this reminder.',
      },
    }),
    smsTenant(payment.landlordId, payment.tenantId, `MyBoma: ${message}`),
  ]);

  return {ok: true, tenantEmail: tenantEmail.toLowerCase()};
}

export const handleSendRentReminder = async (
  req: AuthenticatedRequest,
  res: any,
  deps: NotificationDependencies
) => {
  const {rentPaymentId} = req.validatedBody as {rentPaymentId: string};
  const actor = toActor(req.profile!);
  const result = await dispatchRentReminderForPayment(rentPaymentId, actor, deps);
  if ('error' in result) {
    return res.status(result.status).json({error: result.error});
  }
  return res.json({success: true, message: 'Reminder sent successfully.'});
};

export const handleSendBulkRentReminders = async (
  req: AuthenticatedRequest,
  res: any,
  deps: NotificationDependencies
) => {
  const {rentPaymentIds} = req.validatedBody as {rentPaymentIds: string[]};
  const actor = toActor(req.profile!);
  const uniqueIds = [...new Set(rentPaymentIds)].slice(0, 50);

  let sent = 0;
  let skipped = 0;
  let failed = 0;

  await Promise.all(
    uniqueIds.map(async (id) => {
      try {
        const result = await dispatchRentReminderForPayment(id, actor, deps);
        if (!('error' in result)) sent += 1;
        else if (result.status === 400 || result.status === 403 || result.status === 404) skipped += 1;
        else failed += 1;
      } catch {
        failed += 1;
      }
    }),
  );

  return res.json({
    success: true,
    sent,
    skipped,
    failed,
    message: sent === 1 ? '1 reminder sent.' : `${sent} reminders sent.`,
  });
};

export const processAutomatedRentReminders = async (deps: NotificationDependencies) => {
  const {sendEmail, insertNotification} = deps;

  // Notify tenants when rent is 2 days away, due tomorrow/today, or already overdue (Nairobi calendar).
  const today = new Date();
  const todayIso = billingToday(today);
  const twoDaysOutIso = billingDateInDays(2, today);

  const rows = await db
    .select({
      payment: schema.rentPayments,
      propertyTitle: schema.properties.title,
      propertyUnitNumber: schema.properties.unitNumber,
    })
    .from(schema.rentPayments)
    .innerJoin(schema.properties, eq(schema.properties.id, schema.rentPayments.propertyId))
    .where(
      and(
        // Only unpaid invoices; prepaid / paid / verifying invoices are never reminded.
        inArray(schema.rentPayments.status, ['pending', 'overdue']),
        lte(schema.rentPayments.dueDate, twoDaysOutIso),
      ),
    );

  if (rows.length === 0) return;

  // Check landlord account status so reminders never fire for suspended accounts.
  const landlordIds = [...new Set(rows.map((r) => r.payment.landlordId))];
  const accountColumns = {
    uid: schema.users.uid,
    status: schema.users.status,
    role: schema.users.role,
    isAdmin: schema.users.isAdmin,
    isSuperAdmin: schema.users.isSuperAdmin,
    isDemo: schema.users.isDemo,
    managedByAdminId: schema.users.managedByAdminId,
    subscriptionPlan: schema.users.subscriptionPlan,
    subscriptionStatus: schema.users.subscriptionStatus,
    subscriptionExpiresAt: schema.users.subscriptionExpiresAt,
  };
  const landlords = await db.select(accountColumns).from(schema.users).where(inArray(schema.users.uid, landlordIds));
  const managerIds = [...new Set(landlords.map((l) => l.managedByAdminId).filter((id): id is string => Boolean(id)))];
  const managers = managerIds.length
    ? await db.select(accountColumns).from(schema.users).where(inArray(schema.users.uid, managerIds))
    : [];
  const managerById = new Map(managers.map((m) => [m.uid, m]));

  // Scheduled reminders are a Starter-and-up perk (manual "Remind" works on every plan). The
  // perk only counts on an active plan; an agency's plan also covers the landlords it manages.
  const hasAutoReminders = async (account: (typeof landlords)[number] | undefined) =>
    Boolean(account && account.status !== 'suspended' && (await resolveLivePlanEntitlements(account)).perks.includes('autoReminders'));
  const activeLandlordIds = new Set<string>();
  for (const landlord of landlords) {
    if (landlord.status === 'suspended') continue;
    const manager = landlord.managedByAdminId ? managerById.get(landlord.managedByAdminId) : undefined;
    if ((await hasAutoReminders(landlord)) || (await hasAutoReminders(manager))) activeLandlordIds.add(landlord.uid);
  }

  for (const row of rows) {
    const payment = row.payment;
    if (!activeLandlordIds.has(payment.landlordId)) continue;

    let tenantEmail = String(payment.tenantId);
    let platformId = payment.platformId;
    if (!tenantEmail.includes('@')) {
      const tenant = await db.query.users.findFirst({
        where: eq(schema.users.uid, payment.tenantId),
        columns: {email: true, platformId: true},
      });
      if (!tenant?.email) continue;
      tenantEmail = tenant.email;
      platformId = platformId || tenant.platformId;
    }

    // The balance still owed (part payments and added charges included), not the original bill.
    const amount = invoiceBalance(payment).toLocaleString('en-KE');
    const propertyLabel = row.propertyTitle || row.propertyUnitNumber || 'your unit';
    const daysLeft = daysUntilDueDate(payment.dueDate, todayIso);
    const dueDateObj = new Date(`${String(payment.dueDate).slice(0, 10)}T00:00:00Z`);
    const dueDateStr = dueDateObj.toLocaleDateString('en-KE', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    });

    let title: string;
    let message: string;
    if (daysLeft < 0) {
      title = 'Rent Overdue Notice';
      message = `Notice: Your rent payment of KES ${amount} for ${propertyLabel} was due on ${dueDateStr} and is currently overdue. Please settle it on MyBoma.`;
    } else if (daysLeft === 0) {
      title = 'Rent Due Today';
      message = `Reminder: Your rent payment of KES ${amount} for ${propertyLabel} is due today (${dueDateStr}). Pay easily via M-Pesa or card on MyBoma.`;
    } else if (daysLeft === 1) {
      title = 'Rent Due Tomorrow';
      message = `Friendly reminder: Your rent payment of KES ${amount} for ${propertyLabel} is due tomorrow (${dueDateStr}).`;
    } else {
      title = 'Rent Due in 2 Days';
      message = `Friendly reminder: Your rent payment of KES ${amount} for ${propertyLabel} is due in 2 days (${dueDateStr}).`;
    }

    // Deduplicate per tenant + property + reminder milestone within the last 24h.
    const since = new Date(today.getTime() - 24 * 60 * 60 * 1000);
    const recentNotifs = await db
      .select({id: schema.notifications.id})
      .from(schema.notifications)
      .where(
        and(
          eq(schema.notifications.propertyId, payment.propertyId),
          sql`lower(${schema.notifications.recipientEmail}) = ${tenantEmail.toLowerCase()}`,
          eq(schema.notifications.title, title),
          gte(schema.notifications.createdAt, since),
        ),
      )
      .limit(1);

    if (recentNotifs.length > 0) continue;

    const results = await Promise.allSettled([
      insertNotification({
        recipientEmail: tenantEmail.toLowerCase(),
        platformId,
        type: 'reminder',
        title,
        message,
        propertyId: payment.propertyId,
        read: false,
      }),
      sendEmail({
        to: tenantEmail,
        subject: `${title}: KES ${amount} for ${propertyLabel}`,
        template: {
          preheader: message,
          heading: title,
          paragraphs: [message],
          details: [
            ['Property', propertyLabel],
            ['Amount', `KES ${amount}`],
            ['Due date', dueDateStr],
          ],
          button: {label: 'Pay rent', url: buildAccountPortalUrl(tenantEmail, {tab: 'finances'})},
          footerNote: 'Already paid? You can ignore this reminder.',
        },
      }),
      smsTenant(payment.landlordId, payment.tenantId, `MyBoma: ${message}`),
    ]);
    for (const result of results) {
      if (result.status === 'rejected') console.error(`[Reminders] Delivery failed for payment ${payment.id}:`, result.reason);
    }
  }
};
