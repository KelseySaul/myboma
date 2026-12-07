import {eq, sql} from 'drizzle-orm';
import {db, schema} from '../../db/client.ts';
import type {RentPaymentRecord, UserProfileRecord} from '../types.ts';
import {
  DEDUCTION_CATEGORY_LABELS,
  type DeductionCategory,
  type MoveOutDeduction,
  type MoveOutSettlementSummary,
} from '../../../shared/depositSettlement.ts';
import {appBaseUrl, buildAccountPortalUrl} from '../http/config.ts';
import {buildOfficialReceiptAttachment, sendEmail} from './email.ts';
import {sendSms} from './sms.ts';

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
  const totalNum = Number(payment.amount);
  const depositPortionNum = Number(payment.depositPortion ?? 0);
  const isMoveInInvoice = payment.invoiceType === 'move_in' && depositPortionNum > 0;
  const rentPortionNum = isMoveInInvoice ? Math.max(0, totalNum - depositPortionNum) : totalNum;
  const amount = totalNum.toLocaleString('en-KE');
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

  const moveInBreakdownRows: [string, string][] = isMoveInInvoice
    ? [
        ['First month rent', `KES ${rentPortionNum.toLocaleString('en-KE')}`],
        ['Refundable security deposit (held)', `KES ${depositPortionNum.toLocaleString('en-KE')}`],
      ]
    : [];

  const rentReceiptAttachment = buildOfficialReceiptAttachment({
    receiptNumber,
    title: isMoveInInvoice ? `Move-In Rent & Deposit — ${propertyLabel}` : `Rent Payment — ${propertyLabel}`,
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
      ...moveInBreakdownRows,
      ['Total paid', formattedAmount],
    ],
    footer: isMoveInInvoice
      ? 'Official move-in rent & refundable security deposit receipt issued via MyBoma.'
      : 'Official rent payment receipt issued via MyBoma.',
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

  // SMS receipt, unless the landlord turned SMS off.
  if ((landlord as {smsNotificationsEnabled?: boolean}).smsNotificationsEnabled !== false && tenant?.phone) {
    tasks.push(sendSms(tenant.phone, `MyBoma: ${formattedAmount} received for ${propertyLabel}. Receipt ${receiptNumber}${providerReference ? `, ref ${providerReference}` : ''}. Thank you.`));
  }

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

const fmtKes = (n: number) => `KES ${Math.round(Number(n) || 0).toLocaleString('en-KE')}`;

/**
 * Emails an official printable Move-Out & Security Deposit Settlement Statement
 * to the tenant, landlord, and managing property manager (if any).
 */
export const notifyMoveOutSettlement = async (input: {
  leaseId: string;
  propertyId: string;
  propertyTitle: string;
  propertyLocation?: string | null;
  platformId?: string | null;
  tenantEmail: string;
  tenantName: string;
  landlord: {uid: string; email: string; displayName?: string | null};
  deductions: MoveOutDeduction[];
  summary: MoveOutSettlementSummary;
  refundStatus: string;
  refundMethod?: string | null;
  refundReference?: string | null;
  moveOutNotes?: string | null;
}) => {
  const statementNumber = `MB-DEP-${input.leaseId.replace(/[^A-Za-z0-9]/g, '').slice(0, 8).toUpperCase()}`;
  const settledAt = new Date();
  const dateStr = settledAt.toLocaleDateString('en-KE', {day: 'numeric', month: 'long', year: 'numeric'});
  const methodLabel =
    input.refundMethod === 'mpesa'
      ? 'M-Pesa'
      : input.refundMethod === 'bank'
        ? 'Bank transfer'
        : input.refundMethod === 'cash'
          ? 'Cash'
          : null;

  const deductionRows: [string, string][] = input.deductions.map((d) => {
    const catLabel = DEDUCTION_CATEGORY_LABELS[d.category as DeductionCategory] || 'Deduction';
    return [`Less: ${catLabel} — ${d.description}`, `- ${fmtKes(d.amount)}`];
  });

  const refundStatusLabel =
    input.summary.refundDue <= 0
      ? input.summary.tenantOwes > 0
        ? `Balance owed by tenant: ${fmtKes(input.summary.tenantOwes)}`
        : 'Fully settled (no balance remaining)'
      : input.refundStatus === 'refunded'
        ? `Refunded${methodLabel ? ` via ${methodLabel}` : ''}${input.refundReference ? ` (Ref: ${input.refundReference})` : ''}`
        : 'Pending refund disbursement';

  const attachment = buildOfficialReceiptAttachment({
    receiptNumber: statementNumber,
    title: `Move-Out & Security Deposit Settlement — ${input.propertyTitle}`,
    recipientName: input.tenantName,
    recipientEmail: input.tenantEmail,
    accountType: 'Tenant',
    amountFormatted: input.summary.refundDue > 0 ? fmtKes(input.summary.refundDue) : fmtKes(0),
    paidAt: settledAt,
    rows: [
      ['Property / unit', input.propertyTitle],
      ...(input.propertyLocation ? [['Location', input.propertyLocation] as [string, string]] : []),
      ['Tenant', input.tenantName],
      ['Landlord', input.landlord.displayName || input.landlord.email],
      ['Move-out date', dateStr],
      ['Security deposit held', fmtKes(input.summary.depositHeld)],
      ...deductionRows,
      ['Total deductions', fmtKes(input.summary.totalDeductions)],
      ['Net deposit refund due', fmtKes(input.summary.refundDue)],
      ...(input.summary.tenantOwes > 0 ? [['Balance owed by tenant', fmtKes(input.summary.tenantOwes)] as [string, string]] : []),
      ['Settlement status', refundStatusLabel],
      ...(input.moveOutNotes ? [['Inspection notes', input.moveOutNotes] as [string, string]] : []),
    ],
    footer: 'Official move-out inspection & security deposit settlement statement issued via MyBoma.',
  });

  const headline =
    input.summary.refundDue > 0
      ? input.refundStatus === 'refunded'
        ? `Deposit refund of ${fmtKes(input.summary.refundDue)} sent`
        : `Deposit refund of ${fmtKes(input.summary.refundDue)} scheduled`
      : input.summary.tenantOwes > 0
        ? `Move-out settlement: ${fmtKes(input.summary.tenantOwes)} balance due`
        : 'Move-out & deposit settlement complete';

  const details: [string, string][] = [
    ['Statement number', statementNumber],
    ['Property', input.propertyTitle],
    ['Security deposit held', fmtKes(input.summary.depositHeld)],
    ['Total deductions', fmtKes(input.summary.totalDeductions)],
    ['Net refund to tenant', fmtKes(input.summary.refundDue)],
    ...(input.summary.tenantOwes > 0 ? [['Balance owed by tenant', fmtKes(input.summary.tenantOwes)] as [string, string]] : []),
    ['Status', refundStatusLabel],
  ];

  const tasks: Promise<unknown>[] = [
    insertNotification({
      recipientEmail: input.tenantEmail.toLowerCase(),
      platformId: input.platformId ?? null,
      type: 'receipt',
      title: 'Move-out deposit statement',
      message: `${headline} for ${input.propertyTitle}. Held ${fmtKes(input.summary.depositHeld)}, deductions ${fmtKes(input.summary.totalDeductions)}, net refund ${fmtKes(input.summary.refundDue)}.`,
      propertyId: input.propertyId,
      read: false,
      url: buildAccountPortalUrl(input.tenantEmail, {tab: 'dashboard'}),
    }),
    sendEmail({
      to: input.tenantEmail,
      subject: `Move-out & deposit settlement (${statementNumber}) — ${input.propertyTitle}`,
      attachments: [attachment],
      template: {
        preheader: `${headline}. Official printable settlement statement attached.`,
        heading: 'Move-out & deposit settlement',
        paragraphs: [
          `Your tenancy at ${input.propertyTitle} has ended and your security deposit calculation is complete. Your printable itemized settlement statement (${statementNumber}) is attached.`,
        ],
        callout: {
          label: input.summary.tenantOwes > 0 ? 'Balance owed after deposit' : 'Net security deposit refund',
          value: input.summary.tenantOwes > 0 ? fmtKes(input.summary.tenantOwes) : fmtKes(input.summary.refundDue),
          sublabel: `${statementNumber} · ${refundStatusLabel}`,
        },
        details,
        button: {label: 'Open your MyBoma account', url: buildAccountPortalUrl(input.tenantEmail, {tab: 'dashboard'})},
        footerNote: 'Sent because your lease move-out settlement was finalized on MyBoma.',
      },
    }),
    sendEmail({
      to: input.landlord.email,
      subject: `Move-out statement (${statementNumber}): ${input.tenantName} — ${input.propertyTitle}`,
      attachments: [attachment],
      template: {
        preheader: `${input.tenantName} moved out of ${input.propertyTitle}. Settlement statement attached.`,
        heading: 'Tenant move-out settlement recorded',
        paragraphs: [
          `${input.tenantName} has been moved out of ${input.propertyTitle} and the unit is now vacant. A copy of the itemized security deposit settlement (${statementNumber}) is attached for your records.`,
        ],
        callout: {
          label: 'Net deposit refund',
          value: fmtKes(input.summary.refundDue),
          sublabel: `${statementNumber} · ${refundStatusLabel}`,
        },
        details,
        button: {label: 'Open Tenants & Leases', url: buildAccountPortalUrl(input.landlord.email, {tab: 'tenants'})},
        footerNote: 'Sent because you finalized a move-out settlement on MyBoma.',
      },
    }),
  ];

  await Promise.allSettled(tasks);
};

/**
 * Emails official confirmation when a previously pending move-out security deposit refund is disbursed.
 */
export const notifyDepositRefundCompleted = async (input: {
  leaseId: string;
  propertyId: string;
  propertyTitle: string;
  platformId?: string | null;
  tenantEmail: string;
  tenantName: string;
  landlord: {uid: string; email: string; displayName?: string | null};
  refundAmount: number;
  refundMethod: 'mpesa' | 'bank' | 'cash';
  refundReference?: string | null;
}) => {
  const receiptNumber = `MB-REF-${input.leaseId.replace(/[^A-Za-z0-9]/g, '').slice(0, 8).toUpperCase()}`;
  const paidAt = new Date();
  const dateStr = paidAt.toLocaleDateString('en-KE', {day: 'numeric', month: 'long', year: 'numeric'});
  const methodLabel = input.refundMethod === 'mpesa' ? 'M-Pesa' : input.refundMethod === 'bank' ? 'Bank transfer' : 'Cash';
  const formatted = fmtKes(input.refundAmount);

  const attachment = buildOfficialReceiptAttachment({
    receiptNumber,
    title: `Security Deposit Refund Receipt — ${input.propertyTitle}`,
    recipientName: input.tenantName,
    recipientEmail: input.tenantEmail,
    accountType: 'Tenant',
    amountFormatted: formatted,
    paidAt,
    rows: [
      ['Property / unit', input.propertyTitle],
      ['Tenant', input.tenantName],
      ['Landlord', input.landlord.displayName || input.landlord.email],
      ['Refund date', dateStr],
      ['Refund method', methodLabel],
      ...(input.refundReference ? [['Reference', input.refundReference] as [string, string]] : []),
      ['Amount refunded', formatted],
    ],
    footer: 'Official security deposit refund confirmation issued via MyBoma.',
  });

  await Promise.allSettled([
    insertNotification({
      recipientEmail: input.tenantEmail.toLowerCase(),
      platformId: input.platformId ?? null,
      type: 'receipt',
      title: 'Security deposit refunded',
      message: `Your security deposit refund of ${formatted} for ${input.propertyTitle} was sent via ${methodLabel}${input.refundReference ? ` (${input.refundReference})` : ''}.`,
      propertyId: input.propertyId,
      read: false,
      url: buildAccountPortalUrl(input.tenantEmail, {tab: 'dashboard'}),
    }),
    sendEmail({
      to: input.tenantEmail,
      subject: `Deposit refund receipt (${receiptNumber}): ${formatted} — ${input.propertyTitle}`,
      attachments: [attachment],
      template: {
        preheader: `${formatted} refunded via ${methodLabel}. Official receipt attached.`,
        heading: 'Security deposit refunded',
        paragraphs: [
          `Your security deposit refund for ${input.propertyTitle} has been marked as sent via ${methodLabel}. Your official printable receipt (${receiptNumber}) is attached.`,
        ],
        callout: {label: 'Deposit refunded', value: formatted, sublabel: `${receiptNumber} · ${methodLabel}`},
        details: [
          ['Receipt number', receiptNumber],
          ['Property', input.propertyTitle],
          ['Method', methodLabel],
          ...(input.refundReference ? [['Reference', input.refundReference] as [string, string]] : []),
          ['Date', dateStr],
        ],
        button: {label: 'Open your MyBoma account', url: buildAccountPortalUrl(input.tenantEmail, {tab: 'dashboard'})},
        footerNote: 'Sent because your security deposit refund was recorded on MyBoma.',
      },
    }),
  ]);
};
