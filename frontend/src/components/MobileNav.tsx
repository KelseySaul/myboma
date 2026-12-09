import type { LucideIcon } from 'lucide-react';
import { IconTile, TILE_TONES, type TileTone } from '@/components/ui/icon-tile';
import { MaterialSymbol, type MaterialSymbolName } from '@/components/ui/material-symbol';
import { cn } from '@/lib/utils';
import type { UserRole } from '../App';
import { navMeta } from './navMeta';

export interface MobileTab {
  id: string;
  label: string;
}

interface MobileTabBarProps {
  tabs: MobileTab[];
  activeId: string;
  onSelect: (id: string) => void;
  role?: UserRole;
  /** Tab ids that show an unread dot. */
  dotIds?: string[];
  /** A trailing "Menu" tab that opens the drawer. */
  menu?: { active: boolean; onOpen: () => void };
}

function TabButton({
  label,
  symbol,
  activeClass,
  active,
  dot,
  onClick,
  tourId,
}: {
  label: string;
  symbol: MaterialSymbolName;
  activeClass: string;
  active: boolean;
  dot?: boolean;
  onClick: () => void;
  tourId?: string;
}) {
  return (
    <button
      type="button"
      data-tour={tourId}
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex h-full min-w-0 flex-1 cursor-pointer flex-col items-center justify-center gap-1 text-[11px] transition-colors active:scale-95',
        active ? 'font-semibold text-zinc-950 dark:text-white' : 'font-medium text-zinc-500 dark:text-zinc-400',
      )}
    >
      <span
        className={cn(
          'relative flex h-8 w-14 items-center justify-center rounded-full transition-all duration-200',
          active && cn(activeClass, 'text-white shadow-sm'),
        )}
      >
        <MaterialSymbol name={symbol} filled={active} className="text-[22px]" />
        {dot && (
          <span
            aria-hidden
            className="absolute right-2.5 top-0.5 h-2 w-2 rounded-full bg-rose-500 ring-2 ring-white dark:ring-[#181922]"
          />
        )}
      </span>
      <span className="w-full min-w-0 truncate px-1 text-center leading-none">{label}</span>
    </button>
  );
}

/**
 * Phone tab bar: an outlined symbol at rest, and a filled symbol in a pill of
 * the tab's own colour when active, matching its tile in the sidebar.
 */
export function MobileTabBar({ tabs, activeId, onSelect, role, dotIds = [], menu }: MobileTabBarProps) {
  return (
    <nav className="sm:hidden mobile-bottom-nav fixed bottom-0 left-0 right-0 z-40 border-t border-zinc-200/80 bg-white/95 backdrop-blur-md dark:border-white/[0.08] dark:bg-[#181922]/95">
      <div className="flex h-15 items-center justify-around px-1">
        {tabs.map((tab) => {
          const meta = navMeta(tab.id, role);
          return (
            <TabButton
              key={tab.id}
              tourId={`nav-${tab.id}`}
              label={tab.label}
              symbol={meta.symbol}
              activeClass={TILE_TONES[meta.tone]}
              active={activeId === tab.id}
              dot={dotIds.includes(tab.id)}
              onClick={() => {
                onSelect(tab.id);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
            />
          );
        })}
        {menu && (
          <TabButton
            label="Menu"
            symbol="menu"
            activeClass="bg-zinc-800 dark:bg-zinc-600"
            active={menu.active}
            onClick={menu.onOpen}
          />
        )}
      </div>
    </nav>
  );
}

/** A drawer row: the destination's tile and label. Pass `icon`/`tone` for rows that aren't tabs. */
export function DrawerNavItem({
  id,
  label,
  active = false,
  onClick,
  icon,
  tone,
  danger = false,
}: {
  id?: string;
  label: string;
  active?: boolean;
  onClick: () => void;
  icon?: LucideIcon;
  tone?: TileTone;
  danger?: boolean;
}) {
  const meta = id ? navMeta(id) : undefined;
  const Icon = icon ?? meta?.icon;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] transition-colors',
        active
          ? 'bg-violet-50 font-semibold text-[#5B21B6] dark:bg-violet-500/15 dark:text-violet-300'
          : danger
            ? 'font-medium text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/25'
            : 'font-medium text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-white/[0.06]',
      )}
    >
      {Icon && <IconTile icon={Icon} tone={tone ?? meta?.tone} size="sm" />}
      <span className="truncate">{label}</span>
    </button>
  );
}
