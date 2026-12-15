export type BuiltInSubscriptionTier = 'free' | 'basic' | 'starter' | 'pro' | 'proplus';
/** Built-in or Super-Admin-created custom plan slug (e.g. 'free', 'starter', 'estate-50'). */
export type SubscriptionTier = BuiltInSubscriptionTier | (string & {});
/** Tiers bought through checkout. 'free' is activated without payment and never expires. */
export type PaidSubscriptionTier = Exclude<BuiltInSubscriptionTier, 'free'> | (string & {});
export type BillingPeriod = 'monthly' | 'quarterly' | 'yearly';
export type SubscriptionPaymentMethod = 'stripe' | 'mpesa' | 'pesapal';
export type RentPayoutMethod = 'cash' | 'mpesa' | 'bank';
export type PlanAudienceType = 'landlord' | 'property_manager' | 'both';

export const PLAN_SLUG_RE = /^[a-z0-9][a-z0-9_-]{1,47}$/;

export interface DynamicSubscriptionPlan {
  id: string;
  label: string;
  badge?: string | null;
  audienceType: PlanAudienceType;
  description: string;
  monthlyPriceKes: number;
  quarterlyPriceKes: number | null;
  yearlyPriceKes: number | null;
  maxListings: number | null;
  maxBuildings: number | null;
  /** Monthly price of one extra unit on top of maxListings; null = derived from the plan price. */
  extraUnitPriceKes?: number | null;
  maintenanceHub: boolean;
  caretakerAccess: boolean;
  agencyAccess: boolean;
  highlights: string[];
  sortOrder: number;
  isActive: boolean;
  isSystem: boolean;
  subscriberCount?: number;
}

export const formatPlanLimitSummary = (maxListings: number | null, maxBuildings: number | null): string => {
  const unitsPart =
    maxListings === null ? 'Unlimited Units' : `Up to ${maxListings} ${maxListings === 1 ? 'Unit' : 'Units'}`;
  const buildingsPart =
    maxBuildings === null
      ? 'Unlimited Buildings'
      : maxBuildings === 1
        ? '1 Building'
        : `Up to ${maxBuildings} Buildings`;
  if (maxListings === null && maxBuildings === null) return 'Unlimited Units & Buildings';
  return `${unitsPart} (${buildingsPart})`;
};

export const formatPlanTagline = (maxListings: number | null, maxBuildings: number | null): string => {
  const unitsPart =
    maxListings === null ? 'Unlimited units' : `Up to ${maxListings} ${maxListings === 1 ? 'unit' : 'units'}`;
  const buildingsPart =
    maxBuildings === null
      ? 'unlimited buildings'
      : maxBuildings === 1
        ? '1 building'
        : `up to ${maxBuildings} buildings`;
  if (maxListings === null && maxBuildings === null) return 'Unlimited units & buildings';
  return `${unitsPart} · ${buildingsPart}`;
};

export const getDynamicPlanAmount = (
  plan: { monthlyPriceKes: number; quarterlyPriceKes?: number | null; yearlyPriceKes?: number | null },
  billing: BillingPeriod,
): number => {
  if (plan.monthlyPriceKes <= 0) return 0;
  if (billing === 'yearly') {
    return typeof plan.yearlyPriceKes === 'number' && plan.yearlyPriceKes >= 0
      ? Math.round(plan.yearlyPriceKes)
      : Math.round(plan.monthlyPriceKes * 10);
  }
  if (billing === 'quarterly') {
    return typeof plan.quarterlyPriceKes === 'number' && plan.quarterlyPriceKes >= 0
      ? Math.round(plan.quarterlyPriceKes)
      : Math.round(plan.monthlyPriceKes * 2.7);
  }
  return Math.round(plan.monthlyPriceKes);
};

/* Extra units ---------------------------------------------------------------
 * A landlord on a paid plan with a unit limit can buy units on top of it. Mid-period
 * purchases pay only for the days left in the current period; every renewal then bills the
 * plan plus all extra units for the chosen cycle (same quarterly/yearly discount as plans).
 */

