import { Lock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { IconTile } from '@/components/ui/icon-tile';
import { leaveDemo } from './AccountModeBanner';
import { navMeta } from './navMeta';

/** Pages the public demo shows locked: everything under People and Finance & operations. */
const DEMO_LOCKED_TABS: Record<string, string> = {
  tenants: 'Tenants',
  caretakers: 'Caretakers & reports',
  pending: 'Pending invites',
  finances: 'Rent & payments',
  maintenance: 'Maintenance',
  automations: 'Notifications',
};

export const isDemoLockedTab = (tab: string) => Object.hasOwn(DEMO_LOCKED_TABS, tab);

const ROW_WIDTHS = ['w-2/5', 'w-1/3', 'w-1/2', 'w-1/4', 'w-2/5', 'w-1/3'];

/**
 * A locked page in the demo: a generic mock-up behind frosted glass, with ways to
 * sign up. The mock-up is drawn from grey shapes only, never real data, and the
 * server refuses the demo the data these pages use, so removing the blur shows nothing.
 */
export default function DemoLockedPage({ tab }: { tab: string }) {
  const meta = navMeta(tab);
  const label = DEMO_LOCKED_TABS[tab] ?? 'This page';

  return (
    <div className="relative min-h-[70vh] overflow-hidden rounded-2xl border border-zinc-200/80 bg-white dark:border-white/[0.08] dark:bg-[#1A1D21]">
      {/* Mock-up of a list page */}
      <div aria-hidden className="pointer-events-none select-none p-5 blur-md sm:p-8">
        <div className="mb-6 flex items-center gap-3">
          <IconTile icon={meta.icon} tone={meta.tone} size="lg" />
          <div className="space-y-2">
            <div className="h-4 w-40 rounded bg-zinc-300 dark:bg-white/20" />
            <div className="h-3 w-64 rounded bg-zinc-200 dark:bg-white/10" />
          </div>
        </div>
        <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-20 rounded-xl border border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-white/[0.04]" />
          ))}
        </div>
        <div className="divide-y divide-zinc-100 rounded-xl border border-zinc-200 dark:divide-white/[0.06] dark:border-white/10">
          {ROW_WIDTHS.map((width, i) => (
            <div key={i} className="flex items-center gap-3 px-4 py-3.5">
              <div className="h-8 w-8 rounded-full bg-zinc-200 dark:bg-white/10" />
              <div className={`h-3 rounded bg-zinc-200 dark:bg-white/10 ${width}`} />
              <div className="ml-auto h-6 w-20 rounded-full bg-zinc-100 dark:bg-white/[0.06]" />
            </div>
          ))}
        </div>
      </div>

      {/* Frosted glass and the call to action */}
      <div className="absolute inset-0 flex items-center justify-center bg-white/40 p-4 backdrop-blur-sm dark:bg-[#1A1D21]/40">
        <div className="w-full max-w-sm rounded-2xl border border-white/60 bg-white/80 p-6 text-center shadow-xl shadow-zinc-900/10 backdrop-blur-xl dark:border-white/10 dark:bg-zinc-900/80">
          <IconTile icon={Lock} tone="brand" size="lg" className="mx-auto" />
          <h2 className="mt-4 text-lg font-semibold text-zinc-950 dark:text-white">{label} is locked in the demo</h2>
          <p className="mt-1.5 text-sm text-zinc-600 dark:text-zinc-400">
            Create a free account or upgrade your plan to view all features.
          </p>
          <div className="mt-5 flex flex-col gap-2">
            <Button size="lg" className="w-full" onClick={() => void leaveDemo('signup')}>
              Create a free account
            </Button>
            <Button size="lg" variant="outline" className="w-full" onClick={() => void leaveDemo('plans')}>
              Upgrade plan
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
