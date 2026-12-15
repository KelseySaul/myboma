import { useMemo, useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import { BadgeCheck, Bell, CheckCheck, ChevronRight, ClipboardList, CreditCard, Home, Loader2, Mail, Trash2, Wallet, Wrench } from 'lucide-react';
import { IconTile, type TileTone } from '@/components/ui/icon-tile';
import { Pagination, usePagination } from '@/components/ui/pagination';
import { cn } from '@/lib/utils';
import type { LandlordTab, Notification } from './types';
import { ActionButton, EmptyBlock, FilterChips } from './ui';

interface NotificationsTabProps {
  notifications: Notification[];
  isBusy: (key: string) => boolean;
  onMarkRead: (n: Notification) => void;
  onMarkAllRead: () => void;
  onDelete: (n: Notification) => void;
  onOpenTab?: (tab: LandlordTab) => void;
}

const targetTabFor = (type?: string): LandlordTab | null => {
  const t = String(type || '').toLowerCase();
  if (t.includes('payment') || t.includes('rent') || t.includes('invoice') || t.includes('deposit')) return 'finances';
  if (t.includes('maintenance') || t.includes('repair')) return 'maintenance';
  if (t.includes('caretaker') || t.includes('report')) return 'caretakers';
  if (t.includes('invite')) return 'pending';
  return null;
};

/** Each kind of alert gets the colour of the page it belongs to, so the list scans at a glance. */
const styleFor = (n: Notification): { icon: LucideIcon; tone: TileTone } => {
  const t = `${n.type || ''} ${n.title || ''}`.toLowerCase();
  if (t.includes('payment') || t.includes('rent') || t.includes('invoice') || t.includes('deposit')) return { icon: Wallet, tone: 'payments' };
  if (t.includes('maintenance') || t.includes('repair')) return { icon: Wrench, tone: 'maintenance' };
  if (t.includes('caretaker') || t.includes('report')) return { icon: ClipboardList, tone: 'caretakers' };
  if (t.includes('invite')) return { icon: Mail, tone: 'invites' };
  if (t.includes('plan') || t.includes('subscription') || t.includes('unit')) return { icon: CreditCard, tone: 'plans' };
  if (t.includes('verif')) return { icon: BadgeCheck, tone: 'revenue' };
  if (t.includes('listing') || t.includes('enquir')) return { icon: Home, tone: 'properties' };
  return { icon: Bell, tone: 'notifications' };
};

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

const dayLabel = (date: Date) => {
  const days = Math.round((startOfDay(new Date()) - startOfDay(date)) / 86_400_000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return date.toLocaleDateString('en-KE', { weekday: 'long' });
  return date.toLocaleDateString('en-KE', {
    day: 'numeric',
    month: 'long',
    ...(date.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}),
  });
};

const timeLabel = (date: Date) => date.toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit' });

export default function NotificationsTab({ notifications, isBusy, onMarkRead, onMarkAllRead, onDelete, onOpenTab }: NotificationsTabProps) {
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const unread = notifications.filter((n) => !n.read).length;
  const visible = useMemo(
    () => (filter === 'unread' ? notifications.filter((n) => !n.read) : notifications),
    [notifications, filter],
  );
  const { pageItems, ...pager } = usePagination(visible, 15);

  // Consecutive alerts on the same day share one heading.
  const groups = useMemo(() => {
    const out: { label: string; items: Notification[] }[] = [];
    for (const n of pageItems) {
      const label = dayLabel(new Date(n.createdAt));
      const last = out[out.length - 1];
      if (last?.label === label) last.items.push(n);
      else out.push({ label, items: [n] });
    }
    return out;
  }, [pageItems]);

  const open = (n: Notification) => {
    const dest = targetTabFor(n.type);
    if (!n.read) onMarkRead(n);
    if (dest && onOpenTab) onOpenTab(dest);
  };

  return (
    <div className="mx-auto w-full max-w-3xl space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-950 dark:text-white">Notifications</h1>
          <p className="mt-0.5 text-sm text-zinc-500">
            {unread ? `You have ${unread} unread ${unread === 1 ? 'alert' : 'alerts'}` : "You're all caught up"}
          </p>
        </div>
        {unread > 0 && (
          <ActionButton
            size="sm"
            variant="ghost"
            icon={<CheckCheck className="h-4 w-4" />}
            loading={isBusy('read-all')}
            onClick={onMarkAllRead}
          >
            Mark all read
          </ActionButton>
        )}
      </div>

      <FilterChips
        value={filter}
        onChange={setFilter}
        options={[
          { id: 'all', label: 'All', count: notifications.length },
          { id: 'unread', label: 'Unread', count: unread },
        ]}
      />

      {visible.length === 0 ? (
        <div className="rounded-2xl border border-zinc-200/80 bg-white dark:border-white/[0.08] dark:bg-[#181922]">
          <EmptyBlock
            icon={<Bell className="h-5 w-5" />}
            title={filter === 'unread' ? 'All caught up' : 'No notifications'}
            body={filter === 'unread' ? 'You have no unread notifications.' : 'Payments, repair requests and listing enquiries will show up here.'}
          />
        </div>
      ) : (
        <div className="space-y-5">
          {groups.map((group) => (
            <section key={group.label}>
              <h2 className="mb-1.5 px-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">{group.label}</h2>
              <ul className="divide-y divide-zinc-100 overflow-hidden rounded-2xl border border-zinc-200/80 bg-white dark:divide-white/[0.06] dark:border-white/[0.08] dark:bg-[#181922]">
                {group.items.map((n) => {
                  const { icon, tone } = styleFor(n);
                  const dest = targetTabFor(n.type);
                  const date = new Date(n.createdAt);
                  return (
                    <li key={n.id} className="group relative flex items-start gap-3 px-3.5 py-3.5 sm:px-4">
                      {!n.read && <span aria-hidden className="absolute inset-y-3 left-0 w-[3px] rounded-r-full bg-[#5B21B6]" />}
                      <button
                        type="button"
                        onClick={() => open(n)}
                        disabled={!dest && n.read}
                        className="flex min-w-0 flex-1 cursor-pointer items-start gap-3 text-left disabled:cursor-default"
                        aria-label={dest ? `Open: ${n.title}` : n.read ? n.title : `Mark read: ${n.title}`}
                      >
                        <IconTile icon={icon} tone={tone} size="sm" className={cn('mt-0.5', n.read && 'opacity-60')} />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-baseline gap-2">
                            <span
                              className={cn(
                                'min-w-0 flex-1 truncate text-sm',
                                n.read ? 'font-medium text-zinc-600 dark:text-zinc-400' : 'font-semibold text-zinc-950 dark:text-white',
                              )}
                            >
                              {n.title}
                            </span>
                            <span className="shrink-0 text-[11px] tabular-nums text-zinc-400">{timeLabel(date)}</span>
                          </span>
                          <span className="mt-0.5 line-clamp-2 block break-words text-[13px] leading-5 text-zinc-500 dark:text-zinc-400">
                            {n.message}
                          </span>
                          {dest && (
                            <span className="mt-1 inline-flex items-center gap-0.5 text-xs font-semibold text-[#5B21B6] dark:text-violet-300">
                              View <ChevronRight className="h-3 w-3" />
                            </span>
                          )}
                        </span>
                      </button>
                      <button
                        type="button"
                        aria-label="Delete notification"
                        disabled={isBusy(`del-${n.id}`)}
                        onClick={() => onDelete(n)}
                        className="-mr-1 -mt-0.5 flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-zinc-300 transition hover:bg-rose-50 hover:text-rose-600 focus-visible:opacity-100 disabled:opacity-50 sm:opacity-0 sm:group-hover:opacity-100 dark:text-zinc-600 dark:hover:bg-rose-500/10"
                      >
                        {isBusy(`del-${n.id}`) ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
          <Pagination {...pager} onPageChange={pager.setPage} label="notifications" />
        </div>
      )}
    </div>
  );
}