export const MAX_EXTRA_UNITS = 1000;

/** Monthly KSh for one extra unit, or null when the plan can't take extra units (free/unlimited). */
export const getExtraUnitMonthlyPrice = (plan: {
  monthlyPriceKes: number;
  maxListings: number | null;
  extraUnitPriceKes?: number | null;
}): number | null => {
  if (plan.monthlyPriceKes <= 0 || plan.maxListings === null || plan.maxListings <= 0) return null;
  if (typeof plan.extraUnitPriceKes === 'number' && plan.extraUnitPriceKes > 0) return Math.round(plan.extraUnitPriceKes);
  // Default: the plan's own per-unit price, rounded up to the nearest KSh 10.
  return Math.ceil(plan.monthlyPriceKes / plan.maxListings / 10) * 10;
};

/** Full-cycle KSh for `units` extra units (0 when the plan can't take extra units). */
export const getExtraUnitsAmount = (
  plan: {monthlyPriceKes: number; maxListings: number | null; extraUnitPriceKes?: number | null},
  billing: BillingPeriod,
  units: number,
): number => {
  const unitMonthly = getExtraUnitMonthlyPrice(plan);
  if (unitMonthly === null || units <= 0) return 0;
  return getDynamicPlanAmount({monthlyPriceKes: unitMonthly}, billing) * units;
};

/** Share of a full-cycle amount still owed for the time left before `periodEnd` (rounded up, min KSh 1). */
export const prorateForRemainingPeriod = (
  fullCycleAmount: number,
  billing: BillingPeriod,
  periodEnd: Date,
  now: Date = new Date(),
): number => {
  if (fullCycleAmount <= 0) return 0;
  const periodStart = new Date(periodEnd);
  periodStart.setMonth(periodStart.getMonth() - getBillingMonths(billing));
  const total = periodEnd.getTime() - periodStart.getTime();
  // Not capped at one cycle: after an early renewal the units also cover the stacked period.
  const remaining = Math.max(periodEnd.getTime() - now.getTime(), 0);
  if (total <= 0 || remaining <= 0) return 0;
  return Math.max(1, Math.ceil((fullCycleAmount * remaining) / total));
};

/** Payment key for a mid-period extra-units purchase. Never parses as a plan. */
export const encodeExtraUnitsPurchase = (units: number) => `extra-units:${units}`;

export const parseExtraUnitsPurchase = (key?: string | null): number | null => {
  const match = /^extra-units:(\d+)$/.exec(key ?? '');
  return match ? Number(match[1]) : null;
};

/**
 * Payment key for a plan purchase that also covers extra units: `tier:billing:+N`.
 * parseSubscriptionPlan reads the first two segments, so the key stays a valid plan key.
 */
export const encodePlanPurchase = (tier: SubscriptionTier, billing: BillingPeriod, extraUnits: number) =>
  extraUnits > 0 ? `${tier}:${billing}:+${extraUnits}` : `${tier}:${billing}`;

/** Extra units a plan purchase key paid for (0 when none). */
export const parsePlanPurchaseExtraUnits = (key?: string | null): number => {
  const match = /:\+(\d+)$/.exec(key ?? '');
  return match ? Number(match[1]) : 0;
};

/** Per-account limit adjustments: Super Admin overrides win; otherwise extra units add on. */
export type AccountLimitAdjustments = {
  extraUnits?: number | null;
  /** null/undefined = plan default, 0 = unlimited, n = exactly n. */
  customUnitLimit?: number | null;
  customBuildingLimit?: number | null;
};

const overrideLimit = (value: number | null | undefined): number | null | undefined =>
  value === null || value === undefined ? undefined : value === 0 ? null : value;

/** Applies a Super Admin's custom limits (or bought extra units) to a plan's limits. */
export const applyAccountLimits = <T extends {maxListings: number | null; maxBuildings: number | null}>(
  base: T,
  account: AccountLimitAdjustments,
): T => {
  const units = overrideLimit(account.customUnitLimit);
  const buildings = overrideLimit(account.customBuildingLimit);
  const extra = Math.max(0, Number(account.extraUnits) || 0);
  return {
    ...base,
    maxListings: units !== undefined ? units : base.maxListings === null ? null : base.maxListings + extra,
    maxBuildings: buildings !== undefined ? buildings : base.maxBuildings,
  };
};

