import { ChevronLeft } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Phone-only bar above a page opened from the Menu (or a Settings section), with a
 * back button, so every page reached by drilling in has an obvious way back.
 */
export default function MobileBackBar({
  label,
  title,
  onBack,
  className,
}: {
  /** Where back goes, e.g. "Menu" or "Settings". */
  label: string;
  title?: string;
  onBack: () => void;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'sticky top-0 z-20 flex h-12 items-center gap-1 border-b border-zinc-200/80 bg-white/95 px-1.5 backdrop-blur-md dark:border-white/[0.08] dark:bg-[#181922]/95',
        className,
      )}
    >
      <button
        type="button"
        onClick={onBack}
        aria-label={`Back to ${label}`}
        className="flex h-10 shrink-0 cursor-pointer items-center gap-0.5 rounded-full pl-1.5 pr-3 text-sm font-semibold text-zinc-700 transition-colors active:bg-zinc-100 dark:text-zinc-200 dark:active:bg-white/[0.07]"
      >
        <ChevronLeft className="h-5 w-5" />
        {label}
      </button>
      {title && (
        // On phones the right of this bar is where the floating profile pill sits.
        <span className="hidden min-w-0 flex-1 truncate pr-3 text-right text-sm font-medium text-zinc-500 sm:block dark:text-zinc-400">{title}</span>
      )}
    </div>
  );
}

/**
 * Goes back one page: through browser history when the previous entry is an in-app page
 * (so the system back button and this one agree), otherwise straight to `fallback`.
 */
export function goBack(fallback: () => void) {
  if (typeof window.history.state?.mbTab === 'string' && window.history.length > 1 && window.history.state?.mbDepth > 0) {
    window.history.back();
  } else {
    fallback();
  }
}
