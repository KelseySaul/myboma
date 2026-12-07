import { useMemo, useState } from 'react';
import { Bell, ClipboardList, ExternalLink, Trash2, Wallet, Wrench } from 'lucide-react';
import { Pagination, usePagination } from '@/components/ui/pagination';
import type { LandlordTab, Notification } from './types';
import { ActionButton, EmptyBlock, FilterChips, Panel } from './ui';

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

const iconForType = (type?: string) => {
  const t = String(type || '').toLowerCase();
  if (t.includes('payment') || t.includes('rent') || t.includes('invoice')) return <Wallet className="h-4 w-4 text-zinc-600 dark:text-zinc-300" />;
  if (t.includes('maintenance') || t.includes('repair')) return <Wrench className="h-4 w-4 text-zinc-600 dark:text-zinc-300" />;
  if (t.includes('caretaker') || t.includes('report')) return <ClipboardList className="h-4 w-4 text-zinc-600 dark:text-zinc-300" />;
  return <Bell className="h-4 w-4 text-zinc-600 dark:text-zinc-300" />;
};

export default function NotificationsTab({ notifications, isBusy, onMarkRead, onMarkAllRead, onDelete, onOpenTab }: NotificationsTabProps) {
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const unread = notifications.filter((n) => !n.read).length;
  const visible = useMemo(
    () => (filter === 'unread' ? notifications.filter((n) => !n.read) : notifications),
    [notifications, filter],
  );
  const { pageItems, ...pager } = usePagination(visible, 15);

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-950 dark:text-white">Notifications</h1>
          <p className="text-sm text-zinc-500">{unread ? `${unread} unread` : 'All read'}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <FilterChips
            value={filter}
            onChange={setFilter}
            options={[
              { id: 'all', label: 'All', count: notifications.length },
              { id: 'unread', label: 'Unread', count: unread },
            ]}
          />
          {unread > 0 && (
            <ActionButton variant="secondary" loading={isBusy('read-all')} onClick={onMarkAllRead}>Mark all as read</ActionButton>
          )}
        </div>
      </div>

      <Panel>
        {visible.length === 0 ? (
          <EmptyBlock
            icon={<Bell className="h-5 w-5" />}
            title={filter === 'unread' ? 'All caught up' : 'No notifications'}
            body={filter === 'unread' ? 'You have no unread notifications.' : 'Payments, repair requests and listing enquiries will show up here.'}
          />
        ) : (
          <>
            <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {pageItems.map((n) => {
                const dest = targetTabFor(n.type);
                return (
                  <li key={n.id} className={`flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-start ${n.read ? '' : 'bg-zinc-50 dark:bg-zinc-800/40'}`}>
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <span className="relative mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-zinc-100 dark:bg-zinc-800">
                        {iconForType(n.type)}
                        {!n.read && <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-zinc-950 dark:bg-white" aria-hidden />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className={`text-sm ${n.read ? 'text-zinc-700 dark:text-zinc-300' : 'font-semibold text-zinc-950 dark:text-white'}`}>{n.title}</p>
                        <p className="mt-0.5 break-words text-sm text-zinc-500">{n.message}</p>
                        <p className="mt-1 text-xs text-zinc-400">
                          {new Date(n.createdAt).toLocaleString('en-KE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-1 sm:items-start">
                      {dest && onOpenTab && (
                        <ActionButton
                          size="sm"
                          variant="secondary"
                          icon={<ExternalLink className="h-3.5 w-3.5" />}
                          onClick={() => {
                            if (!n.read) onMarkRead(n);
                            onOpenTab(dest);
                          }}
                        >
                          Open
                        </ActionButton>
                      )}
                      {!n.read && (
                        <ActionButton size="sm" variant="ghost" loading={isBusy(`read-${n.id}`)} onClick={() => onMarkRead(n)}>Mark read</ActionButton>
                      )}
                      <ActionButton size="sm" variant="ghost" aria-label="Delete notification" loading={isBusy(`del-${n.id}`)} icon={<Trash2 className="h-4 w-4" />} onClick={() => onDelete(n)} />
                    </div>
                  </li>
                );
              })}
            </ul>
            <div className="px-5 pb-4"><Pagination {...pager} onPageChange={pager.setPage} label="notifications" /></div>
          </>
        )}
      </Panel>
    </div>
  );
}
