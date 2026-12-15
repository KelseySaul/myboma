import {randomUUID} from 'crypto';
import {and, eq, gte, inArray, isNotNull, ne, sql} from 'drizzle-orm';
import type {Response} from 'express';
import {z} from 'zod';
import {db, schema} from '../db/client.ts';
import {isSuperAdminEmail, SUPER_ADMIN_EMAILS} from '../config/superAdmin.ts';
import {billingToday, daysUntilDueDate} from '../../shared/rentInvoices.ts';
import {appBaseUrl, buildAccountPortalUrl} from './http/config.ts';
import {buildOfficialReceiptAttachment, type SendEmailInput} from './services/email.ts';
import type {AuthenticatedRequest} from './types.ts';
import {
  BILLING_PERIODS,
  PLAN_SLUG_RE,
  SUBSCRIPTION_TIERS,
  buildSubscriptionReceiptText,
  encodeSubscriptionPlan,
  getBillingMonths,
  getSubscriptionAmount,
  isFreePlan,
  parseExtraUnitsPurchase,
  parsePlanPurchaseExtraUnits,
  parseSubscriptionPlan,
  planGrantsAgency,
  FREE_PLAN,
  type BillingPeriod,
  type BuiltInSubscriptionTier,
  type RentPayoutMethod,
  type SubscriptionTier,
} from '../../shared/landlordSubscription.ts';
import {getSubscriptionPlanById} from './services/subscriptionPlans.ts';
import {classifyTrialReminderMilestone} from '../../shared/freeTrial.ts';
import {
  buildSubscriptionReminderContent,
  buildTrialReminderContent,
  classifySubscriptionReminderMilestone,
  formatSubscriptionPlanLabel,
  subscriberAccountType,
  type SubscriptionReminderMilestone,
} from './subscriptionReminderPolicy.ts';

export {
  buildSubscriptionReminderContent,
  classifySubscriptionReminderMilestone,
  formatSubscriptionPlanLabel,
  subscriberAccountType,
  type SubscriptionReminderMilestone,
};

import {
  extraUnitsCheckoutSchema,
  landlordFreePlanSchema,
  landlordSubscriptionCheckoutSchema,
  type RentPayoutInput,
} from './landlordSubscriptionSchemas.ts';

export {extraUnitsCheckoutSchema, landlordFreePlanSchema, landlordSubscriptionCheckoutSchema};

const buildReceiptNumber = () => {
  const stamp = Date.now().toString(36).toUpperCase();
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `MB-SUB-${stamp}-${rand}`;
};

const planLabel = (tier: SubscriptionTier, billing: BillingPeriod, customLabel?: string | null) => {
  const tierLabel = customLabel || SUBSCRIPTION_TIERS[tier as BuiltInSubscriptionTier]?.label || tier;
  const billingLabel = BILLING_PERIODS.find((b) => b.id === billing)?.label ?? billing;
  return `${tierLabel} (${billingLabel})`;
};

export type SubscriptionActivationDeps = {
  sendEmail: (input: SendEmailInput) => Promise<void>;
  insertNotification: (payload: Record<string, unknown>) => Promise<void>;
};

