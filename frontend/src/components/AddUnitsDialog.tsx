import { useEffect, useState } from 'react';
import { Loader2, Lock, Minus, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  BILLING_PERIODS,
  DEFAULT_SUBSCRIPTION_PLANS,
  MAX_EXTRA_UNITS,
  formatPlanPrice,
  getDynamicPlanAmount,
  getExtraUnitMonthlyPrice,
  getExtraUnitsAmount,
  parseSubscriptionPlan,
  prorateForRemainingPeriod,
} from '../../../shared/landlordSubscription';
import { startExtraUnitsCheckout } from '../lib/api';
import { useSubscriptionPlans } from '../lib/queries';
import { openCheckoutUrl, subscriptionReturnUrls } from './LandlordSubscriptionPay';

export interface AddUnitsProfile {
  subscriptionPlan?: string | null;
  subscriptionStatus?: string | null;
  subscriptionExpiresAt?: string | null;
  extraUnits?: number | null;
}

/**
 * Buy extra units on top of the current paid plan. Today's charge covers only the rest of the
 * current billing period; every renewal after that bills the plan plus all extra units.
 */
export default function AddUnitsDialog({
  open,
  onOpenChange,
  profile,
  onUpgrade,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  profile: AddUnitsProfile;
  /** Shown when the account can't take extra units (no paid plan, or expired). */
  onUpgrade?: () => void;
}) {
  const { data: livePlans = DEFAULT_SUBSCRIPTION_PLANS } = useSubscriptionPlans();
  const plans = livePlans.length > 0 ? livePlans : DEFAULT_SUBSCRIPTION_PLANS;
  const [units, setUnits] = useState(1);
  const [paying, setPaying] = useState(false);
  useEffect(() => {
    if (open) setUnits(1);
  }, [open]);

  const parsed = parseSubscriptionPlan(profile.subscriptionPlan ?? null);
  const plan = parsed ? plans.find((p) => p.id === parsed.tier) ?? null : null;
  const expires = profile.subscriptionExpiresAt ? new Date(profile.subscriptionExpiresAt) : null;
  const active = profile.subscriptionStatus === 'active' && Boolean(expires && expires.getTime() > Date.now());
  const unitPrice = plan ? getExtraUnitMonthlyPrice(plan) : null;
  const currentExtra = Math.max(0, Number(profile.extraUnits) || 0);
  const eligible = Boolean(parsed && plan && active && unitPrice !== null && expires);

  const billing = parsed?.billing ?? 'monthly';
  const billingLabel = BILLING_PERIODS.find((b) => b.id === billing)?.label.replace(' (Prepaid)', '').toLowerCase() ?? 'monthly';
  const dueToday = eligible && plan && expires ? prorateForRemainingPeriod(getExtraUnitsAmount(plan, billing, units), billing, expires) : 0;
  const renewalTotal = plan ? getDynamicPlanAmount(plan, billing) + getExtraUnitsAmount(plan, billing, currentExtra + units) : 0;
  const totalUnits = (plan?.maxListings ?? 0) + currentExtra + units;
  const untilLabel = expires?.toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' });

  const pay = async () => {
    setPaying(true);
    try {
      const result = await startExtraUnitsCheckout({ units, paymentMethod: 'pesapal', ...subscriptionReturnUrls() });
      if (result.checkoutUrl) await openCheckoutUrl(result.checkoutUrl);
    } catch (error: any) {
      toast.error(error.message || 'Payment could not be started.');
    } finally {
      setPaying(false);
    }
  };

  const step = (delta: number) => setUnits((n) => Math.min(MAX_EXTRA_UNITS, Math.max(1, n + delta)));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>Add units</DialogTitle>
          <DialogDescription>
            Pay only for the rest of this billing period. From your next renewal, extra units are billed together with your plan.
          </DialogDescription>
        </DialogHeader>

        {!eligible ? (
          <div className="space-y-4">
            <p className="rounded-xl bg-zinc-50 px-4 py-3 text-sm leading-6 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
              {plan && plan.maxListings === null
                ? 'Your plan already includes unlimited units.'
                : !active && parsed && parsed.tier !== 'free'
                  ? 'Your plan has expired. Renew it first, then you can add units.'
                  : 'Extra units can be added to a paid plan. Choose a paid plan first, then add units whenever you need them.'}
            </p>
            {onUpgrade && !(plan && plan.maxListings === null) && (
              <Button className="h-11 w-full" onClick={() => { onOpenChange(false); onUpgrade(); }}>
                {active ? 'Choose a paid plan' : 'Renew or upgrade plan'}
              </Button>
            )}
          </div>
        ) : (
          <div className="space-y-5">
            <div className="flex items-center justify-between gap-4 rounded-2xl border border-zinc-200 p-4 dark:border-zinc-700">
              <div>
                <p className="text-sm font-semibold text-zinc-950 dark:text-white">Units to add</p>
                <p className="text-xs text-zinc-500">{formatPlanPrice(unitPrice ?? 0)} per unit / month</p>
              </div>
              <div className="flex items-center gap-1">
                <Button type="button" variant="outline" size="icon" className="size-10" aria-label="Fewer units" disabled={units <= 1} onClick={() => step(-1)}>
                  <Minus className="h-4 w-4" />
                </Button>
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={MAX_EXTRA_UNITS}
                  value={units}
                  aria-label="Units to add"
                  onChange={(e) => setUnits(Math.min(MAX_EXTRA_UNITS, Math.max(1, Math.floor(Number(e.target.value) || 1))))}
                  className="h-10 w-16 rounded-lg border border-zinc-200 bg-transparent text-center text-base font-semibold tabular-nums dark:border-zinc-700"
                />
                <Button type="button" variant="outline" size="icon" className="size-10" aria-label="More units" onClick={() => step(1)}>
                  <Plus className="h-4 w-4" />
                </Button>
              </div>
            </div>

            <dl className="divide-y divide-zinc-200/80 rounded-2xl bg-zinc-50 text-sm dark:divide-zinc-700 dark:bg-zinc-800/60">
              <div className="flex items-baseline justify-between gap-3 px-4 py-3">
                <dt className="text-zinc-600 dark:text-zinc-300">Due today <span className="text-xs">(until {untilLabel})</span></dt>
                <dd className="text-base font-bold tabular-nums text-zinc-950 dark:text-white">{formatPlanPrice(dueToday)}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-3 px-4 py-3">
                <dt className="text-zinc-600 dark:text-zinc-300">Units you can add after this</dt>
                <dd className="text-right font-semibold tabular-nums text-zinc-950 dark:text-white">
                  {totalUnits}
                  <span className="block text-[11px] font-normal text-zinc-500">
                    {plan?.maxListings} in {plan?.label} + {currentExtra + units} extra
                  </span>
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-3 px-4 py-3">
                <dt className="text-zinc-600 dark:text-zinc-300">Next renewal ({billingLabel})</dt>
                <dd className="font-semibold tabular-nums text-zinc-950 dark:text-white">{formatPlanPrice(renewalTotal)}</dd>
              </div>
            </dl>

            <div className="space-y-2">
              <button
                type="button"
                disabled={paying}
                onClick={pay}
                className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-zinc-950 text-[15px] font-semibold text-white transition hover:bg-zinc-800 disabled:opacity-60 dark:bg-white dark:text-zinc-950"
              >
                {paying ? <Loader2 className="h-4 w-4 animate-spin" /> : <Lock className="h-4 w-4" />}
                Pay {formatPlanPrice(dueToday)} and add {units} {units === 1 ? 'unit' : 'units'}
              </button>
              <p className="text-center text-xs leading-5 text-zinc-500">
                You'll pay on Pesapal's secure page with M-Pesa, Visa, Mastercard or bank transfer.
              </p>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
