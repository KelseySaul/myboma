import {eq, sql} from 'drizzle-orm';
import {db, schema} from '../../db/client.ts';
import type {RentPaymentRecord, UserProfileRecord} from '../types.ts';
import {appBaseUrl, buildAccountPortalUrl} from '../http/config.ts';
import {buildOfficialReceiptAttachment, sendEmail} from './email.ts';

export {sendEmail};

const DEFAULT_ONESIGNAL_APP_ID = '16fe44a9-e285-4d7d-85f0-8b82014b9a71';

export type PushNotificationOptions = {
  url?: string;
  data?: Record<string, unknown>;
};

export const sendPushNotification = async (
  targetUserId: string,
  title: string,
  message: string,
  options: PushNotificationOptions = {},
) => {
  const appId = process.env.ONESIGNAL_APP_ID || DEFAULT_ONESIGNAL_APP_ID;
  const apiKey = process.env.ONESIGNAL_REST_API_KEY?.trim();
  if (!apiKey) {
    console.warn('[OneSignal] ONESIGNAL_REST_API_KEY is not configured; push delivery skipped (in-app alert still saved).');
    return null;
  }

  // OneSignal v2 REST API keys (os_v2_app_...) require "Key <token>"; legacy REST keys use "Basic <token>".
  const authHeader = apiKey.startsWith('os_v2_') ? `Key ${apiKey}` : `Basic ${apiKey}`;
  const targetUrl = options.url || appBaseUrl;

  const response = await fetch('https://api.onesignal.com/notifications', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      Authorization: authHeader,
    },
    body: JSON.stringify({
      app_id: appId,
      target_channel: 'push',
      include_aliases: {
        external_id: [targetUserId],
      },
      headings: {en: title},
      contents: {en: message},
      url: targetUrl,
      web_url: targetUrl,
      priority: 10,
      ...(options.data ? {data: options.data} : {}),
    }),
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    console.error('[OneSignal] Push failed:', response.status, errorText);
    return null;
  }

  return response.json().catch(() => null);
};

export const sendPushToEmail = async (
  email: string,
  title: string,
  message: string,
  options: PushNotificationOptions = {},
) => {
  const user = await db.query.users.findFirst({
    where: sql`lower(${schema.users.email}) = ${email.trim().toLowerCase()}`,
    columns: {uid: true},
  });
  if (!user?.uid) return null;
  return sendPushNotification(user.uid, title, message, options);
};

export const insertNotification = async (payload: {
  recipientEmail: string;
  platformId?: string | null;
  type?: string | null;
  title: string;
  message?: string | null;
  propertyId?: string | null;
  read?: boolean;
  url?: string;
}) => {
  const {url, ...dbPayload} = payload;
  // Savepoint: callers often swallow notification failures; that must not abort their transaction.
  await db.transaction((tx) => tx.insert(schema.notifications).values(dbPayload));

  const title = String(payload.title || 'New Notification');
  const message = String(payload.message || 'You have a new update.');
  await sendPushToEmail(payload.recipientEmail, title, message, {
    url: url || appBaseUrl,
    data: {
      type: payload.type ?? 'notification',
      ...(payload.propertyId ? {propertyId: payload.propertyId} : {}),
    },
  }).catch((err) => {
    console.error('[OneSignal] Failed to send push:', err);
  });
};