export const activateLandlordSubscription = async (
  deps: SubscriptionActivationDeps,
  input: {
    subscriptionPaymentId: string;
    landlordId: string;
    landlordEmail: string;
    landlordName: string;
    tier: SubscriptionTier;
    billing: BillingPeriod;
    amount: number;
    paymentChannel: string;
    paymentReference: string;
    /** Extra units this payment covers; replaces the account's extra units for the new period. */
    extraUnits?: number;
  },
) => {
  const current = await db.query.users.findFirst({
    where: eq(schema.users.uid, input.landlordId),
    columns: {role: true, isAdmin: true, isSuperAdmin: true, subscriptionStatus: true, subscriptionExpiresAt: true},
  });
  // Early renewals extend from the current expiry instead of discarding the paid remainder.
  const now = new Date();
  const currentExpiry = current?.subscriptionExpiresAt ? new Date(current.subscriptionExpiresAt) : null;
  const periodStart =
    current?.subscriptionStatus === 'active' && currentExpiry && currentExpiry > now ? currentExpiry : now;
  const periodEnd = new Date(periodStart);
  periodEnd.setMonth(periodEnd.getMonth() + getBillingMonths(input.billing));

  const receiptNumber = buildReceiptNumber();
  const dbPlan = await getSubscriptionPlanById(input.tier);
  const extraUnits = Math.max(0, input.extraUnits ?? 0);
  const label = `${planLabel(input.tier, input.billing, dbPlan?.label)}${
    extraUnits > 0 ? ` + ${extraUnits} extra ${extraUnits === 1 ? 'unit' : 'units'}` : ''
  }`;
  const landlordReceipt = buildSubscriptionReceiptText({
    receiptNumber,
    landlordName: input.landlordName,
    landlordEmail: input.landlordEmail,
    planLabel: label,
    amount: input.amount,
    paymentChannel: input.paymentChannel,
    paymentReference: input.paymentReference,
    periodStart: periodStart.toISOString(),
    periodEnd: periodEnd.toISOString(),
    audience: 'landlord',
  });

  const adminReceipt = buildSubscriptionReceiptText({
    receiptNumber,
    landlordName: input.landlordName,
    landlordEmail: input.landlordEmail,
    planLabel: label,
    amount: input.amount,
    paymentChannel: input.paymentChannel,
    paymentReference: input.paymentReference,
    periodStart: periodStart.toISOString(),
    periodEnd: periodEnd.toISOString(),
    audience: 'admin',
  });

  const existing = await db.query.landlordSubscriptionPayments.findFirst({
    where: eq(schema.landlordSubscriptionPayments.id, input.subscriptionPaymentId),
    columns: {id: true, status: true},
  });

  if (!existing) throw new Error('Subscription payment record not found');
  if (existing.status === 'confirmed') return {alreadyActive: true, receiptNumber, receiptText: landlordReceipt};

  // Claim the payment and grant the plan atomically: concurrent callback + IPN deliveries
  // activate exactly once, and a failure can't leave a confirmed payment without a plan.
  const activated = await db.transaction(async (tx) => {
    // Conditional update so concurrent callback + IPN deliveries activate exactly once.
    const claimed = await tx
      .update(schema.landlordSubscriptionPayments)
      .set({
        status: 'confirmed',
        receiptNumber,
        receiptText: landlordReceipt,
        paymentReference: input.paymentReference,
        periodStart,
        periodEnd,
      })
      .where(
        and(
          eq(schema.landlordSubscriptionPayments.id, input.subscriptionPaymentId),
          ne(schema.landlordSubscriptionPayments.status, 'confirmed'),
        ),
      )
      .returning({id: schema.landlordSubscriptionPayments.id});

    if (claimed.length === 0) return false;

    // Only the Agency tier (Pro Plus, or a custom plan with agencyAccess) grants
    // the scoped agency-admin role (`role: 'admin'`, never `isAdmin`). Platform admins keep their role.
    const isPlatformAdmin = Boolean(current?.isAdmin || current?.isSuperAdmin);
    const grantsAgency = planGrantsAgency(dbPlan, input.tier);
    const nextRole = isPlatformAdmin ? (current?.role ?? 'admin') : grantsAgency ? 'admin' : 'landlord';

    await tx
      .update(schema.users)
      .set({
        role: nextRole,
        subscriptionPlan: encodeSubscriptionPlan(input.tier, input.billing),
        subscriptionStatus: 'active',
        subscriptionExpiresAt: periodEnd,
        // A paid plan ends any free trial.
        trialEndsAt: null,
        // Plans without a unit limit have nothing to add units to.
        extraUnits: dbPlan && dbPlan.maxListings === null ? 0 : extraUnits,
      })
      .where(eq(schema.users.uid, input.landlordId));

    // Sync the subscription to managed landlords only (never overwrite caretaker rows — P2 #10)
    await tx
      .update(schema.users)
      .set({
        subscriptionStatus: 'active',
        subscriptionExpiresAt: periodEnd,
      })
      .where(and(eq(schema.users.managedByAdminId, input.landlordId), eq(schema.users.role, 'landlord')));
    return true;
  });
  if (!activated) return {alreadyActive: true, receiptNumber, receiptText: landlordReceipt};

  const summary = `${input.landlordName} subscribed to ${label} (${input.paymentReference}).`;
  await deps.insertNotification({
    recipientEmail: input.landlordEmail.toLowerCase(),
    type: 'receipt',
    title: 'Subscription receipt',
    message: `Your ${label} plan is active until ${periodEnd.toLocaleDateString('en-KE')}. Receipt ${receiptNumber}.`,
    read: false,
  });

  const formattedAmount = `KES ${Number(input.amount).toLocaleString('en-KE')}`;
  const expiresFormatted = periodEnd.toLocaleDateString('en-KE', {day: 'numeric', month: 'long', year: 'numeric'});
  const periodStartFormatted = periodStart.toLocaleDateString('en-KE', {day: 'numeric', month: 'long', year: 'numeric'});
  const grantsAgency = planGrantsAgency(dbPlan, input.tier);
  const subscriberRoleLabel = grantsAgency ? 'Property Manager' : 'Landlord';

  const officialReceiptAttachment = buildOfficialReceiptAttachment({
    receiptNumber,
    title: `${label} Subscription`,
    recipientName: input.landlordName,
    recipientEmail: input.landlordEmail,
    accountType: subscriberRoleLabel,
    amountFormatted: formattedAmount,
    paidAt: now,
    rows: [
      ['Plan', label],
      ['Account type', subscriberRoleLabel],
      ['Payment method', input.paymentChannel],
      ['Transaction reference', input.paymentReference],
      ['Billing period', `${periodStartFormatted} – ${expiresFormatted}`],
      ['Amount paid', formattedAmount],
    ],
    footer: 'Prepaid subscription receipt. No automatic charges will occur when this period ends.',
  });

  // Always send the official client/property manager receipt with printable attachment.
  await deps.sendEmail({
    to: input.landlordEmail,
    subject: `MY-BOMA CLOUD payment receipt: ${receiptNumber}`,
    text: landlordReceipt,
    attachments: [officialReceiptAttachment],
    template: {
      preheader: `Payment confirmed (${formattedAmount}). Receipt ${receiptNumber} attached.`,
      heading: 'Official subscription receipt',
      paragraphs: [
        `Thank you, ${input.landlordName}. Your ${label} (${subscriberRoleLabel}) plan is now active until ${expiresFormatted}.`,
        'Your official printable receipt is attached to this email and saved under Settings → Payment receipts.',
      ],
      callout: {label: 'Amount paid', value: formattedAmount, sublabel: `Receipt ${receiptNumber} · Status: PAID`},
      details: [
        ['Receipt number', receiptNumber],
        ['Billed to', `${input.landlordName} (${input.landlordEmail})`],
        ['Account type', subscriberRoleLabel],
        ['Plan', label],
        ['Payment method', input.paymentChannel],
        ['Reference', input.paymentReference],
        ['Billing period', `${periodStartFormatted} to ${expiresFormatted}`],
      ],
      button: {
        label: 'Open your MyBoma account',
        url: buildAccountPortalUrl(input.landlordEmail, {tab: 'settings'}),
      },
      footerNote: 'Sent because you paid for a MyBoma subscription.',
    },
  });

  for (const adminEmail of SUPER_ADMIN_EMAILS) {
    if (adminEmail.toLowerCase() === input.landlordEmail.toLowerCase()) continue;
    await deps.insertNotification({
      recipientEmail: adminEmail,
      type: 'receipt',
      title: 'New subscription payment',
      message: summary,
      read: false,
    });
    await deps.sendEmail({
      to: adminEmail,
      subject: `Subscription revenue: ${receiptNumber} (${formattedAmount})`,
      text: adminReceipt,
      attachments: [officialReceiptAttachment],
      template: {
        preheader: `${input.landlordName} paid ${formattedAmount} for ${label}.`,
        heading: `New ${subscriberRoleLabel.toLowerCase()} subscription`,
        paragraphs: [`${input.landlordName} (${input.landlordEmail}) paid ${formattedAmount} for ${label}.`],
        details: [
          ['Receipt', receiptNumber],
          ['Subscriber', input.landlordName],
          ['Email', input.landlordEmail],
          ['Account type', subscriberRoleLabel],
          ['Plan', label],
          ['Amount', formattedAmount],
          ['Method', input.paymentChannel],
          ['Reference', input.paymentReference],
          ['Active until', expiresFormatted],
        ],
        button: {
          label: 'Open Revenue & accounts',
          url: buildAccountPortalUrl(adminEmail, {tab: 'revenue'}),
        },
        footerNote: 'Sent to MyBoma administrators.',
      },
    });
  }

  return {
    alreadyActive: false,
    receiptNumber,
    receiptText: landlordReceipt,
    subscriptionExpiresAt: periodEnd.toISOString(),
  };
};

