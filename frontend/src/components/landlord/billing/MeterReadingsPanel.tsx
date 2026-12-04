import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Droplets, Save } from 'lucide-react';
import { toast } from 'sonner';
import { meterCharge } from '../../../../../shared/billing';
import { listMeterReadings, submitMeterReadings } from '../../../lib/api';
import type { Building, Property } from '../types';
import { ActionButton, EmptyBlock, Panel, inputClass, kes, shortDate } from '../ui';

type Utility = 'water' | 'electricity';

/**
 * Month-end meter run: one row per let unit, previous reading pre-filled from the last
 * entry. Saving bills each unit's consumption onto its tenant's open invoice.
 */
export default function MeterReadingsPanel({
  properties,
  buildings,
  accountIds,
  propertyName,
  tenantName,
  onChanged,
}: {
  properties: Property[];
  buildings: Building[];
  accountIds?: string[];
  propertyName: (id: string) => string;
  tenantName: (ref: string) => string;
  onChanged: () => void;
}) {
  const queryClient = useQueryClient();
  const key = ['landlord', 'meter-readings', accountIds?.join(',') ?? 'own'];
  const { data: history = [] } = useQuery({ queryKey: key, queryFn: () => listMeterReadings(accountIds) });
  const [utility, setUtility] = useState<Utility>('water');
  const [buildingId, setBuildingId] = useState<string>('all');
  const [rate, setRate] = useState('');
  const [entries, setEntries] = useState<Record<string, { current: string; previous: string }>>({});
  const [saving, setSaving] = useState(false);

  const units = useMemo(
    () =>
      properties
        .filter((p) => p.status === 'rented' && p.tenantId && p.type !== 'bnb')
        .filter((p) => buildingId === 'all' || p.buildingId === buildingId)
        .sort((a, b) => propertyName(a.id).localeCompare(propertyName(b.id), undefined, { numeric: true })),
    [properties, buildingId],
  );

  const lastReading = (propertyId: string) => history.find((r) => r.propertyId === propertyId && r.utility === utility);
  const buildingRate = (property: Property) => {
    const building = buildings.find((b) => b.id === property.buildingId);
    return utility === 'water' && building?.waterRatePerUnit ? Number(building.waterRatePerUnit) : undefined;
  };

  const preview = (property: Property) => {
    const entry = entries[property.id];
    if (!entry?.current) return null;
    const previous = entry.previous !== '' ? Number(entry.previous) : lastReading(property.id)?.currentReading;
    const unitRate = rate !== '' ? Number(rate) : buildingRate(property);
    if (previous === undefined || unitRate === undefined) return null;
    try {
      return meterCharge(previous, Number(entry.current), unitRate);
    } catch {
      return 'error' as const;
    }
  };

  const save = async () => {
    const readings = units
      .filter((p) => entries[p.id]?.current)
      .map((p) => ({
        propertyId: p.id,
        utility,
        currentReading: Number(entries[p.id].current),
        ...(entries[p.id].previous !== '' ? { previousReading: Number(entries[p.id].previous) } : {}),
        ...(rate !== '' ? { ratePerUnit: Number(rate) } : {}),
      }));
    if (readings.length === 0) {
      toast.info('Enter at least one current reading.');
      return;
    }
    setSaving(true);
    try {
      const { results } = await submitMeterReadings(readings);
      const ok = results.filter((r) => r.ok);
      const failed = results.filter((r) => !r.ok);
      const billed = ok.reduce((sum, r) => sum + (r.amount ?? 0), 0);
      if (ok.length) toast.success(`${ok.length} reading${ok.length === 1 ? '' : 's'} saved, ${kes(billed)} billed to tenants.`);
      for (const failure of failed) toast.error(`${propertyName(failure.propertyId)}: ${failure.error}`);
      setEntries(Object.fromEntries(failed.map((f) => [f.propertyId, entries[f.propertyId]])));
      await queryClient.invalidateQueries({ queryKey: key });
      onChanged();
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const setEntry = (id: string, field: 'current' | 'previous', value: string) =>
    setEntries((prev) => ({ ...prev, [id]: { current: prev[id]?.current ?? '', previous: prev[id]?.previous ?? '', [field]: value } }));

  return (
    <div className="space-y-6">
      <Panel
        title="Record meter readings"
        action={<ActionButton size="sm" icon={<Save className="h-3.5 w-3.5" />} loading={saving} onClick={save}>Save & bill</ActionButton>}
      >
        <div className="grid gap-3 border-b border-[#221844]/[0.07] px-4 py-3.5 dark:border-white/[0.07] sm:grid-cols-3 sm:px-5">
          <select className={`${inputClass} h-10`} value={utility} onChange={(e) => setUtility(e.target.value as Utility)} aria-label="Utility">
            <option value="water">Water</option>
            <option value="electricity">Electricity (sub-meter)</option>
          </select>
          <select className={`${inputClass} h-10`} value={buildingId} onChange={(e) => setBuildingId(e.target.value)} aria-label="Building">
            <option value="all">All buildings</option>
            {buildings.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
          <input
            className={`${inputClass} h-10`}
            type="number"
            inputMode="decimal"
            value={rate}
            onChange={(e) => setRate(e.target.value)}
            placeholder={utility === 'water' ? 'Rate per unit (blank = building rate)' : 'Rate per kWh (KES)'}
            aria-label="Rate per unit"
          />
        </div>
        {units.length === 0 ? (
          <EmptyBlock icon={<Droplets className="h-5 w-5" />} title="No let units" body="Readings are billed to tenants, so only occupied units are listed." />
        ) : (
          <>
            {/* Mobile stacked cards — eliminates 640px horizontal overflow on phones */}
            <ul className="divide-y divide-[#221844]/[0.06] dark:divide-white/[0.06] sm:hidden">
              {units.map((property) => {
                const last = lastReading(property.id);
                const result = preview(property);
                return (
                  <li key={property.id} className="space-y-2.5 px-4 py-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-[#161426] dark:text-white">{propertyName(property.id)}</p>
                        <p className="truncate text-xs text-[#5D5A73] dark:text-slate-400">
                          {tenantName(property.tenantId!)}{last ? ` · last ${shortDate(last.readingDate)}` : ''}
                        </p>
                      </div>
                      <div className="shrink-0 text-right text-xs font-semibold tabular-nums">
                        {result === 'error' ? (
                          <span className="text-rose-600">Below prev</span>
                        ) : result ? (
                          <span>{kes(result.amount)} <span className="font-normal text-[#5D5A73]">({result.units}u)</span></span>
                        ) : (
                          <span className="text-[#8A86A1]">—</span>
                        )}
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      <label className="space-y-1 text-[11px] font-medium text-[#5D5A73] dark:text-slate-400">
                        <span>Previous</span>
                        <input
                          className={`${inputClass} h-9 w-full`}
                          type="number"
                          inputMode="decimal"
                          value={entries[property.id]?.previous ?? ''}
                          placeholder={last ? String(last.currentReading) : 'Required'}
                          onChange={(e) => setEntry(property.id, 'previous', e.target.value)}
                          aria-label={`Previous reading for ${propertyName(property.id)}`}
                        />
                      </label>
                      <label className="space-y-1 text-[11px] font-medium text-[#5D5A73] dark:text-slate-400">
                        <span>Current</span>
                        <input
                          className={`${inputClass} h-9 w-full`}
                          type="number"
                          inputMode="decimal"
                          value={entries[property.id]?.current ?? ''}
                          onChange={(e) => setEntry(property.id, 'current', e.target.value)}
                          aria-label={`Current reading for ${propertyName(property.id)}`}
                        />
                      </label>
                    </div>
                  </li>
                );
              })}
            </ul>

            {/* Desktop table */}
            <div className="hidden overflow-x-auto sm:block">
              <table className="w-full min-w-[640px] text-sm">
                <thead className="text-left text-xs text-[#5D5A73] dark:text-slate-400">
                  <tr>
                    <th className="px-5 py-2.5 font-medium">Unit</th>
                    <th className="px-3 py-2.5 font-medium">Previous</th>
                    <th className="px-3 py-2.5 font-medium">Current</th>
                    <th className="px-5 py-2.5 text-right font-medium">Bill</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#221844]/[0.06] dark:divide-white/[0.06]">
                  {units.map((property) => {
                    const last = lastReading(property.id);
                    const result = preview(property);
                    return (
                      <tr key={property.id}>
                        <td className="px-5 py-2.5">
                          <p className="font-medium text-[#161426] dark:text-white">{propertyName(property.id)}</p>
                          <p className="text-xs text-[#5D5A73] dark:text-slate-400">{tenantName(property.tenantId!)}{last ? ` · last read ${shortDate(last.readingDate)}` : ''}</p>
                        </td>
                        <td className="px-3 py-2.5">
                          <input
                            className={`${inputClass} h-9 w-28`}
                            type="number"
                            inputMode="decimal"
                            value={entries[property.id]?.previous ?? ''}
                            placeholder={last ? String(last.currentReading) : 'Required'}
                            onChange={(e) => setEntry(property.id, 'previous', e.target.value)}
                            aria-label={`Previous reading for ${propertyName(property.id)}`}
                          />
                        </td>
                        <td className="px-3 py-2.5">
                          <input
                            className={`${inputClass} h-9 w-28`}
                            type="number"
                            inputMode="decimal"
                            value={entries[property.id]?.current ?? ''}
                            onChange={(e) => setEntry(property.id, 'current', e.target.value)}
                            aria-label={`Current reading for ${propertyName(property.id)}`}
                          />
                        </td>
                        <td className="px-5 py-2.5 text-right tabular-nums">
                          {result === 'error' ? (
                            <span className="text-xs text-rose-600">Below previous</span>
                          ) : result ? (
                            <span>{kes(result.amount)} <span className="text-xs text-[#5D5A73]">({result.units} u)</span></span>
                          ) : (
                            <span className="text-[#8A86A1]">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Panel>

      {history.length > 0 && (
        <Panel title="Recent readings">
          <ul className="divide-y divide-[#221844]/[0.06] dark:divide-white/[0.06]">
            {history.slice(0, 20).map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm sm:px-5">
                <div className="min-w-0">
                  <p className="truncate font-medium text-[#161426] dark:text-white">{propertyName(r.propertyId)}</p>
                  <p className="truncate text-xs capitalize text-[#5D5A73] dark:text-slate-400">
                    {r.utility} · {shortDate(r.readingDate)} · {r.previousReading} → {r.currentReading} ({r.units} units @ KES {r.ratePerUnit})
                  </p>
                </div>
                <span className="shrink-0 font-semibold tabular-nums">{kes(r.amount)}</span>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}
