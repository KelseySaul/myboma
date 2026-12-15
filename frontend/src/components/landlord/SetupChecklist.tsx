import { useState } from 'react';
import { Check, ChevronRight, X } from 'lucide-react';

export interface SetupStep {
  id: string;
  label: string;
  hint: string;
  done: boolean;
  onStart: () => void;
}

const storageKey = (uid: string) => `myboma_setup_checklist_dismissed_${uid}`;

const readDismissed = (uid: string) => {
  try {
    return localStorage.getItem(storageKey(uid)) === '1';
  } catch {
    return false;
  }
};

/**
 * Whether the checklist is showing, and a way to hide it for good. The dismissal is
 * remembered per user; if storage is unavailable it is hidden for this visit only.
 */
export function useSetupChecklist(uid: string, steps: SetupStep[]) {
  const [dismissed, setDismissed] = useState(() => readDismissed(uid));
  const dismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(storageKey(uid), '1');
    } catch {
      /* storage unavailable */
    }
  };
  return { visible: !dismissed && steps.length > 0 && steps.some((s) => !s.done), dismiss };
}

/**
 * First-run checklist on Home: a few steps that get a new landlord to their first rent.
 * Completion comes from dashboard data, so steps tick themselves off. The parent hides it
 * once every step is done or the landlord closes it (see `useSetupChecklist`).
 */
export default function SetupChecklist({ steps, onDismiss }: { steps: SetupStep[]; onDismiss: () => void }) {
  const doneCount = steps.filter((s) => s.done).length;
  const nextId = steps.find((s) => !s.done)?.id;
  const dismiss = onDismiss;

  return (
    <section className="rounded-2xl border border-zinc-200/80 bg-white dark:border-white/[0.08] dark:bg-[#181922]">
      <header className="flex items-start justify-between gap-3 px-4 pt-4 sm:px-5">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-zinc-950 dark:text-white">Get set up</h2>
          <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
            {doneCount} of {steps.length} done. Finish these to start collecting rent.
          </p>
        </div>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Hide setup steps"
          className="-mr-1.5 -mt-1.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-white/[0.06] dark:hover:text-zinc-200"
        >
          <X className="h-4 w-4" />
        </button>
      </header>
      <div className="mx-4 mt-3 h-1.5 overflow-hidden rounded-full bg-violet-100 sm:mx-5 dark:bg-violet-950/60">
        <div className="h-full rounded-full bg-[#5B21B6] transition-[width] duration-500 dark:bg-violet-500" style={{ width: `${(doneCount / steps.length) * 100}%` }} />
      </div>
      <ol className="mt-2 px-2 pb-2 sm:px-3">
        {steps.map((step, index) => {
          const isNext = step.id === nextId;
          return (
            <li key={step.id}>
              <button
                type="button"
                disabled={step.done}
                onClick={step.onStart}
                className={`flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left transition-colors disabled:cursor-default ${
                  isNext ? 'bg-violet-50/70 dark:bg-violet-500/10' : 'hover:bg-zinc-50 dark:hover:bg-white/[0.03]'
                }`}
              >
                <span
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                    step.done
                      ? 'bg-emerald-500 text-white'
                      : isNext
                        ? 'bg-[#5B21B6] text-white dark:bg-violet-600'
                        : 'border border-zinc-300 text-zinc-500 dark:border-white/20 dark:text-zinc-400'
                  }`}
                >
                  {step.done ? <Check className="h-4 w-4" /> : index + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className={`block truncate text-sm font-medium ${step.done ? 'text-zinc-400 line-through dark:text-zinc-500' : 'text-zinc-950 dark:text-white'}`}>
                    {step.label}
                  </span>
                  {!step.done && <span className="block truncate text-xs text-zinc-500 dark:text-zinc-400">{step.hint}</span>}
                </span>
                {!step.done && <ChevronRight className="h-4 w-4 shrink-0 text-zinc-400" />}
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
