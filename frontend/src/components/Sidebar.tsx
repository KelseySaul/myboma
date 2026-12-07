import { useState } from 'react';
import {
  BedDouble,
  Bell,
  Bookmark,
  Building2,
  ChevronRight,
  ClipboardList,
  Globe,
  Heart,
  Home,
  Layers,
  LayoutGrid,
  Mail,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Sparkles,
  TrendingUp,
  UserCheck,
  Users,
  Wallet,
  Wrench,
  Gauge,
  type LucideIcon,
} from 'lucide-react';
import type { UserProfile, UserRole } from '../App';
import { getSubscriptionFeatures, type DynamicSubscriptionPlan } from '../../../shared/landlordSubscription';
import { tenantConfig } from '../config/tenant';
import { useSubscriptionPlans, useUnreadCount } from '../lib/queries';
import { resolveMediaUrl } from '../lib/fileUrl';
import AccountMenu, { roleLabel } from './AccountMenu';
import { openCommandPalette } from './CommandPalette';

import type { PlatformBranding } from '../../../shared/whitelabel';

interface SidebarProps {
  profile: UserProfile;
  activeTab: string;
  setActiveTab: (tab: string) => void;
  currentRole: UserRole;
  activeView?: UserRole | null;
  setActiveView?: (role: UserRole) => void;
  onHelpClick?: () => void;
  isImpersonating?: boolean;
  brand?: PlatformBranding | null;
}

interface NavItem {
  id: string;
  label: string;
  icon: LucideIcon;
}

interface NavSection {
  title: string;
  items: NavItem[];
}

function getRoleNavSections(
  role: UserRole,
  isSuperAdmin?: boolean,
  profile?: UserProfile,
  livePlans?: DynamicSubscriptionPlan[],
): NavSection[] {
  const overviewItem: NavItem = { id: 'dashboard', label: 'Overview', icon: LayoutGrid };

  switch (role) {
    case 'landlord': {
      const features = profile ? getSubscriptionFeatures(profile, livePlans) : { maintenanceHub: true };
      return [
        {
          title: 'Overview',
          items: [overviewItem],
        },
        {
          title: 'Portfolio',
          items: [
            { id: 'properties', label: 'Properties & units', icon: Building2 },
          ],
        },
        {
          title: 'People',
          items: [
            { id: 'tenants', label: 'Tenants', icon: Users },
            { id: 'caretakers', label: 'Caretakers & reports', icon: UserCheck },
            { id: 'pending', label: 'Pending invites', icon: Mail },
          ],
        },
        {
          title: 'Finance & operations',
          items: [
            { id: 'finances', label: 'Rent & payments', icon: Wallet },
            ...(features.maintenanceHub ? [{ id: 'maintenance', label: 'Maintenance', icon: Wrench }] : []),
            { id: 'automations', label: 'Notifications', icon: Bell },
          ],
        },
      ];
    }
    case 'caretaker':
      return [
        {
          title: 'Overview',
          items: [overviewItem],
        },
        {
          title: 'Field work',
          items: [
            { id: 'repairs', label: 'Repairs & issues', icon: Wrench },
            { id: 'reports', label: 'Reports to landlord', icon: ClipboardList },
            { id: 'meters', label: 'Meter readings', icon: Gauge },
          ],
        },
        {
          title: 'Updates',
          items: [
            { id: 'automations', label: 'Notifications', icon: Bell },
          ],
        },
      ];
    case 'hunter':
      return [
        {
          title: 'Explore',
          items: [
            { id: 'all', label: 'All listings', icon: Home },
            { id: 'residential', label: 'Homes', icon: Building2 },
            { id: 'commercial', label: 'Commercial', icon: Building2 },
            { id: 'bnb', label: 'Short stays', icon: BedDouble },
          ],
        },
        {
          title: 'My lists',
          items: [
            { id: 'saved', label: 'Saved for later', icon: Bookmark },
            { id: 'liked', label: 'Liked homes', icon: Heart },
          ],
        },
      ];
    case 'admin': {
      const isAgencyManager = !isSuperAdmin && !profile?.isAdmin;
      return [
        {
          title: 'Overview',
          items: [overviewItem],
        },
        {
          title: isAgencyManager ? 'Clients & portfolio' : 'Accounts & portfolio',
          items: [
            { id: 'registered', label: isAgencyManager ? 'Landlords & users' : 'Users', icon: Users },
            { id: 'properties', label: 'Properties & buildings', icon: Building2 },
            { id: 'pending', label: 'Pending invites', icon: Mail },
          ],
        },
        {
          title: 'Rent & operations',
          items: [
            { id: 'finances', label: 'Rent & payments', icon: Wallet },
            { id: 'tenants', label: 'Tenants', icon: UserCheck },
            { id: 'caretakers', label: 'Caretakers & reports', icon: Users },
            { id: 'maintenance', label: 'Maintenance', icon: Wrench },
            { id: 'automations', label: 'Notifications', icon: Bell },
          ],
        },
        ...(isSuperAdmin
          ? [
              {
                title: 'Platform governance',
                items: [
                  { id: 'revenue', label: 'Revenue & accounts', icon: TrendingUp },
                  { id: 'plans', label: 'Plans & pricing', icon: Layers },
                  { id: 'platforms', label: 'Platforms', icon: Globe },
                  { id: 'audit', label: 'Activity log', icon: ClipboardList },
                ],
              },
            ]
          : []),
      ];
    }
    case 'tenant':
      return [
        {
          title: 'My home',
          items: [
            { id: 'dashboard', label: 'Home', icon: Home },
            { id: 'finances', label: 'Rent & payments', icon: Wallet },
          ],
        },
        {
          title: 'Support & alerts',
          items: [
            { id: 'maintenance', label: 'Repairs', icon: Wrench },
            { id: 'notices', label: 'Notices', icon: Bell },
          ],
        },
      ];
    default:
      return [{ title: 'Main', items: [overviewItem] }];
  }
}

