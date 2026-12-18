import {
  BILLING_PERIODS,
  SUBSCRIPTION_TIERS,
  getExtraUnitsAmount,
  getSubscriptionAmount,
  isFreePlan,
  parseExtraUnitsPurchase,
  parsePlanPurchaseExtraUnits,
  parseSubscriptionPlan,
  type BillingPeriod,
  type BuiltInSubscriptionTier,
  type DynamicSubscriptionPlan,
} from '../../shared/landlordSubscription.ts';
import type {EmailContent} from './services/email.ts';
import type {TrialReminderMilestone} from '../../shared/freeTrial.ts';

export type SubscriptionReminderMilestone = '7_days' | '2_days' | 'due_today' | 'expired';

/** Pure milestone selector for automated daily renewal reminders. */
export const classifySubscriptionReminderMilestone = (daysLeft: number): SubscriptionReminderMilestone | null => {
  if (daysLeft === 7) return '7_days';
  if (daysLeft === 2) return '2_days';
  if (daysLeft === 0) return 'due_today';
  if (daysLeft === -1 || daysLeft === -3 || daysLeft === -7) return 'expired';
  return null;
};

/** Classifies whether a paying subscriber is a Property Manager (Pro Plus / agency) or Landlord. */
export const subscriberAccountType = (user: {
  role?: string | null;
  isAdmin?: boolean | null;
  isSuperAdmin?: boolean | null;
  subscriptionPlan?: string | null;
}): 'property_manager' | 'landlord' => {
  const parsed = parseSubscriptionPlan(user.subscriptionPlan ?? null);
  if (parsed?.tier === 'proplus' || (user.role === 'admin' && !user.isSuperAdmin)) {
    return 'property_manager';
  }
  return 'landlord';
};

export const formatSubscriptionPlanLabel = (
  planKey?: string | null,
  plans?: DynamicSubscriptionPlan[],
): string => {
  if (!planKey) return 'No plan';
  const extraUnitsPurchase = parseExtraUnitsPurchase(planKey);
  if (extraUnitsPurchase !== null) return `${extraUnitsPurchase} extra ${extraUnitsPurchase === 1 ? 'unit' : 'units'}`;
  if (isFreePlan(planKey)) return 'Free';
  const parsed = parseSubscriptionPlan(planKey);
  if (!parsed) return planKey;
  const extra = parsePlanPurchaseExtraUnits(planKey);
  const extraLabel = extra > 0 ? ` + ${extra} extra ${extra === 1 ? 'unit' : 'units'}` : '';
  const customLabel = plans?.find((p) => p.id === parsed.tier)?.label;
  const tierLabel = customLabel || SUBSCRIPTION_TIERS[parsed.tier as BuiltInSubscriptionTier]?.label || parsed.tier;
  const billingLabel = BILLING_PERIODS.find((b) => b.id === (parsed.billing as BillingPeriod))?.label ?? parsed.billing;
  return `${tierLabel} (${billingLabel})${extraLabel}`;
};