export type SubscriptionFeatures = {
  maxListings: number | null;
  maxBuildings: number | null;
  maintenanceHub: boolean;
  caretakerAccess: boolean;
  agencyAccess: boolean;
  label: string;
};

export interface SubscriptionTierConfig {
  id: SubscriptionTier;
  label: string;
  badge?: string;
  limitSummary: string;
  tagline: string;
  audience: string;
  monthlyBaseKes: number;
  yearlyKes?: number;
  features: SubscriptionFeatures;
  highlights: string[];
}

export const VISIBLE_PLAN_ORDER: BuiltInSubscriptionTier[] = ['free', 'starter', 'pro', 'proplus'];

export const SUBSCRIPTION_TIERS: Record<BuiltInSubscriptionTier, SubscriptionTierConfig> = {
  free: {
    id: 'free',
    label: 'Free',
    limitSummary: 'Up to 2 Units (1 Building)',
    tagline: 'Up to 2 units · 1 building',
    audience: 'Individual landlords testing the platform with 1–2 SQs/units.',
    monthlyBaseKes: 0,
    yearlyKes: 0,
    features: {
      maxListings: 2,
      maxBuildings: 1,
      maintenanceHub: false,
      caretakerAccess: false,
      agencyAccess: false,
      label: 'Free',
    },
    highlights: [
      'Digital tenant & rent ledger',
      'Manual payment logging & one-tap rent reminders',
      'Expense tracking',
    ],
  },
  basic: {
    id: 'basic',
    label: 'Basic (Legacy)',
    limitSummary: 'Up to 2 Units (1 Building)',
    tagline: 'Legacy basic plan',
    audience: 'Legacy plan kept for existing accounts.',
    monthlyBaseKes: 100,
    yearlyKes: 1000,
    features: {
      maxListings: 2,
      maxBuildings: 1,
      maintenanceHub: false,
      caretakerAccess: false,
      agencyAccess: false,
      label: 'Basic',
    },
    highlights: ['Up to 2 units (1 building)', 'Tenant & rent ledger'],
  },
  starter: {
    id: 'starter',
    label: 'Starter',
    limitSummary: 'Up to 10 Units (Up to 2 Buildings)',
    tagline: 'Up to 10 units · up to 2 buildings',
    audience: 'Small plot/court owners (e.g., 6–10 bedsitters or 1BR units).',
    monthlyBaseKes: 750,
    yearlyKes: 7500,
    features: {
      maxListings: 10,
      maxBuildings: 2,
      maintenanceHub: true,
      caretakerAccess: false,
      agencyAccess: false,
      label: 'Starter',
    },
    highlights: [
      'Everything in Free',
      'Automatic SMS & email rent reminders',
      'Downloadable PDF rent receipts',
      'Maintenance & repair ticket hub',
    ],
  },
  pro: {
    id: 'pro',
    label: 'Pro',
    badge: 'Most Popular',
    limitSummary: 'Up to 20 Units (Up to 5 Buildings)',
    tagline: 'Up to 20 units · up to 5 buildings',
    audience: 'Standard residential apartment block owners (15–40 units).',
    monthlyBaseKes: 2000,
    yearlyKes: 20000,
    features: {
      maxListings: 20,
      maxBuildings: 5,
      maintenanceHub: true,
      caretakerAccess: true,
      agencyAccess: false,
      label: 'Pro',
    },
    highlights: [
      'Everything in Starter',
      'M-Pesa prompts & automatic Paybill / Till matching',
      'Arrears aging report',
      'Caretaker & staff access',
    ],
  },
  proplus: {
    id: 'proplus',
    label: 'Agency / Enterprise',
    limitSummary: 'Unlimited Units & Buildings',
    tagline: 'Unlimited units & buildings',
    audience: 'Real estate management agencies & large estate developers.',
    monthlyBaseKes: 10000,
    yearlyKes: 100000,
    features: {
      maxListings: null,
      maxBuildings: null,
      maintenanceHub: true,
      caretakerAccess: true,
      agencyAccess: true,
      label: 'Agency / Enterprise',
    },
    highlights: [
      'Everything in Pro',
      'Manage other landlords',
      'Owner statements',
      'Staff & accountant seats',
      'Your own branding',
    ],
  },
};

