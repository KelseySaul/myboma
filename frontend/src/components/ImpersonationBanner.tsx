import { UserProfile } from '../App';
import { Button } from '@/components/ui/button';
import { ArrowLeftRight, Eye, LogOut, TriangleAlert, Users } from 'lucide-react';
import type { CoManagedAccount } from '../lib/api';

interface ImpersonationBannerProps {
  target: UserProfile;
  coManagedAccounts?: CoManagedAccount[];
  activeOwnerId?: string | null;
  onSwitchWorkspace?: (ownerId: string | null) => void;
  onExit: () => void;
}

const ROLE_COLORS: Record<string, string> = {
  landlord: 'text-zinc-300',
  tenant:   'text-zinc-300',
  hunter:   'text-zinc-300',
  admin:    'text-zinc-300',
};

export default function ImpersonationBanner({
  target,
  coManagedAccounts = [],
  activeOwnerId = null,
  onSwitchWorkspace,
  onExit,
}: ImpersonationBannerProps) {
  const activeOwner = activeOwnerId
    ? coManagedAccounts.find((a) => a.ownerId === activeOwnerId) ?? null
    : null;

  return (
    <div
      className="sticky top-0 left-0 right-0 z-50 box-border flex flex-wrap items-center justify-between gap-3 px-4 py-2.5
        bg-amber-950/95 backdrop-blur-md border-b border-amber-700/60
        shadow-[0_4px_30px_rgba(245,158,11,0.25)]"
      style={{
        fontFamily: 'Poppins, system-ui, sans-serif',
        paddingTop: 'max(0.625rem, var(--sat))',
        boxSizing: 'border-box',
      }}
    >
      {/* Pulsing indicator */}
      <div className="flex items-center gap-3 min-w-0">
        <div className="relative flex-shrink-0">
          <span className="h-2.5 w-2.5 rounded-full bg-amber-400 flex" />
          <span className="absolute inset-0 h-2.5 w-2.5 rounded-full bg-amber-400 animate-ping opacity-75" />
        </div>

        <Eye className="h-3.5 w-3.5 text-amber-400 flex-shrink-0" />

        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
          <span className="text-[11px] font-black uppercase tracking-[0.18em] text-amber-200">
            Viewing as
          </span>
          <span className="text-sm font-black text-white truncate">
            {target.displayName}
          </span>
          <span className="text-[11px] font-medium text-amber-400/80 truncate hidden sm:block">
            {target.email}
          </span>
          <span className={`text-[10px] font-black uppercase tracking-widest px-2 py-0.5 rounded-lg bg-white/10 ${ROLE_COLORS[target.role] ?? 'text-zinc-300'}`}>
            {target.role}
          </span>
          {activeOwner && (
            <span className="inline-flex items-center gap-1 rounded-lg bg-amber-400/20 px-2 py-0.5 text-[11px] font-semibold text-amber-100">
              <Users className="h-3 w-3" />
              {activeOwner.displayName || activeOwner.email} ({activeOwner.access === 'staff' ? 'Staff' : 'Full access'})
            </span>
          )}
        </div>
      </div>

      {/* Co-manager preview switcher + Warning + Exit */}
      <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
        {onSwitchWorkspace && coManagedAccounts.length > 0 && (
          <>
            {activeOwner ? (
              <Button variant="outline" size="sm" onClick={() => onSwitchWorkspace(null)}>
                <ArrowLeftRight size="1em" />
                Own account
              </Button>
            ) : (
              coManagedAccounts.map((acc) => (
                <Button key={acc.ownerId} variant="outline" size="sm" onClick={() => onSwitchWorkspace(acc.ownerId)}>
                  <ArrowLeftRight size="1em" />
                  {acc.displayName || acc.email}
                </Button>
              ))
            )}
          </>
        )}

        <div className="hidden lg:flex items-center gap-1.5 text-amber-400/70 text-[10px] font-bold uppercase tracking-widest">
          <TriangleAlert className="h-3 w-3" />
          Read only. Changes are not allowed.
        </div>

        <Button variant="outline" size="sm" onClick={onExit}>
          <LogOut size="1em" />
          Stop viewing
        </Button>
      </div>
    </div>
  );
}
