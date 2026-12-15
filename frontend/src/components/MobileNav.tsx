import { TILE_TONES } from '@/components/ui/icon-tile';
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
  /** A trailing "Menu" tab that opens the Menu page. */
  menu?: { active: boolean; onOpen: () => void; dot?: boolean };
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
    <nav className="sm:hidden mobile-bottom-nav fixed bottom-0 left-0 right-0 z-40 border-t border-zinc-200/80 bg-white dark:border-white/[0.08] dark:bg-[#181922]">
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
            dot={menu.dot}
            onClick={menu.onOpen}
          />
        )}
      </div>
    </nav>
  );
}