export const BILLING_PERIODS: { id: BillingPeriod; label: string; months: number; multiplier: number }[] = [
  { id: 'monthly', label: 'Monthly (Prepaid)', months: 1, multiplier: 1 },
  { id: 'quarterly', label: 'Quarterly (Prepaid)', months: 3, multiplier: 2.7 },
  { id: 'yearly', label: 'Yearly (Prepaid)', months: 12, multiplier: 10 },
];

export const DEFAULT_SUBSCRIPTION_PLANS: DynamicSubscriptionPlan[] = VISIBLE_PLAN_ORDER.map((id, idx) => {
  const cfg = SUBSCRIPTION_TIERS[id];
  return {
    id,
    label: cfg.label,
    badge: cfg.badge ?? null,
    audienceType: id === 'proplus' ? 'property_manager' : 'landlord',
    description: cfg.audience,
    monthlyPriceKes: cfg.monthlyBaseKes,
    quarterlyPriceKes: cfg.monthlyBaseKes === 0 ? 0 : Math.round(cfg.monthlyBaseKes * 2.7),
    yearlyPriceKes: typeof cfg.yearlyKes === 'number' ? cfg.yearlyKes : Math.round(cfg.monthlyBaseKes * 10),
    maxListings: cfg.features.maxListings,
    maxBuildings: cfg.features.maxBuildings,
    maintenanceHub: cfg.features.maintenanceHub,
    caretakerAccess: cfg.features.caretakerAccess,
    agencyAccess: cfg.features.agencyAccess,
    highlights: [...cfg.highlights],
    sortOrder: (idx + 1) * 10,
    isActive: true,
    isSystem: id === 'free',
  };
});

export const encodeSubscriptionPlan = (tier: SubscriptionTier, billing: BillingPeriod) => `${tier}:${billing}`;

export const parseSubscriptionPlan = (plan?: string | null): { tier: SubscriptionTier; billing: BillingPeriod } | null => {
  if (!plan) return null;
  if (plan === 'free') return { tier: 'free', billing: 'monthly' };
  if (!plan.includes(':')) return null;
  const [rawTier, billing] = plan.split(':') as [string, BillingPeriod];
  const tier = rawTier.trim().toLowerCase();
  if (!PLAN_SLUG_RE.test(tier) || !BILLING_PERIODS.some((b) => b.id === billing)) return null;
  return { tier, billing };
};

export const getSubscriptionAmount = (
  tier: SubscriptionTier,
  billing: BillingPeriod,
  plans?: DynamicSubscriptionPlan[],
) => {
  if (plans?.length) {
    const found = plans.find((p) => p.id === tier);
    if (found) return getDynamicPlanAmount(found, billing);
  }
  const cfg = SUBSCRIPTION_TIERS[tier as BuiltInSubscriptionTier];
  if (!cfg) return 0;
  if (billing === 'yearly' && typeof cfg.yearlyKes === 'number') return cfg.yearlyKes;
  const period = BILLING_PERIODS.find((b) => b.id === billing)!;
  return Math.round(cfg.monthlyBaseKes * period.multiplier);
};

export const getBillingMonths = (billing: BillingPeriod) =>
  BILLING_PERIODS.find((b) => b.id === billing)?.months ?? 1;

export const formatPlanPrice = (amount: number) => `KSh ${amount.toLocaleString('en-KE')}`;

