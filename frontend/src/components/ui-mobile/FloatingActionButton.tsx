import type { ButtonHTMLAttributes } from 'react';
import { Plus } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * The phone "+" button. Sits above the bottom tab bar (60px + home indicator) at the
 * bottom right and is hidden from `sm` up, where pages show their own buttons. No blur
 * and no animated layout, so it never makes scrolling stutter.
 */
export function FloatingActionButton({ className, children, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={cn(
        'fixed right-4 bottom-[calc(60px+env(safe-area-inset-bottom)+16px)] z-30 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#5B21B6] text-white shadow-[0_8px_24px_rgba(91,33,182,0.38)] transition-transform duration-150 active:scale-95 sm:hidden dark:bg-violet-600',
        className,
      )}
      {...props}
    >
      {children ?? <Plus className="h-6 w-6" strokeWidth={2.5} />}
    </button>
  );
}
