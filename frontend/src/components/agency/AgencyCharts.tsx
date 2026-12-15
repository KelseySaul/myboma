import { useState } from 'react';
import { Building2, Home, MapPin } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { AgencyPortfolioLandlord, AgencyPortfolioPlace } from '../../lib/api';
import { formatCurrencyCompact } from '../../lib/formatters';
import { AGENCY_CARD, kes } from './AgencyParts';

/*
 * Small SVG charts for the agency portfolio. One categorical order everywhere (violet, teal,
 * amber; checked for colour-blind separation on the light and dark card surfaces), rose only
 * for arrears, and every value is also written out in text so nothing relies on colour alone.
 */

const SERIES = [
  { fill: 'fill-violet-600 dark:fill-violet-500', stroke: 'stroke-violet-600 dark:stroke-violet-500', dot: 'bg-violet-600 dark:bg-violet-500' },
  { fill: 'fill-teal-600', stroke: 'stroke-teal-600', dot: 'bg-teal-600' },
  { fill: 'fill-amber-600', stroke: 'stroke-amber-600', dot: 'bg-amber-600' },
];
const TRACK = 'stroke-zinc-100 dark:stroke-white/[0.07]';

const TYPE_LABELS: Record<string, string> = { residential: 'Residential', commercial: 'Commercial', bnb: 'Short stay' };

export function ChartCard({ title, subtitle, children, className }: { title: string; subtitle?: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn(AGENCY_CARD, 'flex min-w-0 flex-col p-4', className)}>
      <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">{title}</h3>
      {subtitle && <p className="mt-0.5 text-xs text-zinc-500 dark:text-slate-400">{subtitle}</p>}
      <div className="mt-3 min-w-0 flex-1">{children}</div>
    </section>
  );
}

function LegendItem({ dot, label, value, onHover }: { dot: string; label: string; value: string; onHover?: (on: boolean) => void }) {
  return (
    <li className="flex min-w-0 items-center gap-2 text-xs" onMouseEnter={onHover && (() => onHover(true))} onMouseLeave={onHover && (() => onHover(false))}>
      <span className={cn('h-2.5 w-2.5 shrink-0 rounded-[3px]', dot)} aria-hidden />
      <span className="min-w-0 flex-1 truncate text-zinc-600 dark:text-slate-300">{label}</span>
      <span className="shrink-0 font-semibold tabular-nums text-zinc-900 dark:text-white">{value}</span>
    </li>
  );
}

const R = 42;
const CIRC = 2 * Math.PI * R;

/** Occupied share of all units as a ring with the percentage in the middle. */
export function OccupancyRing({ occupied, units }: { occupied: number; units: number }) {
  const pct = units > 0 ? Math.round((occupied / units) * 100) : 0;
  const len = units > 0 ? (occupied / units) * CIRC : 0;
  return (
    <div className="flex items-center gap-4">
      <svg viewBox="0 0 100 100" className="h-28 w-28 shrink-0 -rotate-90" role="img" aria-label={`${pct}% of units occupied`}>
        <circle cx="50" cy="50" r={R} fill="none" strokeWidth="11" className={TRACK} />
        {len > 0 && (
          <circle
            cx="50"
            cy="50"
            r={R}
            fill="none"
            strokeWidth="11"
            strokeLinecap="round"
            strokeDasharray={`${len} ${CIRC}`}
            className={cn(SERIES[0].stroke, 'transition-[stroke-dasharray] duration-500')}
          />
        )}
        <text x="50" y="50" transform="rotate(90 50 50)" textAnchor="middle" dominantBaseline="central" className="fill-zinc-950 text-[19px] font-bold dark:fill-white">
          {pct}%
        </text>
      </svg>
      <ul className="min-w-0 flex-1 space-y-2">
        <LegendItem dot={SERIES[0].dot} label="Occupied" value={String(occupied)} />
        <LegendItem dot="bg-zinc-200 dark:bg-white/[0.12]" label="Vacant" value={String(Math.max(0, units - occupied))} />
        <li className="border-t border-zinc-100 pt-2 text-xs text-zinc-500 dark:border-white/[0.06] dark:text-slate-400">
          {units} {units === 1 ? 'unit' : 'units'} in total
        </li>
      </ul>
    </div>
  );
}

