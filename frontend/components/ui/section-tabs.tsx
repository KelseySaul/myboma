import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface SectionTab<T extends string = string> {
  id: T;
  label: string;
  icon?: LucideIcon;
  /** Small count shown after the label. */
  count?: number;
}

/**
 * Underlined tabs that switch between views of one page, as in the carpooling
 * app. Use instead of a row of pill buttons.
 */
export function SectionTabs<T extends string>({
  tabs,
  value,
  onChange,
  className,
}: {
  tabs: SectionTab<T>[];
  value: T;
  onChange: (id: T) => void;
  className?: string;
}) {
  return (
    <nav
      aria-label="Section"
      className={cn(
        'flex gap-1 overflow-x-auto border-b border-zinc-200 [scrollbar-width:none] dark:border-white/[0.08]',
        className,
      )}
    >
      {tabs.map((tab) => {
        const active = tab.id === value;
        const Icon = tab.icon;
        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => onChange(tab.id)}
            aria-current={active ? 'page' : undefined}
            className={cn(
              '-mb-px inline-flex shrink-0 cursor-pointer items-center gap-1.5 border-b-2 px-3 py-2 text-sm font-medium transition-colors',
              active
                ? 'border-[#5B21B6] text-[#5B21B6] dark:border-violet-400 dark:text-violet-300'
                : 'border-transparent text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100',
            )}
          >
            {Icon && <Icon className="h-4 w-4" />}
            {tab.label}
            {tab.count !== undefined && (
              <span
                className={cn(
                  'min-w-5 rounded-full px-1.5 py-0.5 text-center text-[11px] font-semibold tabular-nums',
                  active
                    ? 'bg-violet-100 text-violet-800 dark:bg-violet-500/20 dark:text-violet-200'
                    : 'bg-zinc-100 text-zinc-600 dark:bg-white/[0.08] dark:text-zinc-300',
                )}
              >
                {tab.count}
              </span>
            )}
          </button>
        );
      })}
    </nav>
  );
}
