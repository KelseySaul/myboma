import { createContext, useContext, useRef, type PointerEvent, type ReactNode } from 'react';
import { Dialog as DialogPrimitive } from '@base-ui/react/dialog';
import { Check, ChevronRight } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { IconTile, type TileTone } from '@/components/ui/icon-tile';

/**
 * A sheet that slides up from the bottom of the screen: the phone home for menus, add
 * actions and filters. Built on the same Base UI dialog as `DialogContent`, so focus,
 * Escape and backdrop taps behave the same, but it stays a bottom sheet at every width
 * (capped and centred from `sm` up). Only transform and opacity animate, and nothing
 * fixed uses backdrop blur, so it stays smooth on low-end Android phones.
 */

interface SheetContextValue {
  /** Closes the sheet, then runs the action (focus is not pulled back to the trigger). */
  act: (action: () => void) => void;
}

const SheetContext = createContext<SheetContextValue | null>(null);

interface BottomSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  /** Pinned under the content, e.g. a Done button. */
  footer?: ReactNode;
  className?: string;
}

/** How far the sheet must be dragged down before letting go closes it. */
const DRAG_CLOSE_PX = 80;

export function BottomSheet({ open, onOpenChange, title, description, children, footer, className }: BottomSheetProps) {
  const popupRef = useRef<HTMLDivElement>(null);
  const skipFocusReturn = useRef(false);
  const drag = useRef<{ startY: number; dy: number; pointerId: number } | null>(null);

  // The action (often opening a dialog) waits until the sheet has finished sliding away:
  // opening a second modal mid-animation made both flicker as they fought over focus.
  const pendingAction = useRef<(() => void) | null>(null);
  const pendingTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const runPending = () => {
    clearTimeout(pendingTimer.current);
    const action = pendingAction.current;
    pendingAction.current = null;
    action?.();
  };
  const act = (action: () => void) => {
    skipFocusReturn.current = true;
    pendingAction.current = action;
    onOpenChange(false);
    // Fallback in case the close animation never reports completion.
    pendingTimer.current = setTimeout(runPending, 400);
  };

  // Drag the handle/header down to dismiss. The popup follows the finger with an inline
  // transform; on release it either slides out (then closes) or springs back.
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse') return;
    drag.current = { startY: event.clientY, dy: 0, pointerId: event.pointerId };
    event.currentTarget.setPointerCapture(event.pointerId);
    if (popupRef.current) popupRef.current.style.transition = 'none';
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current || drag.current.pointerId !== event.pointerId) return;
    drag.current.dy = Math.max(0, event.clientY - drag.current.startY);
    if (popupRef.current) popupRef.current.style.transform = `translate3d(0, ${drag.current.dy}px, 0)`;
  };
  const endDrag = () => {
    const popup = popupRef.current;
    const dy = drag.current?.dy ?? 0;
    drag.current = null;
    if (!popup) return;
    popup.style.transition = '';
    if (dy > DRAG_CLOSE_PX) {
      popup.style.transform = 'translate3d(0, 100%, 0)';
      onOpenChange(false);
    } else {
      popup.style.transform = '';
    }
  };

  return (
    <DialogPrimitive.Root
      open={open}
      onOpenChange={(next) => onOpenChange(next)}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen) runPending();
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Backdrop className="fixed inset-0 z-50 bg-zinc-950/50 transition-opacity duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0" />
        <DialogPrimitive.Popup
          ref={popupRef}
          finalFocus={() => {
            const skip = skipFocusReturn.current;
            skipFocusReturn.current = false;
            return !skip;
          }}
          className={cn(
            'fixed inset-x-0 bottom-0 z-50 mx-auto flex max-h-[88dvh] w-full flex-col rounded-t-2xl border border-b-0 border-zinc-200/80 bg-white text-zinc-950 shadow-[0_-12px_40px_rgba(15,23,42,0.18)] outline-none will-change-transform sm:max-w-md dark:border-white/[0.08] dark:bg-[#181922] dark:text-white',
            'transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] data-ending-style:translate-y-full data-starting-style:translate-y-full',
            className,
          )}
        >
          <div
            className="shrink-0 touch-none px-5 pb-2 pt-2.5"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
          >
            <span aria-hidden className="mx-auto block h-1 w-10 rounded-full bg-zinc-300 dark:bg-zinc-700" />
            {title && <DialogPrimitive.Title className="mt-3 text-base font-semibold tracking-tight">{title}</DialogPrimitive.Title>}
            {description && <DialogPrimitive.Description className="mt-0.5 text-sm text-zinc-500 dark:text-zinc-400">{description}</DialogPrimitive.Description>}
          </div>
          <SheetContext.Provider value={{ act }}>
            <div className={cn('min-h-0 flex-1 overflow-y-auto overscroll-contain px-3', footer ? 'pb-2' : 'pb-[max(1rem,var(--sab))]')}>
              {children}
            </div>
          </SheetContext.Provider>
          {footer && (
            <div className="shrink-0 border-t border-zinc-100 px-4 pt-3 pb-[max(0.75rem,var(--sab))] dark:border-white/[0.06]">{footer}</div>
          )}
        </DialogPrimitive.Popup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** Lets a row inside a sheet close it before running its action. Outside a sheet it just runs. */
export function useSheetAct() {
  const ctx = useContext(SheetContext);
  return ctx?.act ?? ((action: () => void) => action());
}

interface SheetActionProps {
  icon: LucideIcon;
  tone?: TileTone;
  label: string;
  hint?: string;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
}

/** One tappable row in an action sheet: icon tile, label, short hint. Closes the sheet first. */
export function SheetAction({ icon, tone = 'neutral', label, hint, onSelect, danger, disabled }: SheetActionProps) {
  const act = useSheetAct();
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => act(onSelect)}
      className="flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left transition-colors active:bg-zinc-100 disabled:opacity-50 hover:bg-zinc-50 dark:active:bg-white/[0.06] dark:hover:bg-white/[0.04]"
    >
      <IconTile icon={icon} tone={tone} size="lg" />
      <span className="min-w-0 flex-1">
        <span className={cn('block truncate text-sm font-semibold', danger ? 'text-red-600 dark:text-red-400' : 'text-zinc-950 dark:text-white')}>{label}</span>
        {hint && <span className="block truncate text-xs text-zinc-500 dark:text-zinc-400">{hint}</span>}
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-zinc-300 dark:text-zinc-600" />
    </button>
  );
}

/** A radio-style option row for filter sheets. */
export function SheetOption({ label, count, selected, onSelect }: { label: string; count?: number; selected: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={cn(
        'flex w-full items-center justify-between gap-3 rounded-xl px-3 py-3 text-left text-sm transition-colors',
        selected
          ? 'bg-violet-50 font-semibold text-[#5B21B6] dark:bg-violet-500/15 dark:text-violet-200'
          : 'text-zinc-800 active:bg-zinc-100 dark:text-zinc-200 dark:active:bg-white/[0.06]',
      )}
    >
      <span className="min-w-0 truncate">{label}</span>
      <span className="flex shrink-0 items-center gap-2">
        {count !== undefined && <span className="tabular-nums text-xs text-zinc-500 dark:text-zinc-400">{count}</span>}
        {selected && <Check className="h-4 w-4" />}
      </span>
    </button>
  );
}

/** Small uppercase heading between groups in a sheet. */
export function SheetSection({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <div className="py-1">
      {title && <p className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">{title}</p>}
      {children}
    </div>
  );
}