export const saveLandlordPayoutProfile = async (landlordId: string, body: RentPayoutInput) => {
  // When an existing landlord or property manager upgrades/renews from inside Settings,
  // NEVER overwrite or wipe their saved payout, M-Pesa, bank, or profile details.
  if (body.preserveExistingDetails || !body.rentPayoutMethod) {
    await db
      .update(schema.users)
      .set({
        subscriptionStatus: sql`CASE WHEN ${schema.users.subscriptionStatus} = 'active' THEN 'active'::subscription_status ELSE 'pending'::subscription_status END`,
      })
      .where(eq(schema.users.uid, landlordId));
    return;
  }

  await db
    .update(schema.users)
    // Never touches `role` or an already-active subscription: entitlements are granted
    // only by activateLandlordSubscription once the payment is confirmed.
    .set({
      // A renewal or upgrade must not knock a currently active landlord out while they pay.
      subscriptionStatus: sql`CASE WHEN ${schema.users.subscriptionStatus} = 'active' THEN 'active'::subscription_status ELSE 'pending'::subscription_status END`,
      rentPayoutMethod: body.rentPayoutMethod,
      cashPayoutNotes: body.cashPayoutNotes?.trim() || null,
      mpesaSettlementPhone:
        body.rentPayoutMethod === 'mpesa' ? (body.mpesaSettlementPhone?.trim() ?? null) : null,
      bankName: body.rentPayoutMethod === 'bank' ? (body.bankName?.trim() ?? null) : null,
      bankAccountNumber: body.rentPayoutMethod === 'bank' ? (body.bankAccountNumber?.trim() ?? null) : null,
      bankAccountName: body.rentPayoutMethod === 'bank' ? (body.bankAccountName?.trim() ?? null) : null,
    })
    .where(eq(schema.users.uid, landlordId));
};

