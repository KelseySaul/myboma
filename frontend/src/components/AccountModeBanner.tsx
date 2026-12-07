import { useEffect, useState } from 'react';
import { ArrowLeftRight, Eye, LogOut, Users } from 'lucide-react';
import { authClient, clearStoredToken } from '../lib/auth-client';
import { getActingAs, listCoManagedAccounts, setActingAs, type CoManagedAccount } from '../lib/api';

const switchTo = (uid: string | null) => {
  setActingAs(uid);
  window.location.assign('/');
};

/** Leaves the demo (or any session) and lands on the sign-up form. */
const leaveDemo = async (signUp: boolean) => {
  setActingAs(null);
  await authClient.signOut({}).catch(() => undefined);
  clearStoredToken();
  window.location.assign(signUp ? '/?signup=landlord' : '/');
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
  coManager: { displayName?: string | null; email: string } | null;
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
  const action = 'inline-flex min-h-8 items-center gap-1.5 rounded-lg px-2.5 font-semibold transition';

  if (isDemo) {
    return (
      <div className={`${bar} bg-violet-700 text-white`} style={{ paddingTop: 'max(0.5rem, var(--sat))' }}>
        <span className="flex min-w-0 items-center gap-2 font-medium">
          <Eye className="h-3.5 w-3.5 shrink-0" />
          <span>Demo account with sample data · view only, nothing can be changed</span>
        </span>
        <span className="flex items-center gap-1.5">
          <button type="button" onClick={() => void leaveDemo(true)} className={`${action} bg-white text-violet-800 hover:bg-violet-50`}>
            Create free account
          </button>
          <button type="button" onClick={() => void leaveDemo(false)} className={`${action} text-white hover:bg-white/15`}>
            <LogOut className="h-3.5 w-3.5" />
            Exit demo
          </button>
        </span>
      </div>
    );
  }

  if (coManager) {
    return (
      <div className={`${bar} bg-zinc-950 text-white`} style={{ paddingTop: 'max(0.5rem, var(--sat))' }}>
        <span className="flex min-w-0 items-center gap-2 font-medium">
          <Users className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">You're managing <strong>{ownerName}</strong>'s account</span>
        </span>
        <button type="button" onClick={() => switchTo(null)} className={`${action} bg-white text-zinc-950 hover:bg-zinc-100`}>
          <ArrowLeftRight className="h-3.5 w-3.5" />
          Back to my account
        </button>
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
          <button
            key={a.ownerId}
            type="button"
            onClick={() => switchTo(a.ownerId)}
            className={`${action} border border-zinc-200 hover:border-zinc-400 dark:border-zinc-700`}
          >
            {a.displayName || a.email}
            <ArrowLeftRight className="h-3.5 w-3.5" />
          </button>
        ))}
      </span>
    </div>
  );
}