const SIDEBAR_STORAGE_KEY = 'myboma_sidebar_collapsed';

/** Desktop Meta-style workspace rail: expanded by default, smoothly collapsible without layout jank. */
export default function Sidebar({
  profile,
  activeTab,
  setActiveTab,
  currentRole,
  activeView,
  setActiveView,
  onHelpClick,
  brand,
}: SidebarProps) {
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SIDEBAR_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const { data: livePlans } = useSubscriptionPlans();
  const navSections = getRoleNavSections(currentRole, profile.isSuperAdmin, profile, livePlans);
  const { data: unreadCount = 0 } = useUnreadCount(profile.email);

  const handleNavClick = (id: string) => {
    setActiveTab(id);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const NavButton = ({ id, label, icon: Icon }: NavItem) => {
    const isActive = (activeTab || 'dashboard') === id;
    const hasUnread = unreadCount > 0 && (id === 'automations' || id === 'notices');

    return (
      <button
        type="button"
        data-tour={`nav-${id}`}
        onClick={() => handleNavClick(id)}
        title={collapsed ? label : undefined}
        className={`group relative flex w-full items-center rounded-lg py-2 text-left transition-colors duration-150 ${
          collapsed ? 'justify-center px-2' : 'gap-2.5 px-2.5'
        } ${
          isActive
            ? 'bg-violet-600/[0.09] font-semibold text-violet-800 dark:bg-violet-500/15 dark:text-violet-300'
            : 'font-medium text-[#5D5A73] hover:bg-violet-600/[0.05] hover:text-[#161426] dark:text-slate-400 dark:hover:bg-white/[0.05] dark:hover:text-slate-100'
        }`}
      >
        {isActive && !collapsed && (
          <span
            aria-hidden
            className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-[#5B21B6] dark:bg-violet-400"
          />
        )}
        <span
          className={`relative flex h-6 w-6 shrink-0 items-center justify-center ${
            isActive
              ? 'text-[#5B21B6] dark:text-violet-400'
              : 'text-[#6B6785] group-hover:text-[#161426] dark:text-slate-400 dark:group-hover:text-slate-200'
          }`}
        >
          <Icon className="h-[18px] w-[18px]" strokeWidth={isActive ? 2.2 : 1.75} />
          {hasUnread && collapsed && (
            <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-[#5B21B6] ring-2 ring-white dark:ring-[#181922]" />
          )}
        </span>
        <span className={collapsed ? 'sr-only' : 'flex-1 truncate text-[13.5px] leading-tight'}>{label}</span>
        {hasUnread && !collapsed && (
          <span
            className="flex h-5 min-w-5 items-center justify-center rounded-full bg-[#5B21B6] px-1.5 text-[10px] font-semibold tabular-nums text-white"
            aria-label={`${unreadCount} unread`}
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>
    );
  };

  return (
    <aside
      className={`relative hidden h-full shrink-0 select-none flex-col justify-between overflow-hidden border-r border-[#1C2B33]/[0.09] bg-white transition-[width] duration-200 ease-out dark:border-white/[0.08] dark:bg-[#1A1D21] sm:flex ${
        collapsed ? 'w-[68px]' : 'w-60'
      }`}
    >
      <div className="flex min-h-0 flex-1 flex-col">
        {/* Brand Header + Collapse Toggle */}
        <div
          className={`flex h-14 shrink-0 items-center border-b border-[#1C2B33]/[0.07] dark:border-white/[0.07] ${
            collapsed ? 'justify-center px-2' : 'justify-between gap-2 px-3.5'
          }`}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <img
              src={brand?.brandLogoUrl ? resolveMediaUrl(brand.brandLogoUrl) : tenantConfig.logoUrl}
              alt=""
              className="h-7 w-7 shrink-0 rounded-md object-contain"
              width="28"
              height="28"
            />
            {!collapsed && (
              <span
                className={`min-w-0 truncate text-xl font-semibold leading-none tracking-tight text-[#1C2B33] dark:text-white ${
                  brand?.name ? '' : 'font-brand'
                }`}
              >
                {brand?.name || tenantConfig.appName}
              </span>
            )}
          </div>
          {!collapsed && (
            <button
              type="button"
              onClick={toggleCollapsed}
              title="Collapse sidebar"
              aria-label="Collapse sidebar"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#8A94A6] transition-colors hover:bg-[#1C2B33]/[0.05] hover:text-[#1C2B33] dark:hover:bg-white/[0.06] dark:hover:text-white"
            >
              <PanelLeftClose className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Quick Search Trigger (Cmd/Ctrl + K) */}
        <div className={collapsed ? 'px-2 pt-3' : 'px-3 pt-3'}>
          {collapsed ? (
            <div className="flex flex-col items-center gap-1.5">
              <button
                type="button"
                onClick={toggleCollapsed}
                title="Expand sidebar"
                aria-label="Expand sidebar"
                className="flex h-9 w-9 items-center justify-center rounded-lg text-[#5F6C7B] transition-colors hover:bg-[#1C2B33]/[0.05] hover:text-[#1C2B33] dark:text-slate-400 dark:hover:bg-white/[0.06] dark:hover:text-white"
              >
                <PanelLeftOpen className="h-[18px] w-[18px]" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                onClick={openCommandPalette}
                title="Quick search (Ctrl+K)"
                aria-label="Quick search"
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#1C2B33]/[0.09] bg-[#F7F8FA] text-[#5F6C7B] transition-colors hover:border-[#1C2B33]/20 hover:text-[#1C2B33] dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-slate-400 dark:hover:text-white"
              >
                <Search className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={openCommandPalette}
              className="flex h-9 w-full items-center gap-2 rounded-lg border border-[#1C2B33]/[0.09] bg-[#F7F8FA] px-2.5 text-xs text-[#5F6C7B] transition-colors hover:border-[#1C2B33]/20 hover:bg-[#F0F2F5] hover:text-[#1C2B33] dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-slate-400 dark:hover:bg-white/[0.07] dark:hover:text-slate-200"
            >
              <Search className="h-3.5 w-3.5 shrink-0 text-[#8A94A6]" />
              <span className="flex-1 truncate text-left">Quick search…</span>
              <kbd className="rounded border border-[#1C2B33]/10 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-[#8A94A6] dark:border-white/10 dark:bg-[#16191D]">
                ⌘K
              </kbd>
            </button>
          )}
        </div>

        {/* Navigation Sections */}
        <nav
          className={`min-h-0 flex-1 space-y-5 overflow-x-hidden overflow-y-auto ${collapsed ? 'p-2 pt-3' : 'px-3 py-4'}`}
          aria-label="Main navigation"
        >
          {navSections.map((section) => (
            <div key={section.title} className="space-y-1">
              <p
                className={
                  collapsed
                    ? 'sr-only'
                    : 'whitespace-nowrap px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-[0.05em] text-[#8A94A6] dark:text-slate-500'
                }
              >
                {section.title}
              </p>
              <div className="space-y-0.5">
                {section.items.map((item) => (
                  <NavButton key={item.id} {...item} />
                ))}
              </div>
            </div>
          ))}
        </nav>
      </div>

      {/* Upgrade Plan Shortcut (Landlords & Property Managers) */}
      {!profile.isSuperAdmin && !profile.isAdmin && (profile.role === 'landlord' || profile.role === 'admin') && (
        <div className={collapsed ? 'px-2 pb-2' : 'px-3 pb-2.5'}>
          <button
            type="button"
            onClick={() => {
              try {
                sessionStorage.setItem('myboma_settings_tab', 'billing');
              } catch {
                /* ignore */
              }
              handleNavClick('settings');
            }}
            title={collapsed ? 'Upgrade or manage plan' : undefined}
            className={`flex w-full items-center rounded-xl border border-violet-200/80 bg-violet-50/70 text-xs font-semibold text-violet-800 transition hover:bg-violet-100/80 dark:border-violet-500/25 dark:bg-violet-500/10 dark:text-violet-200 dark:hover:bg-violet-500/20 ${
              collapsed ? 'justify-center p-2' : 'justify-between gap-2 px-3 py-2'
            }`}
          >
            <span className="flex items-center gap-2">
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-violet-600 dark:text-violet-300" />
              {!collapsed && <span>Upgrade plan</span>}
            </span>
            {!collapsed && <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-60" />}
          </button>
        </div>
      )}

      {/* Account Footer */}
      <div
        className={`shrink-0 border-t border-[#1C2B33]/[0.08] bg-[#F7F8FA]/70 dark:border-white/[0.08] dark:bg-[#16191D]/80 ${
          collapsed ? 'p-2' : 'p-2.5'
        }`}
      >
        <AccountMenu
          profile={profile}
          activeView={activeView}
          setActiveView={setActiveView}
          setActiveTab={setActiveTab}
          onHelpClick={onHelpClick}
          unreadCount={unreadCount}
          side="right"
          align="end"
          trigger={
            <button
              type="button"
              title={collapsed ? 'Open account menu' : undefined}
              className={`flex w-full items-center rounded-lg text-left transition-colors hover:bg-[#1C2B33]/[0.05] dark:hover:bg-white/[0.06] ${
                collapsed ? 'justify-center p-1' : 'gap-2.5 px-2 py-1.5'
              }`}
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-zinc-900 text-xs font-semibold text-white dark:bg-zinc-100 dark:text-zinc-900">
                {profile.avatarUrl ? (
                  <img src={resolveMediaUrl(profile.avatarUrl)} alt="" className="h-full w-full object-cover" />
                ) : (
                  profile.displayName?.charAt(0).toUpperCase() || 'U'
                )}
              </span>
              {!collapsed && (
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-semibold text-[#1C2B33] dark:text-white">
                    {profile.displayName || 'User'}
                  </span>
                  <span className="block truncate text-[11px] font-medium text-[#5F6C7B] dark:text-slate-400">
                    {roleLabel(profile, activeView)}
                  </span>
                </span>
              )}
              {!collapsed && <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#8A94A6]" />}
            </button>
          }
        />
      </div>
    </aside>
  );
}