/**
 * Puts a landlord on the free plan (1 house unit, no buildings, no expiry) without a payment.
 * Only ever grants 'free': a landlord with an active paid plan keeps it untouched, so this
 * can never be used to downgrade or to obtain a paid tier. Platform admins keep their role.
 */
export const activateFreeLandlordPlan = async (landlordId: string, payout: RentPayoutInput) => {
  const current = await db.query.users.findFirst({
    where: eq(schema.users.uid, landlordId),
    columns: {role: true, isAdmin: true, isSuperAdmin: true, subscriptionPlan: true, subscriptionStatus: true, subscriptionExpiresAt: true},
  });
  if (!current) throw new Error('Landlord profile not found');

  const hasActivePaidPlan =
    current.subscriptionStatus === 'active' &&
    current.subscriptionPlan !== FREE_PLAN &&
    (!current.subscriptionExpiresAt || new Date(current.subscriptionExpiresAt).getTime() > Date.now());
  if (hasActivePaidPlan) return {activated: false as const, reason: 'paid_plan_active' as const};

  // Tenant accounts belong to a landlord's lease; switching them to 'landlord' would strand
  // their tenancy. They need a separate account to list property.
  const isPlatformAdminAccount = Boolean(current.isAdmin || current.isSuperAdmin);
  if (current.role === 'tenant' && !isPlatformAdminAccount) {
    return {activated: false as const, reason: 'tenant_account' as const};
  }

  const isPlatformAdmin = Boolean(current.isAdmin || current.isSuperAdmin);
  await db
    .update(schema.users)
    .set({
      role: isPlatformAdmin ? current.role : 'landlord',
      subscriptionPlan: FREE_PLAN,
      subscriptionStatus: 'active',
      subscriptionExpiresAt: null,
      trialEndsAt: null,
      rentPayoutMethod: payout.rentPayoutMethod,
      cashPayoutNotes: payout.cashPayoutNotes?.trim() || null,
      mpesaSettlementPhone: payout.rentPayoutMethod === 'mpesa' ? (payout.mpesaSettlementPhone?.trim() ?? null) : null,
      bankName: payout.rentPayoutMethod === 'bank' ? (payout.bankName?.trim() ?? null) : null,
      bankAccountNumber: payout.rentPayoutMethod === 'bank' ? (payout.bankAccountNumber?.trim() ?? null) : null,
      bankAccountName: payout.rentPayoutMethod === 'bank' ? (payout.bankAccountName?.trim() ?? null) : null,
    })
    .where(eq(schema.users.uid, landlordId));
  return {activated: true as const};
};

export const createPendingSubscriptionPayment = async (input: {
  landlordId: string;
  /** Payment key: encodePlanPurchase(...) for a plan, encodeExtraUnitsPurchase(...) for units. */
  planKey: string;
  amount: number;
  paymentChannel: 'stripe' | 'mpesa' | 'pesapal' | 'paystack';
}) => {
  const planKey = input.planKey;
  const now = new Date();
  const [row] = await db
    .insert(schema.landlordSubscriptionPayments)
    .values({
      landlordId: input.landlordId,
      plan: planKey,
      amount: String(input.amount),
      paymentChannel: input.paymentChannel,
      paymentReference: 'pending',
      status: 'pending',
      receiptNumber: `PEND-${randomUUID().slice(0, 12).toUpperCase()}`,
      periodStart: now,
      periodEnd: now,
    })
    .returning({id: schema.landlordSubscriptionPayments.id, plan: schema.landlordSubscriptionPayments.plan, amount: schema.landlordSubscriptionPayments.amount});

  return {id: row.id, plan: row.plan, amount: Number(row.amount)};
};