/** Units by property type as a donut; hovering a slice or legend row shows it in the middle. */
export function UnitMixDonut({ data }: { data: Array<{ type: string; units: number }> }) {
  const [active, setActive] = useState<number | null>(null);
  const total = data.reduce((sum, d) => sum + d.units, 0);
  if (total === 0) return <p className="py-6 text-center text-xs text-zinc-500">No units yet.</p>;

  const gap = data.length > 1 ? 2 : 0;
  let offset = 0;
  const slices = data.slice(0, SERIES.length).map((d, i) => {
    const len = (d.units / total) * CIRC;
    const slice = { ...d, i, dash: `${Math.max(0, len - gap)} ${CIRC}`, offset: -offset };
    offset += len;
    return slice;
  });
  const shown = active === null ? null : slices[active];

  return (
    <div className="flex items-center gap-4">
      <svg viewBox="0 0 100 100" className="h-28 w-28 shrink-0" role="img" aria-label={slices.map((s) => `${TYPE_LABELS[s.type] ?? s.type}: ${s.units}`).join(', ')}>
        <g transform="rotate(-90 50 50)">
          {slices.map((s) => (
            <circle
              key={s.type}
              cx="50"
              cy="50"
              r={R}
              fill="none"
              strokeWidth={active === s.i ? 14 : 11}
              strokeDasharray={s.dash}
              strokeDashoffset={s.offset}
              className={cn(SERIES[s.i].stroke, 'cursor-pointer transition-[stroke-width] duration-150', active !== null && active !== s.i && 'opacity-40')}
              onMouseEnter={() => setActive(s.i)}
              onMouseLeave={() => setActive(null)}
              onClick={() => setActive(active === s.i ? null : s.i)}
            />
          ))}
        </g>
        <text x="50" y="46" textAnchor="middle" dominantBaseline="central" className="fill-zinc-950 text-[17px] font-bold dark:fill-white">
          {shown ? shown.units : total}
        </text>
        <text x="50" y="62" textAnchor="middle" dominantBaseline="central" className="fill-zinc-500 text-[8px] font-medium dark:fill-slate-400">
          {shown ? TYPE_LABELS[shown.type] ?? shown.type : 'units'}
        </text>
      </svg>
      <ul className="min-w-0 flex-1 space-y-2">
        {slices.map((s) => (
          <LegendItem
            key={s.type}
            dot={SERIES[s.i].dot}
            label={TYPE_LABELS[s.type] ?? s.type}
            value={`${s.units} · ${Math.round((s.units / total) * 100)}%`}
            onHover={(on) => setActive(on ? s.i : null)}
          />
        ))}
      </ul>
    </div>
  );
}

const shortMonth = (month: string) => {
  const [year, mon] = month.split('-').map(Number);
  return new Date(year, mon - 1, 1).toLocaleDateString('en-KE', { month: 'short' });
};