export const notifyRentPaymentSuccess = async ({
  payment,
  tenant,
  landlord,
  property,
  providerReference,
}: {
  payment: RentPaymentRecord;
  tenant?: UserProfileRecord | null;
  landlord: UserProfileRecord;
  property?: {title?: string; unitNumber?: string; location?: string} | null;
  providerReference?: string | null;
}) => {
  const amount = Number(payment.amount).toLocaleString('en-KE');
  const formattedAmount = `KES ${amount}`;
  const propertyLabel = property?.title || property?.unitNumber || 'your unit';
  const tenantEmail = tenant?.email || payment.tenantId;
  const tenantName = tenant?.displayName || tenantEmail;
  const platformId = payment.platformId || tenant?.platformId || landlord.platformId || null;
  const paidDate = new Date();
  const paidDateStr = paidDate.toLocaleDateString('en-KE', {day: 'numeric', month: 'long', year: 'numeric'});
  const receiptNumber = `MB-RENT-${payment.id.replace(/[^A-Za-z0-9]/g, '').slice(0, 8).toUpperCase()}`;

  // If this landlord is managed by a Property Manager / Agency, send them a receipt copy too.
  let propertyManager: {email: string; displayName: string | null} | null = null;
  try {
    const ownerRow = await db.query.users.findFirst({
      where: eq(schema.users.uid, landlord.uid),
      columns: {managedByAdminId: true, rentRecipientId: true},
    });
    const managerUid = ownerRow?.managedByAdminId || (ownerRow?.rentRecipientId && ownerRow.rentRecipientId !== landlord.uid ? ownerRow.rentRecipientId : null);
    if (managerUid && managerUid !== landlord.uid) {
      const mgr = await db.query.users.findFirst({
        where: eq(schema.users.uid, managerUid),
        columns: {email: true, displayName: true},
      });
      if (mgr?.email && mgr.email.toLowerCase() !== landlord.email.toLowerCase()) {
        propertyManager = mgr;
      }
    }
  } catch {
    /* manager lookup should never block receipts */
  }

  const rentReceiptAttachment = buildOfficialReceiptAttachment({
    receiptNumber,
    title: `Rent Payment — ${propertyLabel}`,
    recipientName: tenantName,
    recipientEmail: tenantEmail,
    accountType: 'Tenant',
    amountFormatted: formattedAmount,
    paidAt: paidDate,
    rows: [
      ['Property / unit', propertyLabel],
      ...(property?.location ? [['Location', property.location] as [string, string]] : []),
      ['Tenant', tenantName],
      ['Landlord', landlord.displayName || landlord.email],
      ['Date paid', paidDateStr],
      ...(providerReference ? [['Reference', providerReference] as [string, string]] : []),
      ['Amount paid', formattedAmount],
    ],
    footer: 'Official rent payment receipt issued via MyBoma.',
  });

  const tasks: Promise<unknown>[] = [
    insertNotification({
      recipientEmail: tenantEmail.toLowerCase(),
      platformId,
      type: 'receipt',
      title: 'Rent Cleared',
      message: `Your rent payment of ${formattedAmount} for ${propertyLabel} has been confirmed. Receipt ${receiptNumber}.`,
      propertyId: payment.propertyId,
      read: false,
      url: buildAccountPortalUrl(tenantEmail, {tab: 'finances'}),
    }),
    insertNotification({
      recipientEmail: landlord.email.toLowerCase(),
      platformId,
      type: 'receipt',
      title: 'Rent Received',
      message: `${tenantName} paid ${formattedAmount} for ${propertyLabel}. Receipt ${receiptNumber}.`,
      propertyId: payment.propertyId,
      read: false,
      url: buildAccountPortalUrl(landlord.email, {tab: 'finances'}),
    }),
    sendEmail({
      to: tenantEmail,
      subject: `Rent receipt (${receiptNumber}): ${formattedAmount} for ${propertyLabel}`,
      attachments: [rentReceiptAttachment],
      template: {
        preheader: `${formattedAmount} received for ${propertyLabel}. Official receipt attached.`,
        heading: 'Official rent receipt',
        paragraphs: [
          `We received your rent payment for ${propertyLabel}. Your printable receipt (${receiptNumber}) is attached to this email.`,
        ],
        callout: {label: 'Amount paid', value: formattedAmount, sublabel: `Receipt ${receiptNumber} · Status: PAID`},
        details: [
          ['Receipt number', receiptNumber],
          ['Property', propertyLabel],
          ...(property?.location ? [['Location', property.location] as [string, string]] : []),
          ['Date paid', paidDateStr],
          ...(providerReference ? [['Reference', providerReference] as [string, string]] : []),
        ],
        button: {label: 'Open your MyBoma account', url: buildAccountPortalUrl(tenantEmail, {tab: 'finances'})},
        footerNote: 'Sent because you paid rent through MyBoma.',
      },
    }),
    sendEmail({
      to: landlord.email,
      subject: `Rent receipt (${receiptNumber}): ${formattedAmount} from ${tenantName}`,
      attachments: [rentReceiptAttachment],
      template: {
        preheader: `${tenantName} paid ${formattedAmount} for ${propertyLabel}. Receipt attached.`,
        heading: 'Rent payment receipt',
        paragraphs: [
          `${tenantName} paid rent for ${propertyLabel}. The invoice is marked as paid and a printable receipt (${receiptNumber}) is attached.`,
        ],
        callout: {label: 'Amount received', value: formattedAmount, sublabel: `Receipt ${receiptNumber} · Status: PAID`},
        details: [
          ['Receipt number', receiptNumber],
          ['Tenant', tenantName],
          ['Property', propertyLabel],
          ['Date paid', paidDateStr],
          ...(providerReference ? [['Reference', providerReference] as [string, string]] : []),
        ],
        button: {label: 'Open Rent & Payments', url: buildAccountPortalUrl(landlord.email, {tab: 'finances'})},
        footerNote: 'Sent because you manage this property on MyBoma.',
      },
    }),
  ];

  if (propertyManager) {
    tasks.push(
      insertNotification({
        recipientEmail: propertyManager.email.toLowerCase(),
        platformId,
        type: 'receipt',
        title: 'Managed Rent Received',
        message: `${tenantName} paid ${formattedAmount} for ${propertyLabel} (${landlord.displayName || landlord.email}). Receipt ${receiptNumber}.`,
        propertyId: payment.propertyId,
        read: false,
        url: buildAccountPortalUrl(propertyManager.email, {tab: 'finances'}),
      }),
      sendEmail({
        to: propertyManager.email,
        subject: `Client rent receipt (${receiptNumber}): ${formattedAmount} — ${propertyLabel}`,
        attachments: [rentReceiptAttachment],
        template: {
          preheader: `${tenantName} paid ${formattedAmount} for ${propertyLabel}. Receipt attached.`,
          heading: 'Client rent payment receipt',
          paragraphs: [
            `${tenantName} paid rent for ${propertyLabel} (landlord: ${landlord.displayName || landlord.email}). The printable receipt (${receiptNumber}) is attached for your agency records.`,
          ],
          callout: {label: 'Amount paid', value: formattedAmount, sublabel: `Receipt ${receiptNumber} · Status: PAID`},
          details: [
            ['Receipt number', receiptNumber],
            ['Landlord', landlord.displayName || landlord.email],
            ['Tenant', tenantName],
            ['Property', propertyLabel],
            ['Date paid', paidDateStr],
            ...(providerReference ? [['Reference', providerReference] as [string, string]] : []),
          ],
          button: {label: 'Open your Agency workspace', url: buildAccountPortalUrl(propertyManager.email, {tab: 'finances'})},
          footerNote: 'Sent because you manage this landlord account on MyBoma.',
        },
      }),
    );
  }

  await Promise.all(tasks);
};