/**
 * Confirms a mid-period extra-units purchase: adds the units to the account straight away.
 * The plan's expiry is unchanged; the next renewal bills the plan plus every extra unit.
 */
export const activateExtraUnitsPurchase = async (
  deps: SubscriptionActivationDeps,
  input: {
    subscriptionPaymentId: string;
    landlordId: string;
    landlordEmail: string;
    landlordName: string;
    units: number;
    amount: number;
    paymentChannel: string;
    paymentReference: string;
  },
) => {
  const receiptNumber = buildReceiptNumber();
  const now = new Date();
  const units = Math.max(1, Math.floor(input.units));
  const unitsLabel = `${units} extra ${units === 1 ? 'unit' : 'units'}`;

  const result = await db.transaction(async (tx) => {
    const [user] = await tx
      .select({extraUnits: schema.users.extraUnits, subscriptionExpiresAt: schema.users.subscriptionExpiresAt})
      .from(schema.users)
      .where(eq(schema.users.uid, input.landlordId))
      .for('update');
    if (!user) throw new Error('Landlord profile not found for extra units purchase');
    const periodEnd = user.subscriptionExpiresAt ? new Date(user.subscriptionExpiresAt) : now;
    const receiptText = buildSubscriptionReceiptText({
      receiptNumber,
      landlordName: input.landlordName,
      landlordEmail: input.landlordEmail,
      planLabel: unitsLabel,
      amount: input.amount,
      paymentChannel: input.paymentChannel,
      paymentReference: input.paymentReference,
      periodStart: now.toISOString(),
      periodEnd: periodEnd.toISOString(),
      audience: 'landlord',
    });
    // Conditional update so concurrent callback + IPN deliveries add the units exactly once.
    const claimed = await tx
      .update(schema.landlordSubscriptionPayments)
      .set({
        status: 'confirmed',
        receiptNumber,
        receiptText,
        paymentReference: input.paymentReference,
        periodStart: now,
        periodEnd,
      })
      .where(
        and(
          eq(schema.landlordSubscriptionPayments.id, input.subscriptionPaymentId),
          ne(schema.landlordSubscriptionPayments.status, 'confirmed'),
        ),
      )
      .returning({id: schema.landlordSubscriptionPayments.id});
    if (claimed.length === 0) return null;
    const totalExtra = user.extraUnits + units;
    await tx.update(schema.users).set({extraUnits: totalExtra}).where(eq(schema.users.uid, input.landlordId));
    return {periodEnd, receiptText, totalExtra};
  });
  if (!result) return {alreadyActive: true, receiptNumber};

  const formattedAmount = `KES ${Number(input.amount).toLocaleString('en-KE')}`;
  const untilFormatted = result.periodEnd.toLocaleDateString('en-KE', {day: 'numeric', month: 'long', year: 'numeric'});
  const totalLabel = `${result.totalExtra} extra ${result.totalExtra === 1 ? 'unit' : 'units'}`;
  await deps.insertNotification({
    recipientEmail: input.landlordEmail.toLowerCase(),
    type: 'receipt',
    title: 'Extra units added',
    message: `${unitsLabel} added to your plan (${totalLabel} in total). Receipt ${receiptNumber}.`,
    read: false,
  });
  await deps.sendEmail({
    to: input.landlordEmail,
    subject: `MY-BOMA CLOUD payment receipt: ${receiptNumber}`,
    text: result.receiptText,
    attachments: [
      buildOfficialReceiptAttachment({
        receiptNumber,
        title: `${unitsLabel} added to your plan`,
        recipientName: input.landlordName,
        recipientEmail: input.landlordEmail,
        accountType: 'Landlord',
        amountFormatted: formattedAmount,
        paidAt: now,
        rows: [
          ['Purchase', unitsLabel],
          ['Extra units on your plan', String(result.totalExtra)],
          ['Covers', `Today to ${untilFormatted} (rest of your current billing period)`],
          ['Payment method', input.paymentChannel],
          ['Transaction reference', input.paymentReference],
          ['Amount paid', formattedAmount],
        ],
        footer: 'From your next renewal, extra units are billed together with your plan for the cycle you choose.',
      }),
    ],
    template: {
      preheader: `${unitsLabel} added (${formattedAmount}). Receipt ${receiptNumber} attached.`,
      heading: 'Extra units added',
      paragraphs: [
        `Thank you, ${input.landlordName}. You now have ${totalLabel} on top of your plan.`,
        `This payment covers them until ${untilFormatted}. From your next renewal they are billed together with your plan.`,
      ],
      callout: {label: 'Amount paid', value: formattedAmount, sublabel: `Receipt ${receiptNumber} · Status: PAID`},
      button: {label: 'Open your MyBoma account', url: buildAccountPortalUrl(input.landlordEmail, {tab: 'settings'})},
      footerNote: 'Sent because you bought extra units on MyBoma.',
    },
  });
  for (const adminEmail of SUPER_ADMIN_EMAILS) {
    if (adminEmail.toLowerCase() === input.landlordEmail.toLowerCase()) continue;
    await deps.insertNotification({
      recipientEmail: adminEmail,
      type: 'receipt',
      title: 'Extra units purchased',
      message: `${input.landlordName} bought ${unitsLabel} for ${formattedAmount} (${input.paymentReference}).`,
      read: false,
    });
  }
  return {alreadyActive: false, receiptNumber, extraUnits: result.totalExtra};
};

