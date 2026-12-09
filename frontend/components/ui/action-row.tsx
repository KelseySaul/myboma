import type { LucideIcon } from 'lucide-react';
import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';

import { IconTile, type TileTone } from '@/components/ui/icon-tile';
import { cn } from '@/lib/utils';

/** A titled card of rows, as in iOS/Android system settings. */
export function ActionGroup({
  title,
  footer,
  className,
  children,
}: {
  title?: string;
  footer?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={cn('space-y-1.5', className)}>
      {title && (
        <h2 className="px-4 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
          {title}
        </h2>
      )}
      <div className="divide-y divide-zinc-100 overflow-hidden rounded-2xl border border-zinc-200/80 bg-white dark:divide-white/[0.06] dark:border-white/[0.08] dark:bg-[#1A1D21]">
        {children}
      </div>
      {footer && <p className="px-4 text-xs text-zinc-500 dark:text-zinc-400">{footer}</p>}
    </section>
  );
}

/**
 * A row that opens something or runs an action: the action's tile, a label,
 * an optional value and a chevron. Use for menus and quick actions instead of
 * a stack of buttons.
 */
export function ActionRow({
  icon,
  tone = 'neutral',
  label,
  description,
  value,
  destructive = false,
  onClick,
  disabled,
  className,
}: {
  icon: LucideIcon;
  tone?: TileTone;
  label: ReactNode;
  description?: ReactNode;
  /** Current value or count shown on the right, before the chevron. */
  value?: ReactNode;
  destructive?: boolean;
  onClick?: () => void;
  disabled?: boolean;
  className?: string;
}) {
  const body = (
    <>
      <IconTile icon={icon} tone={destructive ? 'danger' : tone} />
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            'block truncate text-sm font-medium',
            destructive ? 'text-red-600 dark:text-red-400' : 'text-zinc-900 dark:text-zinc-100',
          )}
        >
          {label}
        </span>
        {description && (
          <span className="block truncate text-xs text-zinc-500 dark:text-zinc-400">{description}</span>
        )}
      </span>
      {value !== undefined && (
        <span className="max-w-[45%] shrink truncate text-right text-sm text-zinc-500 dark:text-zinc-400">{value}</span>
      )}
    </>
  );
  const rowClass = cn('flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left', className);

  if (!onClick) return <div className={rowClass}>{body}</div>;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        rowClass,
        'cursor-pointer transition-colors hover:bg-zinc-50 active:bg-zinc-100 disabled:cursor-default disabled:opacity-60 dark:hover:bg-white/[0.04] dark:active:bg-white/[0.06]',
      )}
    >
      {body}
      {!destructive && <ChevronRight className="h-4 w-4 shrink-0 text-zinc-400" />}
    </button>
  );
}