export const getSubscriptionFeatures = (
  profile: {
    subscriptionPlan?: string | null;
    role?: string;
    isAdmin?: boolean;
    isSuperAdmin?: boolean;
  } & AccountLimitAdjustments,
  plans?: DynamicSubscriptionPlan[],
): SubscriptionFeatures => {
  const base = getPlanFeatures(profile, plans);
  // Platform admins are always unlimited.
  if (profile.isSuperAdmin || profile.isAdmin) return base;
  return applyAccountLimits(base, profile);
};

const getPlanFeatures = (
  profile: {
    subscriptionPlan?: string | null;
    role?: string;
    isAdmin?: boolean;
    isSuperAdmin?: boolean;
  },
  plans?: DynamicSubscriptionPlan[],
): SubscriptionFeatures => {
  if (profile.isSuperAdmin || profile.isAdmin) {
    return SUBSCRIPTION_TIERS.proplus.features;
  }
  const parsed = parseSubscriptionPlan(profile.subscriptionPlan);
  if (parsed && plans?.length) {
    const matched = plans.find((p) => p.id === parsed.tier);
    if (matched) {
      return {
        maxListings: matched.maxListings,
        maxBuildings: matched.maxBuildings,
        maintenanceHub: matched.maintenanceHub,
        caretakerAccess: matched.caretakerAccess,
        agencyAccess: matched.agencyAccess,
        label: matched.label,
      };
    }
  }
  if (profile.role === 'admin' && parsed?.tier === 'proplus') {
    return SUBSCRIPTION_TIERS.proplus.features;
  }
  if (profile.role === 'admin') {
    return SUBSCRIPTION_TIERS.pro.features;
  }
  if (!parsed) {
    return { ...SUBSCRIPTION_TIERS.free.features, label: 'Free' };
  }
  const builtIn = SUBSCRIPTION_TIERS[parsed.tier as BuiltInSubscriptionTier];
  if (builtIn) return builtIn.features;
  return {
    maxListings: null,
    maxBuildings: null,
    maintenanceHub: true,
    caretakerAccess: true,
    agencyAccess: false,
    label: parsed.tier,
  };
};

/* Plan perks ------------------------------------------------------------------
 * One source of truth for what each tier unlocks beyond unit and building limits.
 * Every perk hangs off a tier rank: 0 Free, 1 Starter, 2 Pro, 3 Agency / Enterprise.
 *
 * Rank rules:
 * - Built-in plans take their rank from their slug (free 0, basic 1, starter 1, pro 2,
 *   proplus 3), whatever flags their database row carries. So Pro stays Pro even when its
 *   row has agencyAccess switched on.
 * - Custom Super Admin plans derive it from their flags: agencyAccess → 3, caretakerAccess → 2,
 *   any paid price → 1, a free (KSh 0) plan → 0. An unknown custom plan counts as paid (1).
 * - Platform admins (isAdmin / isSuperAdmin) get every perk.
 * - The shared demo landlord is lifted to at least Pro so the public demo shows everything.
 * The caretakers perk keeps following the plan's own caretakerAccess flag when it has one.
 */
export type PlanRank = 0 | 1 | 2 | 3;

export type PlanPerk =
  | 'autoReminders'
  | 'pdfReceipts'
  | 'mpesaAutoMatch'
  | 'arrearsReports'
  | 'caretakers'
  | 'agencyAccess'
  | 'ownerStatements'
  | 'staffSeats'
  | 'selfBranding';

/** Lowest tier rank that includes each perk. */
export const PLAN_PERK_MIN_RANK: Record<PlanPerk, PlanRank> = {
  autoReminders: 1,
  pdfReceipts: 1,
  mpesaAutoMatch: 2,
  arrearsReports: 2,
  caretakers: 2,
  agencyAccess: 3,
  ownerStatements: 3,
  staffSeats: 3,
  selfBranding: 3,
};

export const ALL_PLAN_PERKS = Object.keys(PLAN_PERK_MIN_RANK) as PlanPerk[];

/** Short tier names used on "locked" badges. */
export const PLAN_RANK_LABELS: Record<PlanRank, string> = {0: 'Free', 1: 'Starter', 2: 'Pro', 3: 'Agency'};

