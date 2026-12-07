import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Save, Zap } from 'lucide-react';
import { toast } from 'sonner';
import { normalizeAccountRef, type RecurringCharge } from '../../../../../shared/billing';
import {
  enablePaybillMatching,
  getMyMpesaStk,
  updateBillingSettings,
  updateBuildingBilling,
  updatePropertyBilling,
} from '../../../lib/api';
import type { UserProfile } from '../../../App';
import type { Building, Property } from '../types';
import { ActionButton, Field, Panel, inputClass, kes } from '../ui';

const UNIT_CHARGE_COLUMNS: Array<{ kind: RecurringCharge['kind']; label: string }> = [
  { kind: 'service_charge', label: 'Service charge' },
  { kind: 'garbage', label: 'Garbage' },
  { kind: 'security', label: 'Security' },
  { kind: 'parking', label: 'Parking' },
];

type UnitDraft = { accountRef: string; charges: Record<string, string> };

const draftFor = (property: Property): UnitDraft => ({
  accountRef: property.accountRef ?? '',
  charges: Object.fromEntries(UNIT_CHARGE_COLUMNS.map(({ kind }) => [kind, String((property.recurringCharges ?? []).find((c) => c.kind === kind)?.amount ?? '')])),
});

/** Late fees, SMS, automatic Paybill matching, water rates, and per-unit charges & account numbers. */
export default function BillingSetup({
  profile,
  properties,
  buildings,
  propertyName,
  onChanged,
  onOpenSettings,
}: {
  profile: UserProfile;
  properties: Property[];
  buildings: Building[];
  propertyName: (id: string) => string;
  onChanged: () => void;
  onOpenSettings?: () => void;
}) {
  const queryClient = useQueryClient();
  const { data: mpesa } = useQuery({ queryKey: ['me', 'mpesa-stk'], queryFn: getMyMpesaStk });
  const [policy, setPolicy] = useState({
    lateFeeType: profile.lateFeeType ?? 'none',
    lateFeeValue: String(profile.lateFeeValue ?? '0'),
    lateFeeGraceDays: String(profile.lateFeeGraceDays ?? 5),
    smsNotificationsEnabled: profile.smsNotificationsEnabled !== false,
  });
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [enabling, setEnabling] = useState(false);
  const [rates, setRates] = useState<Record<string, string>>({});
  const [drafts, setDrafts] = useState<Record<string, UnitDraft>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [savingAllUnits, setSavingAllUnits] = useState(false);

  const units = useMemo(
    () => properties.filter((p) => p.type !== 'bnb').sort((a, b) => propertyName(a.id).localeCompare(propertyName(b.id), undefined, { numeric: true })),
    [properties],
  );

  useEffect(() => {
    setRates(Object.fromEntries(buildings.map((b) => [b.id, b.waterRatePerUnit != null ? String(Number(b.waterRatePerUnit)) : ''])));
  }, [buildings]);
  useEffect(() => {
    setDrafts(Object.fromEntries(units.map((p) => [p.id, draftFor(p)])));
  }, [units]);

  const savePolicy = async () => {
    setSavingPolicy(true);
    try {
      await updateBillingSettings({
        lateFeeType: policy.lateFeeType,
        lateFeeValue: Number(policy.lateFeeValue) || 0,
        lateFeeGraceDays: Number(policy.lateFeeGraceDays) || 0,
        smsNotificationsEnabled: policy.smsNotificationsEnabled,
      });
      toast.success('Billing rules saved.');
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setSavingPolicy(false);
    }
  };

  const enableMatching = async () => {
    setEnabling(true);
    try {
      const result = await enablePaybillMatching();
      toast.success(`Automatic matching is on for ${result.shortcode}. Payments will appear in the Paybill inbox.`);
      await queryClient.invalidateQueries({ queryKey: ['me', 'mpesa-stk'] });
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setEnabling(false);
    }
  };

  const saveRate = async (building: Building) => {
    try {
      await updateBuildingBilling(building.id, rates[building.id] === '' ? null : Number(rates[building.id]));
      toast.success(`Water rate saved for ${building.name}.`);
      onChanged();
    } catch (error) {
      toast.error((error as Error).message);
    }
  };

  const saveUnit = async (property: Property) => {
    const draft = drafts[property.id];
    if (!draft) return;
    const kept = (property.recurringCharges ?? []).filter((c) => !UNIT_CHARGE_COLUMNS.some((col) => col.kind === c.kind));
    const recurringCharges: RecurringCharge[] = [
      ...kept,
      ...UNIT_CHARGE_COLUMNS.filter(({ kind }) => Number(draft.charges[kind]) > 0).map(({ kind }) => ({ kind, amount: Number(draft.charges[kind]) })),
    ];
    setSavingId(property.id);
    try {
      await updatePropertyBilling(property.id, { recurringCharges, accountRef: draft.accountRef.trim() || null });
      toast.success(`${propertyName(property.id)} updated. Changes apply from the next invoice.`);
      onChanged();
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setSavingId(null);
    }
  };

  const saveAllUnits = async () => {
    if (duplicateRefs.size > 0) {
      toast.error('Resolve duplicate account numbers before saving all units.');
      return;
    }
    setSavingAllUnits(true);
    try {
      let updatedCount = 0;
      for (const property of units) {
        const draft = drafts[property.id];
        if (!draft) continue;
        const kept = (property.recurringCharges ?? []).filter((c) => !UNIT_CHARGE_COLUMNS.some((col) => col.kind === c.kind));
        const recurringCharges: RecurringCharge[] = [
          ...kept,
          ...UNIT_CHARGE_COLUMNS.filter(({ kind }) => Number(draft.charges[kind]) > 0).map(({ kind }) => ({ kind, amount: Number(draft.charges[kind]) })),
        ];
        await updatePropertyBilling(property.id, { recurringCharges, accountRef: draft.accountRef.trim() || null });
        updatedCount += 1;
      }
      toast.success(`Saved billing rules for ${updatedCount} ${updatedCount === 1 ? 'unit' : 'units'}.`);
      onChanged();
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setSavingAllUnits(false);
    }
  };

  const duplicateRefs = useMemo(() => {
    const seen = new Map<string, number>();
    for (const draft of Object.values(drafts)) {
      const ref = normalizeAccountRef(draft.accountRef);
      if (ref) seen.set(ref, (seen.get(ref) ?? 0) + 1);
    }
    return new Set([...seen].filter(([, n]) => n > 1).map(([ref]) => ref));
  }, [drafts]);

  return (
    <div className="space-y-6">
      <Panel title="Automatic Paybill matching">
        <div className="space-y-3 px-5 py-4 text-sm text-[#5D5A73] dark:text-slate-300">
          <p>
            Tenants pay your Paybill or Till from their own M-Pesa menu, using their unit’s account number. MyBoma receives each payment from Safaricom,
            finds the unit, and clears the invoice. Part payments reduce the balance; overpayments prepay next month.
          </p>
          {!mpesa?.configured ? (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
              Optional: add your own M-Pesa Daraja API keys in{' '}
              {onOpenSettings ? (
                <button type="button" onClick={onOpenSettings} className="font-semibold underline underline-offset-2">
                  Settings → Rent collection
                </button>
              ) : (
                <strong>Settings → Rent collection</strong>
              )}{' '}
              if you want automatic Paybill matching. Standard direct M-Pesa / Bank / Cash payments work without Daraja keys.
            </p>
          ) : mpesa.paybillMatchingSince ? (
            <p className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="h-4 w-4" /> On for shortcode {mpesa.shortcode} since {new Date(mpesa.paybillMatchingSince).toLocaleDateString('en-KE')}.
              <button type="button" className="underline" onClick={enableMatching} disabled={enabling}>Re-register</button>
            </p>
          ) : (
            <ActionButton size="sm" icon={<Zap className="h-3.5 w-3.5" />} loading={enabling} onClick={enableMatching}>
              Turn on for {mpesa.shortcode}
            </ActionButton>
          )}
        </div>
      </Panel>

      <Panel title="Late fees & reminders" action={<ActionButton size="sm" icon={<Save className="h-3.5 w-3.5" />} loading={savingPolicy} onClick={savePolicy}>Save</ActionButton>}>
        <div className="grid gap-4 px-5 py-4 sm:grid-cols-3">
          <Field label="Late fee">
            <select className={inputClass} value={policy.lateFeeType} onChange={(e) => setPolicy({ ...policy, lateFeeType: e.target.value as typeof policy.lateFeeType })}>
              <option value="none">No late fee</option>
              <option value="flat">Fixed amount (KSh)</option>
              <option value="percent">Percent of unpaid balance</option>
            </select>
          </Field>
          <Field label={policy.lateFeeType === 'percent' ? 'Percent' : 'Amount (KSh)'}>
            <input className={inputClass} type="number" inputMode="decimal" disabled={policy.lateFeeType === 'none'} value={policy.lateFeeValue} onChange={(e) => setPolicy({ ...policy, lateFeeValue: e.target.value })} />
          </Field>
          <Field label="Grace period (days)" hint="Charged once, this many days after the due date.">
            <input className={inputClass} type="number" inputMode="numeric" disabled={policy.lateFeeType === 'none'} value={policy.lateFeeGraceDays} onChange={(e) => setPolicy({ ...policy, lateFeeGraceDays: e.target.value })} />
          </Field>
          <label className="flex items-center gap-2.5 text-sm text-zinc-800 dark:text-zinc-200 sm:col-span-3">
            <input type="checkbox" className="h-4 w-4 accent-violet-700" checked={policy.smsNotificationsEnabled} onChange={(e) => setPolicy({ ...policy, smsNotificationsEnabled: e.target.checked })} />
            Also send rent reminders and receipts to tenants by SMS
          </label>
        </div>
      </Panel>

      {buildings.length > 0 && (
        <Panel title="Water rates">
          <ul className="divide-y divide-[#221844]/[0.06] dark:divide-white/[0.06]">
            {buildings.map((building) => (
              <li key={building.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
                <span className="text-sm font-medium text-[#161426] dark:text-white">{building.name}</span>
                <div className="flex items-center gap-2">
                  <input
                    className={`${inputClass} h-9 w-36`}
                    type="number"
                    inputMode="decimal"
                    placeholder="KSh per unit"
                    value={rates[building.id] ?? ''}
                    onChange={(e) => setRates({ ...rates, [building.id]: e.target.value })}
                    aria-label={`Water rate for ${building.name}`}
                  />
                  <ActionButton size="sm" variant="secondary" onClick={() => saveRate(building)}>Save</ActionButton>
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <Panel
        title="Unit account numbers & monthly charges"
        action={
          units.length > 1 ? (
            <ActionButton size="sm" icon={<Save className="h-3.5 w-3.5" />} loading={savingAllUnits} disabled={duplicateRefs.size > 0} onClick={saveAllUnits}>
              Save all
            </ActionButton>
          ) : undefined
        }
      >
        <p className="border-b border-[#221844]/[0.07] px-5 py-3 text-xs text-[#5D5A73] dark:border-white/[0.07] dark:text-slate-400">
          The account number is what tenants type on your Paybill (defaults to the unit number). Charges are added to every monthly invoice.
        </p>
        {/* Mobile stacked cards */}
        <ul className="divide-y divide-[#221844]/[0.06] dark:divide-white/[0.06] sm:hidden">
          {units.map((property) => {
            const draft = drafts[property.id] ?? draftFor(property);
            const duplicate = duplicateRefs.has(normalizeAccountRef(draft.accountRef));
            return (
              <li key={property.id} className="space-y-3 px-4 py-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-[#161426] dark:text-white">{propertyName(property.id)}</p>
                    <p className="text-xs text-[#5D5A73] dark:text-slate-400">Rent {kes(property.price)}</p>
                  </div>
                  <ActionButton size="sm" variant="secondary" loading={savingId === property.id} disabled={duplicate || savingAllUnits} onClick={() => saveUnit(property)}>
                    Save
                  </ActionButton>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <label className="space-y-1 text-[11px] font-medium text-[#5D5A73] dark:text-slate-400">
                    <span>Account no.</span>
                    <input
                      className={`${inputClass} h-9 w-full uppercase ${duplicate ? 'border-rose-400' : ''}`}
                      value={draft.accountRef}
                      placeholder={property.unitNumber || '—'}
                      maxLength={20}
                      onChange={(e) => setDrafts({ ...drafts, [property.id]: { ...draft, accountRef: e.target.value } })}
                    />
                  </label>
                  {UNIT_CHARGE_COLUMNS.map((col) => (
                    <label key={col.kind} className="space-y-1 text-[11px] font-medium text-[#5D5A73] dark:text-slate-400">
                      <span>{col.label}</span>
                      <input
                        className={`${inputClass} h-9 w-full`}
                        type="number"
                        inputMode="decimal"
                        placeholder="0"
                        value={draft.charges[col.kind] ?? ''}
                        onChange={(e) => setDrafts({ ...drafts, [property.id]: { ...draft, charges: { ...draft.charges, [col.kind]: e.target.value } } })}
                      />
                    </label>
                  ))}
                </div>
              </li>
            );
          })}
        </ul>
        {/* Desktop table */}
        <div className="hidden overflow-x-auto sm:block">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="text-left text-xs text-[#5D5A73] dark:text-slate-400">
              <tr>
                <th className="px-5 py-2.5 font-medium">Unit</th>
                <th className="px-2 py-2.5 font-medium">Account no.</th>
                {UNIT_CHARGE_COLUMNS.map((col) => <th key={col.kind} className="px-2 py-2.5 font-medium">{col.label}</th>)}
                <th className="px-5 py-2.5" />
              </tr>
            </thead>
            <tbody className="divide-y divide-[#221844]/[0.06] dark:divide-white/[0.06]">
              {units.map((property) => {
                const draft = drafts[property.id] ?? draftFor(property);
                const duplicate = duplicateRefs.has(normalizeAccountRef(draft.accountRef));
                return (
                  <tr key={property.id}>
                    <td className="px-5 py-2">
                      <p className="font-medium text-[#161426] dark:text-white">{propertyName(property.id)}</p>
                      <p className="text-xs text-[#5D5A73] dark:text-slate-400">Rent {kes(property.price)}</p>
                    </td>
                    <td className="px-2 py-2">
                      <input
                        className={`${inputClass} h-9 w-28 uppercase ${duplicate ? 'border-rose-400' : ''}`}
                        value={draft.accountRef}
                        placeholder={property.unitNumber || '—'}
                        maxLength={20}
                        onChange={(e) => setDrafts({ ...drafts, [property.id]: { ...draft, accountRef: e.target.value } })}
                        aria-label={`Paybill account number for ${propertyName(property.id)}`}
                        title={duplicate ? 'Another unit uses this account number' : undefined}
                      />
                    </td>
                    {UNIT_CHARGE_COLUMNS.map((col) => (
                      <td key={col.kind} className="px-2 py-2">
                        <input
                          className={`${inputClass} h-9 w-24`}
                          type="number"
                          inputMode="decimal"
                          placeholder="0"
                          value={draft.charges[col.kind] ?? ''}
                          onChange={(e) => setDrafts({ ...drafts, [property.id]: { ...draft, charges: { ...draft.charges, [col.kind]: e.target.value } } })}
                          aria-label={`${col.label} for ${propertyName(property.id)}`}
                        />
                      </td>
                    ))}
                    <td className="px-5 py-2 text-right">
                      <ActionButton size="sm" variant="secondary" loading={savingId === property.id} disabled={duplicate} onClick={() => saveUnit(property)}>Save</ActionButton>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}
