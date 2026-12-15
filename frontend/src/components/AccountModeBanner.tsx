import { useEffect, useState } from 'react';
import { ArrowLeftRight, Eye, LogOut, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { authClient, clearStoredToken } from '../lib/auth-client';
import { getActingAs, listCoManagedAccounts, setActingAs, type CoManagedAccount } from '../lib/api';

const switchTo = (uid: string | null) => {
  setActingAs(uid);
  window.location.assign('/');
};

const LEAVE_DEMO_TO = { signup: '/?signup=landlord', plans: '/#pricing', home: '/' } as const;

/** Leaves the demo (or any session) and lands on the sign-up form, the plans, or the home page. */
export const leaveDemo = async (to: keyof typeof LEAVE_DEMO_TO) => {
  setActingAs(null);
  await authClient.signOut({}).catch(() => undefined);
  clearStoredToken();
  window.location.assign(LEAVE_DEMO_TO[to]);
};

/**
 * Thin strip above the workspace that says whose account you are in:
 * - the shared read-only demo;
 * - a co-manager working in a landlord's account (with a way back to their own);
 * - a one-tap switch into the accounts this person has been invited to co-manage.
 */
export default function AccountModeBanner({
  isDemo,
  ownerName,
  coManager,
}: {
  isDemo: boolean;
  ownerName: string;
  coManager: { displayName?: string | null; email: string; access?: 'full' | 'staff' } | null;
}) {
  const [accounts, setAccounts] = useState<CoManagedAccount[]>([]);
  useEffect(() => {
    if (isDemo) return;
    let live = true;
    listCoManagedAccounts()
      .then((rows) => {
        if (!live) return;
        setAccounts(rows);
        // Stored choice for an account that is no longer shared with us: forget it.
        const acting = getActingAs();
        if (acting && !rows.some((r) => r.ownerId === acting)) setActingAs(null);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [isDemo]);

  const bar = 'shrink-0 z-40 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-4 py-2 text-xs';

  if (isDemo) {
    return (
      <div className={`${bar} bg-violet-700 text-white`} style={{ paddingTop: 'max(0.5rem, var(--sat))' }}>
        <span className="flex min-w-0 items-center gap-2 font-medium">
          <Eye className="h-3.5 w-3.5 shrink-0" />
          <span>Demo account</span>
        </span>
        <span className="flex items-center gap-1.5">
          <Button type="button" variant="outline" size="sm" onClick={() => void leaveDemo('signup')}>
            Create free account
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => void leaveDemo('home')} className="text-white hover:bg-white/15 hover:text-white dark:text-white dark:hover:text-white">
            <LogOut />
            Exit demo
          </Button>
        </span>
      </div>
    );
  }

  if (coManager) {
    return (
      <div className={`${bar} bg-zinc-950 text-white`} style={{ paddingTop: 'max(0.5rem, var(--sat))' }}>
        <span className="flex min-w-0 items-center gap-2 font-medium">
          <Users className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">
            {coManager.access === 'staff' ? (
              <>Working in <strong>{ownerName}</strong>'s account · Staff access</>
            ) : (
              <>You're managing <strong>{ownerName}</strong>'s account</>
            )}
          </span>
        </span>
        <Button type="button" variant="outline" size="sm" onClick={() => switchTo(null)}>
          <ArrowLeftRight />
          Back to my account
        </Button>
      </div>
    );
  }

  if (accounts.length === 0) return null;
  return (
    <div className={`${bar} border-b border-zinc-200 bg-white text-zinc-700 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200`}>
      <span className="flex items-center gap-2 font-medium">
        <Users className="h-3.5 w-3.5 shrink-0" />
        You can also manage:
      </span>
      <span className="flex flex-wrap gap-1.5">
        {accounts.map((a) => (
          <Button
            key={a.ownerId}
            type="button"
            variant="outline"
            size="sm"
            onClick={() => switchTo(a.ownerId)}
          >
            {a.displayName || a.email}
            <ArrowLeftRight />
          </Button>
        ))}
      </span>
    </div>
  );
}