/**
 * Activates whatever a confirmed subscription payment bought, from its stored payment key:
 * an extra-units purchase or a plan (with any extra units it covers). Used by every provider.
 */
export const activateSubscriptionPayment = async (
  deps: SubscriptionActivationDeps,
  input: {
    subscriptionPaymentId: string;
    planKey: string;
    landlordId: string;
    landlordEmail: string;
    landlordName: string;
    amount: number;
    paymentChannel: string;
    paymentReference: string;
  },
) => {
  const {planKey, ...rest} = input;
  const units = parseExtraUnitsPurchase(planKey);
  if (units !== null) return activateExtraUnitsPurchase(deps, {...rest, units});
  const parsed = parseSubscriptionPlan(planKey);
  if (!parsed) throw new Error(`Invalid subscription plan key: ${planKey}`);
  return activateLandlordSubscription(deps, {
    ...rest,
    tier: parsed.tier,
    billing: parsed.billing,
    extraUnits: parsePlanPurchaseExtraUnits(planKey),
  });
};

/**
 * Daily job: lapsed subscriptions become 'expired', and a lapsed Pro Plus agency loses the
 * plan-backed admin role. Platform admins (isAdmin/isSuperAdmin) are never demoted here.
 */
export const expireLapsedSubscriptions = async () => {
  const expired = await db
    .update(schema.users)
    .set({
      subscriptionStatus: 'expired',
      role: sql`CASE WHEN ${schema.users.role} = 'admin' AND NOT ${schema.users.isAdmin} AND NOT ${schema.users.isSuperAdmin} THEN 'landlord'::user_role ELSE ${schema.users.role} END`,
    })
    .where(and(eq(schema.users.subscriptionStatus, 'active'), sql`${schema.users.subscriptionExpiresAt} < now()`))
    .returning({uid: schema.users.uid});
  return expired.length;
};

/** Sends a single subscription renewal reminder (in-app + push + email) on demand. */
export const sendSubscriptionRenewalReminder = async (
  userId: string,
  deps: SubscriptionActivationDeps,
): Promise<{ok: true; email: string; title: string} | {ok: false; status: number; error: string}> => {
  const user = await db.query.users.findFirst({
    where: eq(schema.users.uid, userId),
    columns: {
      uid: true,
      email: true,
      displayName: true,
      role: true,
      isAdmin: true,
      isSuperAdmin: true,
      status: true,
      platformId: true,
      subscriptionPlan: true,
      subscriptionStatus: true,
      subscriptionExpiresAt: true,
      extraUnits: true,
    },
  });
  if (!user) return {ok: false, status: 404, error: 'Account not found.'};
  if (user.isSuperAdmin) return {ok: false, status: 400, error: 'Super admin accounts do not require subscription reminders.'};
  if (!user.subscriptionPlan || isFreePlan(user.subscriptionPlan)) {
    return {ok: false, status: 400, error: 'This account is on the free plan or has no paid plan yet.'};
  }
  if (!user.subscriptionExpiresAt) {
    return {ok: false, status: 400, error: 'This subscription does not have an expiry date set.'};
  }

  const todayIso = billingToday(new Date());
  const expiryDate = new Date(user.subscriptionExpiresAt);
  const expiryIso = billingToday(expiryDate);
  const daysLeft = daysUntilDueDate(expiryIso, todayIso);
  const content = buildSubscriptionReminderContent({
    displayName: user.displayName || user.email,
    accountType: subscriberAccountType(user),
    planKey: user.subscriptionPlan,
    expiryDate,
    daysLeft,
    portalUrl: buildAccountPortalUrl(user.email, {tab: 'settings'}),
    extraUnits: user.extraUnits,
  });

  await Promise.allSettled([
    deps.insertNotification({
      recipientEmail: user.email.toLowerCase(),
      platformId: user.platformId ?? null,
      type: 'subscription_reminder',
      title: content.title,
      message: content.message,
      read: false,
    }),
    deps.sendEmail({
      to: user.email,
      subject: content.subject,
      template: content.template,
    }),
  ]);

  return {ok: true, email: user.email, title: content.title};
};