/** Plain-language perk names for plan cards and upgrade hints. */
export const PLAN_PERK_LABELS: Record<PlanPerk, string> = {
  autoReminders: 'Automatic SMS & email rent reminders',
  pdfReceipts: 'Downloadable PDF rent receipts',
  mpesaAutoMatch: 'M-Pesa prompts & automatic Paybill / Till matching',
  arrearsReports: 'Arrears aging report',
  caretakers: 'Caretaker & staff access',
  agencyAccess: 'Manage other landlords',
  ownerStatements: 'Owner statements',
  staffSeats: 'Staff & accountant seats',
  selfBranding: 'Your own branding',
};

const BUILT_IN_PLAN_RANKS: Record<BuiltInSubscriptionTier, PlanRank> = {
  free: 0,
  basic: 1,
  starter: 1,
  pro: 2,
  proplus: 3,
};

/** The plan fields the rank needs; a DynamicSubscriptionPlan fits. */
export type PlanRankInput = {
  id?: string | null;
  monthlyPriceKes?: number | null;
  caretakerAccess?: boolean | null;
  agencyAccess?: boolean | null;
};

export const getPlanRank = (plan: PlanRankInput | null | undefined): PlanRank => {
  if (!plan) return 0;
  const id = String(plan.id ?? '').trim().toLowerCase();
  if (id in BUILT_IN_PLAN_RANKS) return BUILT_IN_PLAN_RANKS[id as BuiltInSubscriptionTier];
  if (plan.agencyAccess) return 3;
  if (plan.caretakerAccess) return 2;
  return plan.monthlyPriceKes === 0 ? 0 : 1;
};

export type PlanPerkInput = {
  /** The account's plan, or null when it has none (or none that is active). */
  plan?: PlanRankInput | null;
  role?: string | null;
  isAdmin?: boolean | null;
  isSuperAdmin?: boolean | null;
  isDemo?: boolean | null;
};

/** Rank and perk list for an account. Pure: the server and the app both use it. */
export const resolvePlanPerks = (input: PlanPerkInput): {rank: PlanRank; perks: PlanPerk[]} => {
  if (input.isAdmin || input.isSuperAdmin) return {rank: 3, perks: [...ALL_PLAN_PERKS]};
  let rank = getPlanRank(input.plan);
  if (input.isDemo && rank < 2) rank = 2;
  const caretakerFlag = input.plan?.caretakerAccess;
  const perks = ALL_PLAN_PERKS.filter((perk) => {
    if (perk === 'caretakers' && typeof caretakerFlag === 'boolean' && !input.isDemo) return caretakerFlag;
    return rank >= PLAN_PERK_MIN_RANK[perk];
  });
  return {rank, perks};
};

/** The account's plan as the app sees it: live plan list first, then the built-in table. */
const findProfilePlan = (
  subscriptionPlan: string | null | undefined,
  plans?: DynamicSubscriptionPlan[],
): PlanRankInput | null => {
  const parsed = parseSubscriptionPlan(subscriptionPlan);
  if (!parsed) return null;
  const live = plans?.find((p) => p.id === parsed.tier);
  if (live) return live;
  const builtIn = SUBSCRIPTION_TIERS[parsed.tier as BuiltInSubscriptionTier];
  if (builtIn) {
    return {
      id: builtIn.id,
      monthlyPriceKes: builtIn.monthlyBaseKes,
      caretakerAccess: builtIn.features.caretakerAccess,
      agencyAccess: builtIn.features.agencyAccess,
    };
  }
  return {id: parsed.tier};
};

export type PlanPerkProfile = {
  subscriptionPlan?: string | null;
  role?: string | null;
  isAdmin?: boolean | null;
  isSuperAdmin?: boolean | null;
  isDemo?: boolean | null;
};

/** Perks for a signed-in profile (client side). The server resolves the same from the database. */
export const getProfilePlanPerks = (profile: PlanPerkProfile, plans?: DynamicSubscriptionPlan[]) =>
  resolvePlanPerks({...profile, plan: findProfilePlan(profile.subscriptionPlan, plans)});

