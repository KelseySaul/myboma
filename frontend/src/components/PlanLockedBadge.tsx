import { useMemo } from 'react';
import { Lock, Sparkles } from 'lucide-react';
import {
  PLAN_PERK_MIN_RANK,
  getProfilePlanPerks,
  perkTierLabel,
  type PlanPerk,
  type PlanPerkProfile,
} from '../../../shared/landlordSubscription';
import { useSubscriptionPlans } from '../lib/queries';

/**
 * Plan perks for the signed-in account, from the profile plus the live plan list (the same
 * rules the server enforces in shared/landlordSubscription.ts). Admins get everything and
 * the demo landlord is treated as Pro or higher.
 */
export function usePlanPerks(profile: PlanPerkProfile | null | undefined) {
  const { data: livePlans } = useSubscriptionPlans();
  return useMemo(() => {
    const { rank, perks } = profile ? getProfilePlanPerks(profile, livePlans) : { rank: 0 as const, perks: [] as PlanPerk[] };
    return { rank, perks, has: (perk: PlanPerk) => perks.includes(perk) };
  }, [profile?.subscriptionPlan, profile?.role, profile?.isAdmin, profile?.isSuperAdmin, profile?.isDemo, livePlans]);
}

/**
 * Opens Settings → Plan & billing. Outside Settings pass `navigate` (switches to the settings
 * tab, which reads the requested section on mount). Inside Settings, leave it out: the section
 * switches the same way the phone section list does (a history entry plus popstate).
 */
export function openPlanAndBilling(navigate?: () => void) {
  if (navigate) {
    try {
      sessionStorage.setItem('myboma_settings_tab', 'billing');
    } catch {
      /* ignore */
    }
    navigate();
    return;
  }
  const state = window.history.state;
  const next = { ...state, mbSettings: 'billing', mbDepth: (state?.mbDepth || 0) + 1 };
  window.history.pushState(next, '');
  window.dispatchEvent(new PopStateEvent('popstate', { state: next }));
  window.scrollTo({ top: 0 });
}

/** Small pill naming the lowest plan that includes a perk, e.g. "Pro". */
export function PlanLockedBadge({ perk, className = '' }: { perk: PlanPerk; className?: string }) {
  const agency = PLAN_PERK_MIN_RANK[perk] >= 3;
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
        agency
          ? 'bg-fuchsia-50 text-fuchsia-700 dark:bg-fuchsia-500/15 dark:text-fuchsia-300'
          : 'bg-violet-50 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300'
      } ${className}`}
    >
      <Lock className="h-2.5 w-2.5" /> {perkTierLabel(perk)}
    </span>
  );
}

/** One-line upsell for a locked feature: tier badge, short reason, and a link to Plan & billing. */
export function UpgradeHint({
  perk,
  text,
  onNavigate,
  className = '',
}: {
  perk: PlanPerk;
  /** Short sentence, e.g. "Download PDF receipts." The plan it needs is added for you. */
  text: string;
  /** Switches to the settings tab; leave out when already inside Settings. */
  onNavigate?: () => void;
  className?: string;
}) {
  return (
    <div
      className={`flex flex-wrap items-center gap-x-2.5 gap-y-1.5 rounded-xl border border-violet-200/80 bg-violet-50/60 px-3.5 py-2.5 text-xs text-violet-950 dark:border-violet-500/25 dark:bg-violet-500/10 dark:text-violet-200 ${className}`}
    >
      <PlanLockedBadge perk={perk} />
      <span className="min-w-0 flex-1">
        {text} Available on {perkTierLabel(perk)}
        {PLAN_PERK_MIN_RANK[perk] < 3 ? ' and up' : ''}.
      </span>
      <button
        type="button"
        onClick={() => openPlanAndBilling(onNavigate)}
        className="inline-flex cursor-pointer items-center gap-1 font-semibold text-violet-700 underline-offset-2 hover:underline dark:text-violet-300"
      >
        <Sparkles className="h-3 w-3" /> See plans
      </button>
    </div>
  );
}