/**
 * Daily job: notifies Landlords and Property Managers via email + in-app + push when their
 * prepaid subscription is due in 7 days, 2 days, today, or recently expired (1, 3, 7 days).
 */
export const processAutomatedSubscriptionReminders = async (deps: SubscriptionActivationDeps) => {
  const now = new Date();
  const todayIso = billingToday(now);
  const candidates = await db
    .select({
      uid: schema.users.uid,
      email: schema.users.email,
      displayName: schema.users.displayName,
      role: schema.users.role,
      isAdmin: schema.users.isAdmin,
      isSuperAdmin: schema.users.isSuperAdmin,
      status: schema.users.status,
      platformId: schema.users.platformId,
      subscriptionPlan: schema.users.subscriptionPlan,
      subscriptionStatus: schema.users.subscriptionStatus,
      subscriptionExpiresAt: schema.users.subscriptionExpiresAt,
      trialEndsAt: schema.users.trialEndsAt,
      extraUnits: schema.users.extraUnits,
    })
    .from(schema.users)
    .where(
      and(
        eq(schema.users.status, 'active'),
        eq(schema.users.isSuperAdmin, false),
        inArray(schema.users.subscriptionStatus, ['active', 'expired']),
        isNotNull(schema.users.subscriptionExpiresAt),
        isNotNull(schema.users.subscriptionPlan),
      ),
    );

  let sent = 0;
  const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);

  for (const user of candidates) {
    if (!user.subscriptionPlan || isFreePlan(user.subscriptionPlan) || !user.subscriptionExpiresAt) continue;
    const expiryDate = new Date(user.subscriptionExpiresAt);
    const expiryIso = billingToday(expiryDate);
    const daysLeft = daysUntilDueDate(expiryIso, todayIso);
    const portalUrl = buildAccountPortalUrl(user.email, {tab: 'settings'});

    // Free trials get their own notices (a week before, the day before the account pauses,
    // the day it pauses) instead of renewal reminders quoting a price they never paid.
    let content: ReturnType<typeof buildSubscriptionReminderContent>;
    if (user.trialEndsAt) {
      const trialMilestone = classifyTrialReminderMilestone(daysUntilDueDate(billingToday(new Date(user.trialEndsAt)), todayIso));
      if (!trialMilestone) continue;
      content = buildTrialReminderContent({
        displayName: user.displayName || user.email,
        accountType: subscriberAccountType(user),
        planKey: user.subscriptionPlan,
        trialEndsAt: new Date(user.trialEndsAt),
        milestone: trialMilestone,
        portalUrl,
      });
    } else {
      const milestone = classifySubscriptionReminderMilestone(daysLeft);
      if (!milestone) continue;
      content = buildSubscriptionReminderContent({
        displayName: user.displayName || user.email,
        accountType: subscriberAccountType(user),
        planKey: user.subscriptionPlan,
        expiryDate,
        daysLeft,
        portalUrl,
        extraUnits: user.extraUnits,
      });
    }

    const recent = await db
      .select({id: schema.notifications.id})
      .from(schema.notifications)
      .where(
        and(
          sql`lower(${schema.notifications.recipientEmail}) = ${user.email.toLowerCase()}`,
          eq(schema.notifications.title, content.title),
          gte(schema.notifications.createdAt, since),
        ),
      )
      .limit(1);
    if (recent.length > 0) continue;

    await Promise.allSettled([
      deps.insertNotification({
        recipientEmail: user.email.toLowerCase(),
        platformId: user.platformId ?? null,
        type: 'subscription_reminder',
        title: content.title,
        message: content.message,
        read: false,
      }),
      deps.sendEmail({
        to: user.email,
        subject: content.subject,
        template: content.template,
      }),
    ]);
    sent += 1;
  }

  return {checked: candidates.length, sent};
};

