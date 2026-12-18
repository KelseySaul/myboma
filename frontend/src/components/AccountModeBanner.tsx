import { useEffect, useState } from 'react';
import { ArrowLeftRight, Eye, LogOut, Mail, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { authClient, clearStoredToken } from '../lib/auth-client';
import {
  getActingAs,
  listCoManagedAccounts,
  setActingAs,
  setStayOwnAccount,
  type CoManagedAccount,
  type PendingCoManagerInvite,
} from '../lib/api';

const switchTo = (uid: string | null) => {
  if (uid) {
    setStayOwnAccount(false);
    setActingAs(uid);
  } else {
    setStayOwnAccount(true);
    setActingAs(null);
  }
  window.location.assign('/');
};

const LEAVE_DEMO_TO = { signup: '/?signup=landlord', plans: '/#pricing', home: '/' } as const;

/** Leaves the demo (or any session) and lands on the sign-up form, the plans, or the home page. */
export const leaveDemo = async (to: keyof typeof LEAVE_DEMO_TO) => {
  setStayOwnAccount(false);
  setActingAs(null);
  await authClient.signOut({}).catch(() => undefined);
  clearStoredToken();
  window.location.assign(LEAVE_DEMO_TO[to]);
};

/**
 * Thin strip above the workspace that says whose account you are in:
 * - the shared read-only demo;
 * - a co-manager working in a landlord's account (with a way back to their own);
 * - a one-tap switch into the accounts this person has been invited to co-manage;
 * - a prompt when a pending team invite is waiting for email verification.
 */
export default function AccountModeBanner({
  isDemo,
  ownerName,
  activeOwnerId,
  coManager,
  coManagedAccounts,
  pendingCoManagerInvites = [],
}: {
  isDemo: boolean;
  ownerName: string;
  activeOwnerId?: string | null;
  coManager: { displayName?: string | null; email: string; access?: 'full' | 'staff' } | null;
  coManagedAccounts?: CoManagedAccount[];
  pendingCoManagerInvites?: PendingCoManagerInvite[];
}) {
  const [fetchedAccounts, setFetchedAccounts] = useState<CoManagedAccount[]>([]);
  useEffect(() => {
    if (isDemo || coManagedAccounts !== undefined) return;
    let live = true;
    listCoManagedAccounts()
      .then((rows) => {
        if (!live) return;
        setFetchedAccounts(rows);
        // Stored choice for an account that is no longer shared with us: forget it.
        const acting = getActingAs();
        if (acting && !rows.some((r) => r.ownerId === acting)) setActingAs(null);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [isDemo, coManagedAccounts]);

  const accounts = coManagedAccounts ?? fetchedAccounts;

  useEffect(() => {
    if (isDemo || coManagedAccounts === undefined) return;
    const acting = getActingAs();
    if (acting && !coManagedAccounts.some((r) => r.ownerId === acting)) {
      setActingAs(null);
    }
  }, [isDemo, coManagedAccounts]);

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
    const otherAccounts = accounts.filter((a) => a.ownerId !== (activeOwnerId ?? getActingAs()));
    return (
      <div className={`${bar} bg-zinc-950 text-white`} style={{ paddingTop: 'max(0.5rem, var(--sat))' }}>
        <span className="flex min-w-0 items-center gap-2 font-medium">
          <Users className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">
            {coManager.access === 'staff' ? (
              <>Working in <strong>{ownerName}</strong>'s account · Staff access</>
            ) : (
              <>Managing <strong>{ownerName}</strong>'s account · Full access</>
            )}
          </span>
        </span>
        <span className="flex flex-wrap items-center gap-1.5">
          {otherAccounts.map((a) => (
            <Button key={a.ownerId} type="button" variant="outline" size="sm" onClick={() => switchTo(a.ownerId)}>
              {a.displayName || a.email}
              <ArrowLeftRight />
            </Button>
          ))}
          <Button type="button" variant="outline" size="sm" onClick={() => switchTo(null)}>
            <ArrowLeftRight />
            Back to my account
          </Button>
        </span>
      </div>
    );
  }

  if (accounts.length > 0) {
    return (
      <div className={`${bar} border-b border-zinc-200 bg-white text-zinc-700 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200`}>
        <span className="flex items-center gap-2 font-medium">
          <Users className="h-3.5 w-3.5 shrink-0" />
          Switch to shared portfolio:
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

  if (pendingCoManagerInvites.length > 0) {
    const first = pendingCoManagerInvites[0];
    return (
      <div className={`${bar} border-b border-amber-200 bg-amber-50 text-amber-950 dark:border-amber-500/30 dark:bg-amber-950/40 dark:text-amber-100`}>
        <span className="flex min-w-0 items-center gap-2 font-medium">
          <Mail className="h-3.5 w-3.5 shrink-0" />
          <span>
            <strong>{first.ownerName}</strong> invited you to help manage their properties. Open the invitation link in your email (or verify your email address) to access their account.
          </span>
        </span>
      </div>
    );
  }

  return null;
}
