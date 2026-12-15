import type { LucideIcon } from 'lucide-react';
import {
  BadgeCheck,
  BedDouble,
  Bell,
  Bookmark,
  Building2,
  ClipboardList,
  Contact,
  FileText,
  Gauge,
  Globe,
  HardHat,
  Heart,
  Home,
  Layers,
  LayoutGrid,
  Mail,
  Palette,
  Settings,
  Store,
  TrendingUp,
  Users,
  Wallet,
  Wrench,
} from 'lucide-react';
import type { TileTone } from '@/components/ui/icon-tile';
import type { MaterialSymbolName } from '@/components/ui/material-symbol';
import type { UserRole } from '../App';

export interface NavMeta {
  /** Lucide icon for tiles in the sidebar and drawers. */
  icon: LucideIcon;
  tone: TileTone;
  /** Material Symbol for the mobile tab bar (outline at rest, filled when active). */
  symbol: MaterialSymbolName;
}

const HOME: NavMeta = { icon: Home, tone: 'brand', symbol: 'home' };
const NOTIFICATIONS: NavMeta = { icon: Bell, tone: 'notifications', symbol: 'notifications' };
const MAINTENANCE: NavMeta = { icon: Wrench, tone: 'maintenance', symbol: 'build' };

/**
 * One identity per destination, shared by the sidebar, the mobile tab bars and
 * the mobile drawers, so a tab looks the same wherever it is opened from.
 * Keyed by tab id; labels stay with each role's menu since they vary by role.
 */
const NAV_META: Record<string, NavMeta> = {
  dashboard: { icon: LayoutGrid, tone: 'brand', symbol: 'grid_view' },
  properties: { icon: Building2, tone: 'properties', symbol: 'apartment' },
  registered: { icon: Users, tone: 'tenants', symbol: 'group' },
  tenants: { icon: Users, tone: 'tenants', symbol: 'group' },
  caretakers: { icon: HardHat, tone: 'caretakers', symbol: 'group' },
  pending: { icon: Mail, tone: 'invites', symbol: 'mail' },
  finances: { icon: Wallet, tone: 'payments', symbol: 'account_balance_wallet' },
  maintenance: MAINTENANCE,
  repairs: MAINTENANCE,
  automations: NOTIFICATIONS,
  notices: NOTIFICATIONS,
  reports: { icon: ClipboardList, tone: 'reports', symbol: 'list_alt' },
  meters: { icon: Gauge, tone: 'meters', symbol: 'speed' },
  revenue: { icon: TrendingUp, tone: 'revenue', symbol: 'account_balance_wallet' },
  plans: { icon: Layers, tone: 'plans', symbol: 'list_alt' },
  platforms: { icon: Globe, tone: 'platforms', symbol: 'grid_view' },
  audit: { icon: ClipboardList, tone: 'audit', symbol: 'list_alt' },
  verification: { icon: BadgeCheck, tone: 'help', symbol: 'list_alt' },
  settings: { icon: Settings, tone: 'settings', symbol: 'settings' },
  // Agency (Pro Plus property manager) pages
  landlords: { icon: Contact, tone: 'invites', symbol: 'group' },
  statements: { icon: FileText, tone: 'revenue', symbol: 'list_alt' },
  branding: { icon: Palette, tone: 'platforms', symbol: 'settings' },
  // House-hunter listing filters
  all: HOME,
  residential: { icon: Building2, tone: 'properties', symbol: 'apartment' },
  commercial: { icon: Store, tone: 'commercial', symbol: 'storefront' },
  bnb: { icon: BedDouble, tone: 'stays', symbol: 'bed' },
  saved: { icon: Bookmark, tone: 'saved', symbol: 'bookmark' },
  liked: { icon: Heart, tone: 'liked', symbol: 'favorite' },
};

const FALLBACK: NavMeta = { icon: LayoutGrid, tone: 'neutral', symbol: 'grid_view' };

export function navMeta(id: string, role?: UserRole): NavMeta {
  // A tenant's dashboard is their home, not a portfolio overview.
  if (id === 'dashboard' && role === 'tenant') return HOME;
  return NAV_META[id] ?? FALLBACK;
}