export const profileHasPerk = (profile: PlanPerkProfile, perk: PlanPerk, plans?: DynamicSubscriptionPlan[]) =>
  getProfilePlanPerks(profile, plans).perks.includes(perk);

/** Perks a tier adds on top of the one below it. */
export const perksAddedAtRank = (rank: PlanRank): PlanPerk[] =>
  ALL_PLAN_PERKS.filter((perk) => PLAN_PERK_MIN_RANK[perk] === rank);

/**
 * Whether buying a plan makes the account an agency (scoped 'admin' role that manages other
 * landlords). Only the Agency tier does: proplus, or a custom plan with agencyAccess.
 */
export const planGrantsAgency = (plan: PlanRankInput | null | undefined, tierId: string) =>
  getPlanRank(plan ?? {id: tierId}) >= PLAN_PERK_MIN_RANK.agencyAccess;

/** Short tier name of the lowest plan that includes a perk (for "Pro" style badges). */
export const perkTierLabel = (perk: PlanPerk) => PLAN_RANK_LABELS[PLAN_PERK_MIN_RANK[perk]];

export const FREE_PLAN = encodeSubscriptionPlan('free', 'monthly');

export const isFreePlan = (plan?: string | null) => parseSubscriptionPlan(plan)?.tier === 'free';

export const PENDING_LANDLORD_SUBSCRIPTION_KEY = 'myboma_pending_landlord_subscription';

export type PendingLandlordSubscription = {
  tier: SubscriptionTier;
  billing: BillingPeriod;
  rentPayoutMethod: RentPayoutMethod;
  mpesaSettlementPhone?: string;
  bankName?: string;
  bankAccountNumber?: string;
  bankAccountName?: string;
  cashPayoutNotes?: string;
};

export const isLandlordSubscriptionActive = (profile: {
  role?: string;
  isAdmin?: boolean;
  isSuperAdmin?: boolean;
  subscriptionPlan?: string | null;
  subscriptionStatus?: string | null;
  subscriptionExpiresAt?: string | null;
}) => {
  // Platform staff admins and super admins always have full access
  if (profile.isSuperAdmin || profile.isAdmin) return true;
  // Tenants and caretakers don't need a landlord subscription
  if (profile.role === 'tenant' || profile.role === 'caretaker') return true;
  // Hunters are not active landlords
  if (profile.role === 'hunter') return false;

  // Landlords and self-service Property Managers (role === 'admin', isAdmin === false)
  // must have an active free or unexpired paid plan before entering the app.
  if (profile.subscriptionStatus !== 'active') return false;
  // The free plan has no expiry date.
  if (isFreePlan(profile.subscriptionPlan)) return true;
  if (!profile.subscriptionExpiresAt) return false;

  const expiry = new Date(profile.subscriptionExpiresAt).getTime();
  return expiry > Date.now();
};

export const buildSubscriptionReceiptText = (input: {
  receiptNumber: string;
  landlordName: string;
  landlordEmail: string;
  planLabel: string;
  amount: number;
  paymentChannel: string;
  paymentReference: string;
  periodStart: string;
  periodEnd: string;
  audience: 'landlord' | 'admin';
}) => {
  const lines = [
    'MY-BOMA CLOUD: LANDLORD SUBSCRIPTION RECEIPT',
    `Receipt No: ${input.receiptNumber}`,
    `Issued: ${new Date().toISOString()}`,
    '',
    input.audience === 'admin' ? 'Platform copy (admin)' : 'Your copy',
    `Landlord: ${input.landlordName}`,
    `Email: ${input.landlordEmail}`,
    `Plan: ${input.planLabel}`,
    `Amount: ${formatPlanPrice(input.amount)}`,
    `Paid via: ${input.paymentChannel}`,
    `Reference: ${input.paymentReference}`,
    `Coverage: ${input.periodStart} → ${input.periodEnd}`,
    '',
    'Thank you for subscribing to MyBoma Property OS.',
  ];
  return lines.join('\n');
};

export const getReceiptDownloadUrl = (text: string) =>
  `data:text/plain;charset=utf-8,${encodeURIComponent(text)}`;