/** Rent billed vs collected per month as paired bars, with a tooltip per month. */
export function CollectionTrend({ data }: { data: Array<{ month: string; billed: number; collected: number }> }) {
  const [active, setActive] = useState<number | null>(null);
  const max = Math.max(1, ...data.map((d) => Math.max(d.billed, d.collected)));
  const W = 300;
  const H = 140;
  const top = 8;
  const base = H - 20;
  // Left gutter keeps the axis labels clear of the first month's bars.
  const left = 40;
  const slot = (W - left) / Math.max(1, data.length);
  const bar = Math.min(14, slot / 3.2);
  const y = (v: number) => base - (v / max) * (base - top);
  const shown = active === null ? null : data[active];
  const grid = [0.5, 1].map((f) => ({ f, y: y(max * f) }));

  return (
    <div className="space-y-2">
      <ul className="flex flex-wrap gap-x-4 gap-y-1">
        <li className="flex items-center gap-1.5 text-xs text-zinc-600 dark:text-slate-300">
          <span className={cn('h-2.5 w-2.5 rounded-[3px]', SERIES[1].dot)} aria-hidden /> Billed
        </li>
        <li className="flex items-center gap-1.5 text-xs text-zinc-600 dark:text-slate-300">
          <span className={cn('h-2.5 w-2.5 rounded-[3px]', SERIES[0].dot)} aria-hidden /> Collected
        </li>
      </ul>
      <div className="relative">
        <svg viewBox={`0 0 ${W} ${H}`} className="h-40 w-full" role="img" aria-label="Rent billed and collected by month" onMouseLeave={() => setActive(null)}>
          {grid.map((g) => (
            <g key={g.f}>
              <line x1={left} x2={W} y1={g.y} y2={g.y} className="stroke-zinc-100 dark:stroke-white/[0.06]" strokeDasharray="3 3" />
              <text x={left - 4} y={g.y} textAnchor="end" dominantBaseline="central" className="fill-zinc-400 text-[8px] dark:fill-slate-500">
                {formatCurrencyCompact(max * g.f)}
              </text>
            </g>
          ))}
          <line x1={left} x2={W} y1={base} y2={base} className="stroke-zinc-200 dark:stroke-white/[0.1]" />
          {data.map((d, i) => {
            const cx = left + slot * i + slot / 2;
            const bars = [
              { v: d.billed, x: cx - bar - 1, cls: SERIES[1].fill },
              { v: d.collected, x: cx + 1, cls: SERIES[0].fill },
            ];
            return (
              <g key={d.month} onMouseEnter={() => setActive(i)} onClick={() => setActive(active === i ? null : i)} className="cursor-pointer">
                <rect x={left + slot * i} y={top} width={slot} height={base - top} className={active === i ? 'fill-zinc-100/70 dark:fill-white/[0.04]' : 'fill-transparent'} />
                {bars.map((b, j) => {
                  const h = Math.max(b.v > 0 ? 2 : 0, base - y(b.v));
                  return <path key={j} d={roundedTop(b.x, base - h, bar, h)} className={b.cls} />;
                })}
                <text x={cx} y={H - 6} textAnchor="middle" className={cn('text-[9px]', active === i ? 'fill-zinc-900 font-semibold dark:fill-white' : 'fill-zinc-500 dark:fill-slate-400')}>
                  {shortMonth(d.month)}
                </text>
              </g>
            );
          })}
        </svg>
        {shown && active !== null && (
          <div
            className="pointer-events-none absolute top-0 z-10 w-40 -translate-x-1/2 rounded-xl border border-zinc-200 bg-white p-2.5 text-xs shadow-lg dark:border-white/[0.1] dark:bg-[#1F202D]"
            style={{ left: `${Math.min(80, Math.max(20, ((left + slot * (active + 0.5)) / W) * 100))}%` }}
          >
            <p className="font-semibold text-zinc-950 dark:text-white">{new Date(`${shown.month}-01T00:00:00`).toLocaleDateString('en-KE', { month: 'long', year: 'numeric' })}</p>
            <p className="mt-1 flex justify-between gap-2 text-zinc-600 dark:text-slate-300">Billed <span className="font-semibold tabular-nums text-zinc-900 dark:text-white">{kes(shown.billed)}</span></p>
            <p className="flex justify-between gap-2 text-zinc-600 dark:text-slate-300">Collected <span className="font-semibold tabular-nums text-zinc-900 dark:text-white">{kes(shown.collected)}</span></p>
            {shown.billed > 0 && (
              <p className="mt-1 text-[11px] text-zinc-500 dark:text-slate-400">{Math.round((shown.collected / shown.billed) * 100)}% collected</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** A bar with 4px rounded top corners sitting on the baseline. */
function roundedTop(x: number, y: number, w: number, h: number) {
  if (h <= 0) return '';
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
}

/** This month's collections per landlord as horizontal bars, arrears written beside them. */
export function LandlordCollections({ landlords, limit = 6 }: { landlords: AgencyPortfolioLandlord[]; limit?: number }) {
  const rows = [...landlords].sort((a, b) => b.collected - a.collected || b.arrears - a.arrears).slice(0, limit);
  const max = Math.max(1, ...rows.map((r) => Math.max(r.collected, r.arrears)));
  if (rows.length === 0) return <p className="py-6 text-center text-xs text-zinc-500">No landlords yet.</p>;
  return (
    <ul className="space-y-3">
      {rows.map((r) => (
        <li key={r.uid} className="min-w-0" title={`${r.isAgency ? 'Your own units' : r.name}: ${kes(r.collected)} collected, ${kes(r.arrears)} in arrears`}>
          <div className="flex items-baseline justify-between gap-2 text-xs">
            <span className="min-w-0 truncate font-medium text-zinc-800 dark:text-slate-200">{r.isAgency ? 'Your own units' : r.name}</span>
            <span className="shrink-0 font-semibold tabular-nums text-zinc-900 dark:text-white">{formatCurrencyCompact(r.collected)}</span>
          </div>
          <div className="mt-1 space-y-[2px]">
            <div className="h-2 overflow-hidden rounded-full bg-zinc-100 dark:bg-white/[0.06]">
              <div className="h-full rounded-full bg-violet-600 transition-[width] duration-500 dark:bg-violet-500" style={{ width: `${(r.collected / max) * 100}%` }} />
            </div>
            {r.arrears > 0 && (
              <div className="flex items-center gap-2">
                <div className="h-1.5 flex-1 overflow-hidden rounded-full">
                  <div className="h-full rounded-full bg-rose-500" style={{ width: `${(r.arrears / max) * 100}%` }} />
                </div>
                <span className="shrink-0 text-[11px] font-medium tabular-nums text-rose-600 dark:text-rose-400">{formatCurrencyCompact(r.arrears)} owed</span>
              </div>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

/** How many places the portfolio shows before "Show all". */
const PLACES_PREVIEW = 6;

/**
 * Every building (and standalone unit) the agency manages, at a glance: owner, occupancy,
 * monthly rent and arrears. A row opens that landlord's detail.
 */
export function PropertiesAtAGlance({ places, onOpenLandlord }: { places: AgencyPortfolioPlace[]; onOpenLandlord: (landlordId: string) => void }) {
  const [showAll, setShowAll] = useState(false);
  if (places.length === 0) return null;
  const shown = showAll ? places : places.slice(0, PLACES_PREVIEW);
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-zinc-950 dark:text-white">
          Properties at a glance <span className="font-normal text-zinc-500 dark:text-slate-400">· {places.length}</span>
        </h2>
        {places.length > PLACES_PREVIEW && (
          <button type="button" onClick={() => setShowAll((v) => !v)} className="cursor-pointer text-xs font-medium text-violet-700 hover:underline dark:text-violet-300">
            {showAll ? 'Show fewer' : 'Show all'}
          </button>
        )}
      </div>
      <ul className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
        {shown.map((p) => {
          const pct = p.units > 0 ? Math.round((p.occupied / p.units) * 100) : 0;
          return (
            <li key={`${p.kind}-${p.id}`}>
              <button
                type="button"
                onClick={() => onOpenLandlord(p.landlordId)}
                className={cn(
                  AGENCY_CARD,
                  'group flex w-full min-w-0 cursor-pointer flex-col gap-2.5 p-3.5 text-left transition hover:border-violet-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/40 dark:hover:border-violet-500/40',
                )}
              >
                <div className="flex min-w-0 items-start gap-3">
                  <span
                    className={cn(
                      'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl',
                      p.kind === 'building' ? 'bg-violet-50 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300' : 'bg-teal-50 text-teal-700 dark:bg-teal-500/15 dark:text-teal-300',
                    )}
                  >
                    {p.kind === 'building' ? <Building2 className="h-4 w-4" /> : <Home className="h-4 w-4" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-zinc-950 dark:text-white">{p.name}</p>
                    <p className="flex min-w-0 items-center gap-1 truncate text-xs text-zinc-500 dark:text-slate-400">
                      <MapPin className="h-3 w-3 shrink-0" />
                      <span className="truncate">{p.location}</span>
                    </p>
                  </div>
                  <span className="shrink-0 rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] font-medium text-zinc-600 dark:bg-white/[0.06] dark:text-slate-300">
                    {p.isAgency ? 'Yours' : p.landlordName}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-zinc-100 dark:bg-white/[0.06]" aria-hidden>
                    <div className="h-full rounded-full bg-violet-600 dark:bg-violet-500" style={{ width: `${pct}%` }} />
                  </div>
                  <span className="shrink-0 text-[11px] font-medium tabular-nums text-zinc-600 dark:text-slate-300">
                    {p.occupied}/{p.units} occupied
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-zinc-500 dark:text-slate-400">
                    <span className="font-semibold tabular-nums text-zinc-900 dark:text-white">{formatCurrencyCompact(p.monthlyRent)}</span> / month
                  </span>
                  {p.arrears > 0 ? (
                    <span className="font-medium tabular-nums text-rose-600 dark:text-rose-400">{formatCurrencyCompact(p.arrears)} in arrears</span>
                  ) : (
                    <span className="font-medium text-emerald-700 dark:text-emerald-400">Up to date</span>
                  )}
                </div>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