export const buildSubscriptionReminderContent = (input: {
  displayName: string;
  accountType: 'property_manager' | 'landlord';
  planKey: string;
  expiryDate: Date;
  daysLeft: number;
  portalUrl?: string;
  /** Extra units bought on top of the plan; renewal bills them too. */
  extraUnits?: number | null;
}): {title: string; subject: string; message: string; template: EmailContent} => {
  const parsed = parseSubscriptionPlan(input.planKey);
  const extraUnits = Math.max(0, Number(input.extraUnits) || 0);
  const label = `${formatSubscriptionPlanLabel(input.planKey)}${
    extraUnits > 0 ? ` + ${extraUnits} extra ${extraUnits === 1 ? 'unit' : 'units'}` : ''
  }`;
  const builtIn = parsed ? SUBSCRIPTION_TIERS[parsed.tier as BuiltInSubscriptionTier] : undefined;
  const extraAmount =
    parsed && builtIn
      ? getExtraUnitsAmount(
          {monthlyPriceKes: builtIn.monthlyBaseKes, maxListings: builtIn.features.maxListings},
          parsed.billing,
          extraUnits,
        )
      : 0;
  const renewalAmount = parsed ? getSubscriptionAmount(parsed.tier, parsed.billing) + extraAmount : null;
  const formattedAmount = renewalAmount ? `KSh ${renewalAmount.toLocaleString('en-KE')}` : null;
  const expiryStr = input.expiryDate.toLocaleDateString('en-KE', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Africa/Nairobi',
  });
  const roleTitle = input.accountType === 'property_manager' ? 'Property Manager' : 'Landlord';

  let title: string;
  let paragraph: string;
  if (input.daysLeft < 0) {
    title = 'MyBoma subscription expired';
    paragraph = `Your ${label} (${roleTitle}) plan expired on ${expiryStr}. Renew your subscription on MyBoma to restore full access to your units, tenants, and automated reminders.`;
  } else if (input.daysLeft === 0) {
    title = 'MyBoma subscription expires today';
    paragraph = `Your ${label} (${roleTitle}) plan expires today (${expiryStr}). Renew now so your portfolio tools and rent tracking stay uninterrupted.`;
  } else if (input.daysLeft === 1) {
    title = 'MyBoma subscription expires tomorrow';
    paragraph = `Friendly reminder: your ${label} (${roleTitle}) plan expires tomorrow (${expiryStr}). Renew before then to avoid any interruption.`;
  } else {
    title = `MyBoma subscription due in ${input.daysLeft} days`;
    paragraph = `Friendly reminder: your ${label} (${roleTitle}) plan is due for renewal in ${input.daysLeft} days (${expiryStr}). Plans are prepaid and never auto-charge.`;
  }

  const details: Array<[string, string]> = [
    ['Account', `${input.displayName} (${roleTitle})`],
    ['Plan', label],
    ...(formattedAmount ? [['Renewal amount', formattedAmount] as [string, string]] : []),
    [input.daysLeft < 0 ? 'Expired on' : 'Expires on', expiryStr],
  ];

  return {
    title,
    subject: `${title}: ${label}`,
    message: formattedAmount ? `${paragraph} Renewal amount: ${formattedAmount}.` : paragraph,
    template: {
      preheader: `${label} ${input.daysLeft < 0 ? 'expired' : 'expires'} ${expiryStr}.`,
      heading: title,
      paragraphs: [paragraph],
      details,
      button: {label: 'Renew subscription', url: input.portalUrl || 'https://app.myboma.org'},
      footerNote: 'Sent because you have a MyBoma landlord or property manager subscription.',
    },
  };
};

/**
 * Emails and in-app alerts for a super-admin free trial: a week's notice, the day before the
 * account pauses, and the day it pauses. Titles differ from the renewal reminders so the daily
 * job's once-a-day de-duplication (by title) keeps them apart.
 */
export const buildTrialReminderContent = (input: {
  displayName: string;
  accountType: 'property_manager' | 'landlord';
  planKey: string;
  trialEndsAt: Date;
  milestone: TrialReminderMilestone;
  portalUrl?: string;
}): {title: string; subject: string; message: string; template: EmailContent} => {
  const label = formatSubscriptionPlanLabel(input.planKey);
  const roleTitle = input.accountType === 'property_manager' ? 'Property Manager' : 'Landlord';
  // The trial ends at midnight starting its end date, so the last free day is the day before.
  const endStr = input.trialEndsAt.toLocaleDateString('en-KE', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Africa/Nairobi',
  });
  const keep = 'Your units, tenants, invoices and history are kept safe; nothing is deleted.';

  let title: string;
  let paragraphs: string[];
  if (input.milestone === 'ended') {
    title = 'Your MyBoma free trial has ended';
    paragraphs = [
      `Your free trial of ${label} ended today, so your ${roleTitle.toLowerCase()} account is paused until you choose a plan.`,
      `Upgrade now to pick up right where you left off. ${keep}`,
    ];
  } else if (input.milestone === 'tomorrow') {
    title = 'Your MyBoma free trial ends tomorrow';
    paragraphs = [
      `Your free trial of ${label} ends tomorrow, ${endStr}. From then your account is paused until you choose a plan.`,
      `Upgrade today to keep rent tracking, reminders and your tenants' access running without a break. ${keep}`,
    ];
  } else {
    title = 'Your MyBoma free trial ends in 7 days';
    paragraphs = [
      `Your free trial of ${label} ends on ${endStr}. After that your account is paused until you choose a plan.`,
      `Upgrade any time before then and nothing changes for you or your tenants. ${keep}`,
    ];
  }

  return {
    title,
    subject: title,
    message: paragraphs.join(' '),
    template: {
      preheader: input.milestone === 'ended' ? 'Choose a plan to continue.' : `Free trial ends ${endStr}.`,
      heading: title,
      paragraphs,
      details: [
        ['Account', `${input.displayName} (${roleTitle})`],
        ['Trial plan', label],
        [input.milestone === 'ended' ? 'Ended on' : 'Ends on', endStr],
      ],
      button: {label: 'Choose a plan', url: input.portalUrl || 'https://app.myboma.org'},
      footerNote: 'Sent because your MyBoma account is on a free trial.',
    },
  };
};
