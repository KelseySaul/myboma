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
 * Phone replacement for a sideways-scrolling tab strip: every section of a page as an icon
 * shortcut, all visible at once, so none hide off the edge of the screen. The open one is
 * outlined in the brand colour.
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
    <nav aria-label="Sections" className={cn('grid grid-cols-4 gap-2', className)}>
      {sections.map((section) => {
        const active = section.id === value;
        return (
          <button
            key={section.id}
            type="button"
            onClick={() => onChange(section.id)}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'relative flex min-w-0 cursor-pointer flex-col items-center gap-1.5 rounded-2xl border px-1 pb-2 pt-2.5 text-center transition-colors active:scale-[0.97]',
              active
                ? 'border-[#5B21B6] bg-violet-50 dark:border-violet-400 dark:bg-violet-500/10'
                : 'border-zinc-200/80 bg-white dark:border-white/[0.08] dark:bg-[#181922]',
            )}
          >
            <IconTile icon={section.icon} tone={section.tone} size="sm" />
            <span
              className={cn(
                'line-clamp-2 text-[11px] font-medium leading-tight',
                active ? 'text-[#5B21B6] dark:text-violet-300' : 'text-zinc-700 dark:text-zinc-300',
              )}
            >
              {section.label}
            </span>
            {section.locked && (
              <Lock aria-label="Upgrade to unlock" className="absolute right-1.5 top-1.5 h-3 w-3 text-zinc-400" />
            )}
          </button>
        );
      })}
    </nav>
  );
}
