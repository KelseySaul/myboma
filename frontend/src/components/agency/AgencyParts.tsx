import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { IconTile, type TileTone } from '@/components/ui/icon-tile';
import { cn } from '@/lib/utils';
import { resolveMediaUrl } from '../../lib/fileUrl';
import { formatCurrencyFull } from '../../lib/formatters';
import { monthLabel, recentMonths } from './agencyQueries';

/** Card surface shared by every agency view. */
export const AGENCY_CARD = 'rounded-2xl border border-zinc-200/80 bg-white dark:border-white/[0.08] dark:bg-[#181922]';

export const kes = formatCurrencyFull;

export function LandlordAvatar({ name, avatarUrl, size = 'md' }: { name: string; avatarUrl?: string | null; size?: 'md' | 'lg' }) {
  const box = size === 'lg' ? 'h-12 w-12 text-base' : 'h-10 w-10 text-sm';
  return (
    <span
      className={cn(
        'flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-violet-100 font-semibold text-violet-800 dark:bg-violet-500/20 dark:text-violet-200',
        box,
      )}
    >
      {avatarUrl ? <img src={resolveMediaUrl(avatarUrl)} alt="" className="h-full w-full object-cover" /> : (name.trim().charAt(0) || '?').toUpperCase()}
    </span>
  );
}

/** One number in a summary strip. */
export function AgencyStat({
  icon,
  tone,
  label,
  value,
  hint,
  danger,
}: {
  icon: LucideIcon;
  tone: TileTone;
  label: string;
  value: string;
  hint?: string;
  danger?: boolean;
}) {
  return (
    <div className={cn(AGENCY_CARD, 'flex min-w-0 items-start gap-3 p-3.5 sm:p-4')}>
      <IconTile icon={icon} tone={tone} size="md" />
      <div className="min-w-0">
        <p className="truncate text-[11px] font-medium text-zinc-500 dark:text-slate-400">{label}</p>
        <p className={cn('truncate text-base font-semibold tabular-nums tracking-tight sm:text-lg', danger ? 'text-red-600 dark:text-red-400' : 'text-zinc-950 dark:text-white')}>
          {value}
        </p>
        {hint && <p className="truncate text-[11px] text-zinc-500 dark:text-slate-400">{hint}</p>}
      </div>
    </div>
  );
}

/** Small labelled figure inside a landlord card. */
export function MiniFigure({ label, value, tone }: { label: string; value: ReactNode; tone?: 'danger' | 'good' }) {
  return (
    <div className="min-w-0">
      <p className="truncate text-[10.5px] font-medium uppercase tracking-[0.04em] text-zinc-500 dark:text-slate-500">{label}</p>
      <p
        className={cn(
          'truncate text-[13px] font-semibold tabular-nums',
          tone === 'danger' ? 'text-red-600 dark:text-red-400' : tone === 'good' ? 'text-emerald-700 dark:text-emerald-400' : 'text-zinc-900 dark:text-slate-100',
        )}
      >
        {value}
      </p>
    </div>
  );
}

export function MonthSelect({ value, onChange, className }: { value: string; onChange: (month: string) => void; className?: string }) {
  return (
    <select
      aria-label="Statement month"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={cn(
        'h-9 cursor-pointer rounded-lg border border-zinc-200 bg-white px-2.5 text-sm font-medium text-zinc-900 shadow-2xs outline-none transition hover:border-violet-300 focus:border-violet-600 focus:ring-2 focus:ring-violet-600/15 dark:border-white/12 dark:bg-[#161722] dark:text-slate-200',
        className,
      )}
    >
      {recentMonths().map((month) => (
        <option key={month} value={month}>
          {monthLabel(month)}
        </option>
      ))}
    </select>
  );
}

export function AgencyLoading({ rows = 3 }: { rows?: number }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-busy="true">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className={cn(AGENCY_CARD, 'h-40 animate-pulse bg-zinc-50 dark:bg-white/[0.03]')} />
      ))}
    </div>
  );
}
