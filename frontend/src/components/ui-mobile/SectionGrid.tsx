import type { LucideIcon } from 'lucide-react';
import { Lock } from 'lucide-react';
import { IconTile, type TileTone } from '@/components/ui/icon-tile';
import { cn } from '@/lib/utils';

export interface GridSection<T extends string = string> {
  id: T;
  label: string;
  icon: LucideIcon;
  tone: TileTone;
  /** Shows a small lock: the section opens to an upgrade hint on this plan. */
  locked?: boolean;
}

/**
 * Phone replacement for a sideways-scrolling tab strip: every section of a page as a compact
 * icon shortcut in one panel, all visible at once, so none hide off the edge of the screen.
 * Four per row; a short last row is centred. The open one sits in a soft brand-coloured pill.
 */
export function SectionGrid<T extends string>({
  sections,
  value,
  onChange,
  className,
}: {
  sections: GridSection<T>[];
  value: T;
  onChange: (id: T) => void;
  className?: string;
}) {
  return (
    <nav
      aria-label="Sections"
      className={cn(
        'flex flex-wrap justify-center gap-y-0.5 rounded-2xl border border-zinc-200/80 bg-white p-1.5 dark:border-white/[0.08] dark:bg-[#181922]',
        className,
      )}
    >
      {sections.map((section) => {
        const active = section.id === value;
        return (
          <button
            key={section.id}
            type="button"
            onClick={() => onChange(section.id)}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'relative flex w-1/4 min-w-0 cursor-pointer flex-col items-center gap-1 rounded-xl px-0.5 py-1.5 text-center transition-colors active:scale-[0.96]',
              active ? 'bg-violet-50 dark:bg-violet-500/15' : 'hover:bg-zinc-50 dark:hover:bg-white/[0.04]',
            )}
          >
            <IconTile icon={section.icon} tone={section.tone} size="sm" />
            <span
              className={cn(
                'line-clamp-2 min-h-[2lh] text-[10.5px] leading-[1.2]',
                active ? 'font-semibold text-[#5B21B6] dark:text-violet-300' : 'font-medium text-zinc-600 dark:text-zinc-400',
              )}
            >
              {section.label}
            </span>
            {section.locked && (
              <Lock aria-label="Upgrade to unlock" className="absolute right-1.5 top-1 h-2.5 w-2.5 text-zinc-400" />
            )}
          </button>
        );
      })}
    </nav>
  );
}