/** Re-sends the receipt email + in-app alert for a confirmed landlord/PM subscription payment. */
export const resendSubscriptionReceipt = async (
  paymentId: string,
  deps: SubscriptionActivationDeps,
): Promise<{ok: true; email: string; receiptNumber: string} | {ok: false; status: number; error: string}> => {
  const payment = await db.query.landlordSubscriptionPayments.findFirst({
    where: eq(schema.landlordSubscriptionPayments.id, paymentId),
  });
  if (!payment) return {ok: false, status: 404, error: 'Subscription payment not found.'};
  if (payment.status !== 'confirmed') {
    return {ok: false, status: 400, error: 'Receipts can only be sent for confirmed payments.'};
  }
  const user = await db.query.users.findFirst({
    where: eq(schema.users.uid, payment.landlordId),
    columns: {uid: true, email: true, displayName: true, platformId: true, role: true, isAdmin: true, isSuperAdmin: true},
  });
  if (!user) return {ok: false, status: 404, error: 'Subscriber account not found.'};

  const label = formatSubscriptionPlanLabel(payment.plan);
  const formattedAmount = `KES ${Number(payment.amount).toLocaleString('en-KE')}`;
  const periodStartFormatted = new Date(payment.periodStart).toLocaleDateString('en-KE', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  const expiresFormatted = new Date(payment.periodEnd).toLocaleDateString('en-KE', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  const subscriberRoleLabel =
    subscriberAccountType({...user, subscriptionPlan: payment.plan}) === 'property_manager'
      ? 'Property Manager'
      : 'Landlord';
  const receiptText =
    payment.receiptText ||
    buildSubscriptionReceiptText({
      receiptNumber: payment.receiptNumber,
      landlordName: user.displayName || user.email,
      landlordEmail: user.email,
      planLabel: label,
      amount: Number(payment.amount),
      paymentChannel: payment.paymentChannel,
      paymentReference: payment.paymentReference,
      periodStart: new Date(payment.periodStart).toISOString(),
      periodEnd: new Date(payment.periodEnd).toISOString(),
      audience: 'landlord',
    });

  const officialReceiptAttachment = buildOfficialReceiptAttachment({
    receiptNumber: payment.receiptNumber,
    title: `${label} Subscription`,
    recipientName: user.displayName || user.email,
    recipientEmail: user.email,
    accountType: subscriberRoleLabel,
    amountFormatted: formattedAmount,
    paidAt: new Date(payment.createdAt),
    rows: [
      ['Plan', label],
      ['Account type', subscriberRoleLabel],
      ['Payment method', payment.paymentChannel],
      ['Transaction reference', payment.paymentReference],
      ['Billing period', `${periodStartFormatted} – ${expiresFormatted}`],
      ['Amount paid', formattedAmount],
    ],
    footer: 'Prepaid subscription receipt. No automatic charges will occur when this period ends.',
  });

  await Promise.allSettled([
    deps.insertNotification({
      recipientEmail: user.email.toLowerCase(),
      platformId: user.platformId ?? null,
      type: 'receipt',
      title: `Subscription receipt (${payment.receiptNumber})`,
      message: `Receipt for ${label} (${formattedAmount}), active until ${expiresFormatted}.`,
      read: false,
    }),
    deps.sendEmail({
      to: user.email,
      subject: `MY-BOMA CLOUD payment receipt: ${payment.receiptNumber}`,
      text: receiptText,
      attachments: [officialReceiptAttachment],
      template: {
        preheader: `Receipt ${payment.receiptNumber} for ${label} (${formattedAmount}).`,
        heading: 'Official subscription receipt',
        paragraphs: [
          `Here is your official receipt for ${label} (${subscriberRoleLabel}), active until ${expiresFormatted}.`,
          'A printable copy is attached to this email and saved in your account under Settings.',
        ],
        callout: {label: 'Amount paid', value: formattedAmount, sublabel: `Receipt ${payment.receiptNumber} · Status: PAID`},
        details: [
          ['Receipt number', payment.receiptNumber],
          ['Billed to', `${user.displayName || user.email} (${user.email})`],
          ['Account type', subscriberRoleLabel],
          ['Plan', label],
          ['Method', payment.paymentChannel],
          ['Reference', payment.paymentReference],
          ['Billing period', `${periodStartFormatted} to ${expiresFormatted}`],
        ],
        button: {
          label: 'Open your MyBoma account',
          url: buildAccountPortalUrl(user.email, {tab: 'settings'}),
        },
        footerNote: 'Sent because you paid for a MyBoma subscription.',
      },
    }),
  ]);

  return {ok: true, email: user.email, receiptNumber: payment.receiptNumber};
};
