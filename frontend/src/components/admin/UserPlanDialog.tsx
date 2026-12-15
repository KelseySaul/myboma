import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  formatPlanPrice,
  formatPlanTagline,
  parseSubscriptionPlan,
  type BillingPeriod,
  type DynamicSubscriptionPlan,
} from '../../../../shared/landlordSubscription';
import { FREE_TRIAL_MONTH_OPTIONS, freeTrialEndsAt, trialLengthLabel } from '../../../../shared/freeTrial';
import { setUserPlan } from '../../lib/api';

export interface PlanTargetUser {
  uid: string;
  email: string;
  displayName?: string | null;
  subscriptionPlan?: string | null;
  complimentary?: boolean;
  trialEndsAt?: string | null;
  customUnitLimit?: number | null;
  customBuildingLimit?: number | null;
}

/** "" = plan default, "0" = unlimited, n = exactly n. */
const toLimit = (value: string): number | null => (value.trim() === '' ? null : Math.max(0, Math.floor(Number(value) || 0)));
const fromLimit = (value?: number | null) => (value === null || value === undefined ? '' : String(value));

/** Super admin: set an existing landlord / property manager's plan, payment and limits. */
export default function UserPlanDialog({
  user,
  plans,
  onOpenChange,
  onSaved,
}: {
  user: PlanTargetUser | null;
  plans: DynamicSubscriptionPlan[];
  onOpenChange: (open: boolean) => void;
  onSaved: (updated: Record<string, unknown>) => void;
}) {
  const [tier, setTier] = useState('pro');
  const [billing, setBilling] = useState<BillingPeriod>('monthly');
  const [complimentary, setComplimentary] = useState(true);
  /** "" = free forever (complimentary), otherwise free-trial months from today. */
  const [trialMonths, setTrialMonths] = useState('');
  const [units, setUnits] = useState('');
  const [buildings, setBuildings] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!user) return;
    const parsed = parseSubscriptionPlan(user.subscriptionPlan ?? null);
    setTier(parsed?.tier ?? 'pro');
    setBilling(parsed?.billing ?? 'monthly');
    setComplimentary(user.complimentary ?? true);
    setTrialMonths('');
    setUnits(fromLimit(user.customUnitLimit));
    setBuildings(fromLimit(user.customBuildingLimit));
  }, [user]);

  const picked = plans.find((p) => p.id === tier);
  const isFree = Boolean(picked && picked.monthlyPriceKes <= 0);

  const save = async () => {
    if (!user) return;
    setSaving(true);
    try {
      const updated = await setUserPlan(user.uid, {
        tier,
        billing,
        complimentary: !isFree && complimentary,
        trialMonths: !isFree && complimentary && trialMonths ? Number(trialMonths) : undefined,
        customUnitLimit: toLimit(units),
        customBuildingLimit: toLimit(buildings),
      });
      toast.success(`Plan updated for ${user.displayName || user.email}.`);
      onSaved(updated);
      onOpenChange(false);
    } catch (error: any) {
      toast.error(error.message || 'Could not update the plan.');
    } finally {
      setSaving(false);
    }
  };

  const field = 'h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none dark:border-slate-700 dark:bg-slate-800';
  return (
    <Dialog open={Boolean(user)} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>Plan &amp; limits</DialogTitle>
          <DialogDescription>{user?.displayName || user?.email}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
              Plan
              <select className={field} value={tier} onChange={(e) => setTier(e.target.value)}>
                {plans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label} · {p.monthlyPriceKes === 0 ? 'Free' : `${formatPlanPrice(p.monthlyPriceKes)}/mo`}
                  </option>
                ))}
              </select>
            </label>
            {!isFree && !complimentary && (
              <label className="space-y-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
                Billing period (starts today)
                <select className={field} value={billing} onChange={(e) => setBilling(e.target.value as BillingPeriod)}>
                  <option value="monthly">Monthly</option>
                  <option value="quarterly">Quarterly</option>
                  <option value="yearly">Yearly</option>
                </select>
              </label>
            )}
          </div>
          {picked && <p className="text-xs text-slate-500">Plan includes: {formatPlanTagline(picked.maxListings, picked.maxBuildings)}</p>}

          {!isFree && (
            <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-200 p-3 dark:border-slate-700">
              <input type="checkbox" className="mt-0.5 h-4 w-4 accent-violet-600" checked={complimentary} onChange={(e) => setComplimentary(e.target.checked)} />
              <span>
                <span className="block text-sm font-semibold text-slate-900 dark:text-white">No payment</span>
                <span className="block text-xs text-slate-500">Free forever, or a free trial for a set time.</span>
              </span>
            </label>
          )}
          {!isFree && complimentary && (
            <label className="block space-y-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
              Free for
              <select className={field} value={trialMonths} onChange={(e) => setTrialMonths(e.target.value)}>
                <option value="">Forever (complimentary)</option>
                {FREE_TRIAL_MONTH_OPTIONS.map((m) => (
                  <option key={m} value={String(m)}>{trialLengthLabel(m)} free trial, from today</option>
                ))}
              </select>
              <span className="block text-[11px] font-normal text-slate-500">
                {trialMonths
                  ? `The account pauses on ${freeTrialEndsAt(Number(trialMonths)).toLocaleDateString('en-KE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Nairobi' })} until they choose a plan. They get an email a week before and the day before, and can upgrade any time.`
                  : 'The plan never expires and they are never asked to pay or renew.'}
              </span>
            </label>
          )}
          {user?.trialEndsAt && new Date(user.trialEndsAt).getTime() > Date.now() && (
            <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
              Currently on a free trial until{' '}
              {new Date(user.trialEndsAt).toLocaleDateString('en-KE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Nairobi' })}. Saving replaces it.
            </p>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
              Max units (listings)
              <Input type="number" min={0} placeholder={`Plan default${picked?.maxListings ? ` (${picked.maxListings})` : ''}`} value={units} onChange={(e) => setUnits(e.target.value)} />
            </label>
            <label className="space-y-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
              Max buildings
              <Input type="number" min={0} placeholder={`Plan default${picked?.maxBuildings ? ` (${picked.maxBuildings})` : ''}`} value={buildings} onChange={(e) => setBuildings(e.target.value)} />
            </label>
          </div>
          <p className="text-[11px] text-slate-500">Leave blank to use the plan's limit. Enter 0 for unlimited.</p>

          <Button className="h-11 w-full" disabled={saving} onClick={() => void save()}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save plan'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
