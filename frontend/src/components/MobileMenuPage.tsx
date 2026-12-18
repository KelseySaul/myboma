import type { LucideIcon } from 'lucide-react';
import { ArrowLeftRight, Building2, Check, ChevronRight, Compass, LogOut, Search, ShieldCheck, Users, Wrench } from 'lucide-react';
import { IconTile, type TileTone } from '@/components/ui/icon-tile';
import { cn } from '@/lib/utils';
import { resolveMediaUrl } from '../lib/fileUrl';
import { navMeta } from './navMeta';
import type { UserRole } from '../App';

const VIEW_AS: { role: UserRole; label: string; icon: LucideIcon; tone: TileTone }[] = [
  { role: 'admin', label: 'Admin', icon: ShieldCheck, tone: 'brand' },
  { role: 'landlord', label: 'Landlord', icon: Building2, tone: 'properties' },
  { role: 'caretaker', label: 'Caretaker', icon: Wrench, tone: 'caretakers' },
  { role: 'tenant', label: 'Tenant', icon: Users, tone: 'tenants' },
  { role: 'hunter', label: 'House hunter', icon: Search, tone: 'saved' },
];

export interface MobileMenuSection {
  title: string;
  items: { id: string; label: string; description?: string }[];
}

function MenuRow({
  label,
  description,
  icon,
  tone,
  danger = false,
  badge,
  selected = false,
  onClick,
}: {
  label: string;
  description?: string;
  icon: LucideIcon;
  tone?: TileTone;
  danger?: boolean;
  badge?: number;
  selected?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full cursor-pointer items-center gap-3 px-3.5 py-3 text-left transition-colors hover:bg-zinc-50 active:bg-zinc-100 dark:hover:bg-white/[0.04] dark:active:bg-white/[0.07]"
    >
      <IconTile icon={icon} tone={tone} size="sm" />
      <span className="min-w-0 flex-1">
        <span className={cn('block truncate text-sm font-medium', danger ? 'text-rose-600' : 'text-zinc-900 dark:text-zinc-100')}>{label}</span>
        {description && <span className="block truncate text-xs text-zinc-500 dark:text-zinc-400">{description}</span>}
      </span>
      {badge ? (
        <span className="rounded-full bg-rose-500 px-2 py-0.5 text-xs font-bold text-white">{badge > 99 ? '99+' : badge}</span>
      ) : null}
      {selected ? (
        <Check className="h-4 w-4 shrink-0 text-[#5B21B6] dark:text-violet-300" />
      ) : (
        !danger && <ChevronRight className="h-4 w-4 shrink-0 text-zinc-300 dark:text-zinc-600" />
      )}
    </button>
  );
}

function MenuGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="mb-1.5 px-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">{title}</h2>
      <div className="divide-y divide-zinc-100 overflow-hidden rounded-2xl border border-zinc-200/80 bg-white dark:divide-white/[0.06] dark:border-white/[0.08] dark:bg-[#181922]">
        {children}
      </div>
    </section>
  );
}

/**
 * Phone "Menu" page opened from the bottom tab bar: every destination that is not a
 * bottom tab, grouped like Settings, so the menu is a page you navigate from rather
 * than a drawer sliding over the current one.
 */
export default function MobileMenuPage({
  profile,
  roleLabel,
  sections,
  unreadCount = 0,
  onOpen,
  onTour,
  onSignOut,
  viewAs,
  workspaces,
}: {
  profile: { displayName?: string | null; email: string; avatarUrl?: string | null };
  roleLabel: string;
  sections: MobileMenuSection[];
  unreadCount?: number;
  onOpen: (id: string) => void;
  onTour: () => void;
  onSignOut: () => void;
  /** Admins can preview the workspace as another role. */
  viewAs?: { current: UserRole; onSelect: (role: UserRole) => void };
  /** Co-managers can switch between their own account and shared landlord portfolios. */
  workspaces?: {
    activeOwnerId: string | null;
    ownLabel: string;
    accounts: { ownerId: string; displayName: string | null; email: string; access?: 'full' | 'staff' }[];
    onSwitch: (ownerId: string | null) => void;
  };
}) {
  return (
    <div className="mx-auto w-full max-w-2xl space-y-5 px-4 pb-6 pt-4 sm:pb-8">
      <h1 className="text-xl font-bold tracking-tight text-zinc-950 dark:text-white">Menu</h1>

      <button
        type="button"
        onClick={() => onOpen('settings')}
        className="flex w-full items-center gap-4 rounded-2xl border border-zinc-200/80 bg-white p-4 text-left transition-colors hover:bg-zinc-50 active:bg-zinc-100 dark:border-white/[0.08] dark:bg-[#181922] dark:hover:bg-white/[0.04]"
      >
        <span className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full bg-zinc-900 text-lg font-bold text-white dark:bg-zinc-100 dark:text-zinc-900">
          {profile.avatarUrl ? (
            <img src={resolveMediaUrl(profile.avatarUrl)} alt="" className="h-full w-full object-cover" />
          ) : (
            profile.displayName?.charAt(0).toUpperCase() || 'U'
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-base font-semibold text-zinc-950 dark:text-white">{profile.displayName || 'Your account'}</span>
          <span className="block truncate text-sm text-zinc-500">{profile.email}</span>
          <span className="block truncate text-xs text-zinc-400">{roleLabel}</span>
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-zinc-300 dark:text-zinc-600" />
      </button>

      {sections.map((section) => (
        <MenuGroup key={section.title} title={section.title}>
          {section.items.map((item) => {
            const meta = navMeta(item.id);
            return (
              <MenuRow
                key={item.id}
                label={item.label}
                description={item.description}
                icon={meta.icon}
                tone={meta.tone}
                badge={item.id === 'automations' ? unreadCount : undefined}
                onClick={() => onOpen(item.id)}
              />
            );
          })}
        </MenuGroup>
      ))}

      {workspaces && workspaces.accounts.length > 0 && (
        <MenuGroup title="Switch account">
          <MenuRow
            label={workspaces.ownLabel}
            description="Your own account"
            icon={ArrowLeftRight}
            tone="neutral"
            selected={!workspaces.activeOwnerId}
            onClick={() => workspaces.onSwitch(null)}
          />
          {workspaces.accounts.map((acc) => (
            <MenuRow
              key={acc.ownerId}
              label={workspaces.activeOwnerId === acc.ownerId ? 'Current portfolio' : acc.displayName || acc.email}
              description={acc.access === 'staff' ? 'Shared portfolio · Staff access' : 'Shared portfolio · Full access'}
              icon={Users}
              tone="properties"
              selected={workspaces.activeOwnerId === acc.ownerId}
              onClick={() => workspaces.onSwitch(acc.ownerId)}
            />
          ))}
        </MenuGroup>
      )}

      {viewAs && (
        <MenuGroup title="View as">
          {VIEW_AS.map((item) => (
            <MenuRow
              key={item.role}
              label={item.label}
              icon={item.icon}
              tone={item.tone}
              selected={viewAs.current === item.role}
              onClick={() => viewAs.onSelect(item.role)}
            />
          ))}
        </MenuGroup>
      )}

      <MenuGroup title="Account">
        <MenuRow
          label="Settings"
          description="Profile, security, app download and account"
          icon={navMeta('settings').icon}
          tone={navMeta('settings').tone}
          onClick={() => onOpen('settings')}
        />
        <MenuRow label="Show me around" description="A quick tour of your workspace" icon={Compass} tone="help" onClick={onTour} />
        <MenuRow label="Sign out" icon={LogOut} tone="danger" danger onClick={onSignOut} />
      </MenuGroup>
    </div>
  );
}
