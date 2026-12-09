import type { LucideIcon } from 'lucide-react';

import { cn } from '@/lib/utils';

/**
 * Solid colour per meaning, as in iOS/Android settings. Pick by what the icon
 * stands for, not by page or role, so the same idea looks the same everywhere.
 */
export const TILE_TONES = {
  brand: 'bg-[#5B21B6]',
  properties: 'bg-sky-500',
  commercial: 'bg-cyan-600',
  stays: 'bg-orange-500',
  tenants: 'bg-indigo-500',
  caretakers: 'bg-teal-500',
  invites: 'bg-blue-500',
  payments: 'bg-emerald-500',
  maintenance: 'bg-amber-500',
  notifications: 'bg-red-500',
  reports: 'bg-cyan-600',
  meters: 'bg-lime-600',
  saved: 'bg-blue-500',
  liked: 'bg-pink-500',
  revenue: 'bg-green-600',
  plans: 'bg-purple-500',
  platforms: 'bg-fuchsia-500',
  audit: 'bg-stone-500',
  settings: 'bg-slate-600',
  help: 'bg-amber-500',
  danger: 'bg-red-500',
  neutral: 'bg-slate-400',
} as const;

export type TileTone = keyof typeof TILE_TONES;

const SIZES = {
  sm: { box: 'h-7 w-7 rounded-md', icon: 'h-4 w-4' },
  md: { box: 'h-8 w-8 rounded-lg', icon: 'h-[18px] w-[18px]' },
  lg: { box: 'h-10 w-10 rounded-xl', icon: 'h-5 w-5' },
} as const;

/** A white icon on a solid rounded square. */
export function IconTile({
  icon: Icon,
  tone = 'neutral',
  size = 'md',
  className,
}: {
  icon: LucideIcon;
  tone?: TileTone;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        'flex shrink-0 items-center justify-center text-white shadow-sm',
        SIZES[size].box,
        TILE_TONES[tone],
        className,
      )}
    >
      <Icon className={SIZES[size].icon} />
    </span>
  );
}
