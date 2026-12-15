import { useMemo, useState } from 'react';
import { Bell, CheckCircle2, Download, FileEdit, MoreHorizontal, MoreVertical, Send, ShieldCheck, Trash2, UserMinus, UserPlus, Users, Wallet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Pagination, usePagination } from '@/components/ui/pagination';
import type { Lease, Tenant } from './types';
import { ActionButton, EmptyBlock, FilterChips, MobileFilterButton, Panel, SearchInput, StatusPill, kes, shortDate } from './ui';

type Filter = 'all' | 'active' | 'invited' | 'overdue';

interface TenantsTabProps {
  tenants: Tenant[];
  endedLeases?: Lease[];
  tenantName?: (email: string) => string;
  propertyName?: (id: string) => string;
  isBusy: (key: string) => boolean;
  /** Phones use the floating "+" button to invite, so the header button is hidden there. */
  mobileFab?: boolean;
  onInvite: () => void;
  onResend: (tenant: Tenant) => void;
  onAssign: (tenant: Tenant) => void;
  onUnassign: (tenant: Tenant) => void;
  onRemove: (tenant: Tenant) => void;
  onCompleteDepositRefund?: (lease: Lease) => void;
  onEditLeaseTerms?: (lease: Lease, tenantLabel: string) => void;
  onRemindTenant?: (tenant: Tenant) => void;
  onRecordTenantPayment?: (tenant: Tenant) => void;
}

const csvCell = (value: unknown) => {
  const text = String(value ?? '');
  const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
};

export default function TenantsTab({
  tenants,
  endedLeases = [],
  tenantName,
  propertyName,
  isBusy,
  mobileFab,
  onInvite,
  onResend,
  onAssign,
  onUnassign,
  onRemove,
  onCompleteDepositRefund,
  onEditLeaseTerms,
  onRemindTenant,
  onRecordTenantPayment,
}: TenantsTabProps) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('all');

  const settledMoveOuts = useMemo(
    () =>
      endedLeases.filter(
        (l) =>
          Number(l.depositAmount || 0) > 0 ||
          Number(l.depositDeductionsTotal || 0) > 0 ||
          Number(l.depositRefundAmount || 0) > 0 ||
          l.depositRefundStatus === 'pending',
      ),
    [endedLeases],
  );
  const pendingRefundCount = useMemo(
    () => settledMoveOuts.filter((l) => l.depositRefundStatus === 'pending' && Number(l.depositRefundAmount || 0) > 0).length,
    [settledMoveOuts],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tenants.filter((t) => {
      if (filter === 'invited' && t.hasAccount) return false;
      if (filter === 'active' && !(t.hasAccount && t.units.length)) return false;
      if (filter === 'overdue' && t.status !== 'overdue') return false;
      if (!q) return true;
      return [t.name, t.email, t.phone, ...t.units.map((u) => u.title)].some((v) => v?.toLowerCase().includes(q));
    });
  }, [tenants, search, filter]);

  const { pageItems, ...pager } = usePagination(filtered, 10);

  const exportCsv = () => {
    const header = ['Name', 'Email', 'Phone', 'Units', 'Lease start', 'Lease end', 'Monthly rent', 'Security deposit', 'Deposit status', 'Balance', 'Status'];
    const rows = filtered.map((t) => [
      t.name, t.email, t.phone, t.units.map((u) => u.title).join('; '),
      t.lease?.startDate ?? '', t.lease?.endDate ?? '', t.lease?.rentAmount ?? '',
      t.lease?.depositAmount ?? 0, t.lease?.depositStatus ?? 'none',
      t.balance, t.hasAccount ? t.status : 'invite sent',
    ]);
    const csv = [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `myboma-tenants-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const counts = {
    all: tenants.length,
    active: tenants.filter((t) => t.hasAccount && t.units.length).length,
    invited: tenants.filter((t) => !t.hasAccount).length,
    overdue: tenants.filter((t) => t.status === 'overdue').length,
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-950 max-sm:pr-36 dark:text-white">Tenants</h1>
          <p className="text-sm text-zinc-500">{counts.active} living in your units · {counts.invited} waiting to accept their invite</p>
        </div>
        <div className="hidden gap-2 sm:flex">
          {tenants.length > 0 && <ActionButton variant="secondary" icon={<Download className="h-4 w-4" />} onClick={exportCsv}>Export</ActionButton>}
          <ActionButton icon={<UserPlus className="h-4 w-4" />} onClick={onInvite}>Invite tenant</ActionButton>
        </div>
      </div>

      <div className="flex items-center gap-2 sm:hidden">
        <div className="min-w-0 flex-1">
          <SearchInput value={search} onChange={setSearch} placeholder="Search name, email, phone or unit" />
        </div>
        <MobileFilterButton
          sections={[
            {
              value: filter,
              defaultValue: 'all',
              onChange: (id) => setFilter(id as Filter),
              options: [
                { id: 'all', label: 'All', count: counts.all },
                { id: 'active', label: 'Living in a unit', count: counts.active },
                { id: 'invited', label: 'Invite sent', count: counts.invited },
                { id: 'overdue', label: 'Behind on rent', count: counts.overdue },
              ],
            },
          ]}
        />
        {/* Phones: inviting lives on the "+" button when there is one, otherwise on this
            compact button, so the tenant list starts near the top. Export sits under "More". */}
        {!mobileFab && (
          <Button type="button" size="icon" className="h-10 w-10 shrink-0 rounded-xl" aria-label="Invite tenant" onClick={onInvite}>
            <UserPlus />
          </Button>
        )}
        {tenants.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button type="button" variant="outline" size="icon" className="h-10 w-10 shrink-0 rounded-xl" aria-label="More options"><MoreHorizontal /></Button>} />
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={exportCsv}><Download className="h-4 w-4" /> Export to spreadsheet</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      <div className="hidden flex-col gap-3 sm:flex lg:flex-row lg:items-center lg:justify-between">
        <FilterChips
          value={filter}
          onChange={setFilter}
          options={[
            { id: 'all', label: 'All', count: counts.all },
            { id: 'active', label: 'Living in a unit', count: counts.active },
            { id: 'invited', label: 'Invite sent', count: counts.invited },
            { id: 'overdue', label: 'Behind on rent', count: counts.overdue },
          ]}
        />
        <SearchInput value={search} onChange={setSearch} placeholder="Search name, email, phone or unit" />
      </div>

      <Panel>
        {filtered.length === 0 ? (
          tenants.length === 0 ? (
            <EmptyBlock
              icon={<Users className="h-5 w-5" />}
              title="No tenants yet"
              body="Invite a tenant by email. They get a secure link to set up their account, valid for 7 days, and can then pay rent from their phone."
              action={<ActionButton icon={<UserPlus className="h-4 w-4" />} onClick={onInvite}>Invite tenant</ActionButton>}
            />
          ) : (
            <EmptyBlock title="Nothing matches" body="Try a different search or filter." />
          )
        ) : (
          <>
            <div className="hidden grid-cols-[1.6fr_1.3fr_1.1fr_0.9fr_auto] gap-4 border-b border-zinc-100 px-5 py-3 text-xs font-medium uppercase tracking-wide text-zinc-500 md:grid dark:border-zinc-800">
              <span>Tenant</span><span>Unit</span><span>Lease</span><span className="text-right">Balance</span><span className="w-9" />
            </div>
            <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {pageItems.map((tenant) => (
                <li key={tenant.email} className="grid gap-3 px-5 py-4 md:grid-cols-[1.6fr_1.3fr_1.1fr_0.9fr_auto] md:items-center md:gap-4">
                  <div className="flex min-w-0 items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate text-sm font-semibold text-zinc-950 dark:text-white">{tenant.name || tenant.email}</p>
                        {!tenant.hasAccount ? <StatusPill status="invited" /> : tenant.status === 'overdue' ? <StatusPill status="overdue" /> : null}
                      </div>
                      <p className="truncate text-xs text-zinc-500">{tenant.email}{tenant.phone && ` · ${tenant.phone}`}</p>
                    </div>
                    <TenantMenu
                      tenant={tenant}
                      onResend={onResend}
                      onAssign={onAssign}
                      onUnassign={onUnassign}
                      onRemove={onRemove}
                      onEditLeaseTerms={onEditLeaseTerms}
                      onRemindTenant={tenant.balance > 0 ? onRemindTenant : undefined}
                      onRecordTenantPayment={tenant.balance > 0 ? onRecordTenantPayment : undefined}
                      className="md:hidden"
                    />
                  </div>
                  <div className="text-sm text-zinc-700 dark:text-zinc-300">
                    {tenant.units.length ? (
                      tenant.units.map((u) => u.title).join(', ')
                    ) : (
                      <div className="flex items-center gap-2">
                        <span className="text-zinc-400">No unit assigned</span>
                        <Button
                          type="button"
                          variant="outline"
                          size="xs"
                          onClick={() => onAssign(tenant)}
                        >
                          Assign unit
                        </Button>
                      </div>
                    )}
                  </div>
                  <p className="text-sm text-zinc-700 dark:text-zinc-300">
                    {tenant.lease ? (
                      <>
                        {shortDate(tenant.lease.startDate)} – {tenant.lease.endDate ? shortDate(tenant.lease.endDate) : 'ongoing'}
                        <span className="block text-xs text-zinc-500">
                          Due on day {tenant.lease.dueDay}
                          {Number(tenant.lease.escalationPercent || 0) > 0 && tenant.lease.nextEscalationDate && (
                            <> · +{tenant.lease.escalationPercent}% on {shortDate(tenant.lease.nextEscalationDate)}</>
                          )}
                        </span>
                        {Number(tenant.lease.depositAmount || 0) > 0 && (
                          <span
                            className={`mt-1 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                              tenant.lease.depositStatus === 'unpaid'
                                ? 'bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300'
                                : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                            }`}
                          >
                            <ShieldCheck className="h-3 w-3" />
                            {tenant.lease.depositStatus === 'unpaid' ? 'Deposit due' : 'Deposit held'}: {kes(tenant.lease.depositAmount)}
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="text-zinc-400">-</span>
                    )}
                  </p>
                  <div className="flex flex-wrap items-center justify-between gap-2 md:flex-col md:items-end">
                    <p className={`text-sm font-semibold tabular-nums ${tenant.balance > 0 ? 'text-zinc-950 dark:text-white' : 'text-zinc-400'}`}>
                      {tenant.balance > 0 ? kes(tenant.balance) : 'Paid up'}
                    </p>
                    {/* Below md these live in the row's menu, so each card has one tap target. */}
                    {tenant.balance > 0 && (onRemindTenant || onRecordTenantPayment) && (
                      <div className="hidden flex-wrap items-center gap-1.5 md:flex">
                        {onRemindTenant && (
                          <ActionButton
                            size="sm"
                            variant="secondary"
                            icon={<Bell className="h-3.5 w-3.5" />}
                            onClick={() => onRemindTenant(tenant)}
                          >
                            Remind
                          </ActionButton>
                        )}
                        {onRecordTenantPayment && (
                          <ActionButton
                            size="sm"
                            icon={<Wallet className="h-3.5 w-3.5" />}
                            onClick={() => onRecordTenantPayment(tenant)}
                          >
                            Record
                          </ActionButton>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="hidden items-center gap-1 md:flex">
                    {!tenant.hasAccount && (
                      <ActionButton size="sm" variant="ghost" loading={isBusy(`resend-${tenant.email}`)} icon={<Send className="h-4 w-4" />} onClick={() => onResend(tenant)} aria-label="Resend invite" />
                    )}
                    <TenantMenu
                      tenant={tenant}
                      onResend={onResend}
                      onAssign={onAssign}
                      onUnassign={onUnassign}
                      onRemove={onRemove}
                      onEditLeaseTerms={onEditLeaseTerms}
                    />
                  </div>
                </li>
              ))}
            </ul>
            <div className="px-5 pb-4"><Pagination {...pager} onPageChange={pager.setPage} label="tenants" /></div>
          </>
        )}
      </Panel>

      {/* Move-out & Deposit Refund Settlements */}
      {settledMoveOuts.length > 0 && (
        <Panel
          title={`Deposit refunds & recent move-outs${pendingRefundCount > 0 ? ` (${pendingRefundCount} pending)` : ''}`}
        >
          <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {settledMoveOuts.slice(0, 12).map((lease) => {
              const isPendingRefund = lease.depositRefundStatus === 'pending' && Number(lease.depositRefundAmount || 0) > 0;
              const isRefunded = lease.depositRefundStatus === 'refunded';
              const tenantLabel = tenantName ? tenantName(lease.tenantEmail) : lease.tenantEmail;
              const unitLabel = propertyName ? propertyName(lease.propertyId) : 'Unit';
              return (
                <li key={lease.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="truncate text-sm font-semibold text-zinc-950 dark:text-white">{tenantLabel}</p>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          isPendingRefund
                            ? 'bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300'
                            : isRefunded
                              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                              : 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300'
                        }`}
                      >
                        {isPendingRefund ? 'Refund pending' : isRefunded ? 'Refunded' : 'Settled'}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-zinc-500">
                      {unitLabel} · Moved out {shortDate(lease.endDate)} · Deposit {kes(lease.depositAmount)} − Deductions {kes(lease.depositDeductionsTotal || 0)}
                      {Number(lease.depositBalanceOwed || 0) > 0
                        ? ` · Tenant owes ${kes(lease.depositBalanceOwed || 0)}`
                        : ` · Refund ${kes(lease.depositRefundAmount || 0)}`}
                      {lease.depositRefundReference ? ` · Ref: ${lease.depositRefundReference}` : ''}
                    </p>
                  </div>
                  {isPendingRefund && onCompleteDepositRefund && (
                    <ActionButton
                      size="sm"
                      icon={<CheckCircle2 className="h-3.5 w-3.5" />}
                      onClick={() => onCompleteDepositRefund(lease)}
                    >
                      Record refund ({kes(lease.depositRefundAmount || 0)})
                    </ActionButton>
                  )}
                </li>
              );
            })}
          </ul>
        </Panel>
      )}
    </div>
  );
}

function TenantMenu({ tenant, onResend, onAssign, onUnassign, onRemove, onEditLeaseTerms, onRemindTenant, onRecordTenantPayment, className = '' }: {
  tenant: Tenant;
  onResend: (t: Tenant) => void;
  onAssign: (t: Tenant) => void;
  onUnassign: (t: Tenant) => void;
  onRemove: (t: Tenant) => void;
  onEditLeaseTerms?: (lease: Lease, tenantLabel: string) => void;
  /** Passed on phones, where the row has no Remind / Record buttons of its own. */
  onRemindTenant?: (t: Tenant) => void;
  onRecordTenantPayment?: (t: Tenant) => void;
  className?: string;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button type="button" variant="ghost" size="icon" aria-label={`Options for ${tenant.email}`} className={className}><MoreVertical /></Button>} />
      <DropdownMenuContent align="end">
        {onRecordTenantPayment && <DropdownMenuItem onClick={() => onRecordTenantPayment(tenant)}><Wallet className="h-4 w-4" /> Record payment</DropdownMenuItem>}
        {onRemindTenant && <DropdownMenuItem onClick={() => onRemindTenant(tenant)}><Bell className="h-4 w-4" /> Send rent reminder</DropdownMenuItem>}
        {(onRecordTenantPayment || onRemindTenant) && <DropdownMenuSeparator />}
        {!tenant.hasAccount && <DropdownMenuItem onClick={() => onResend(tenant)}><Send className="h-4 w-4" /> Resend invite</DropdownMenuItem>}
        <DropdownMenuItem onClick={() => onAssign(tenant)}><UserPlus className="h-4 w-4" /> Assign to a unit</DropdownMenuItem>
        {tenant.lease && onEditLeaseTerms && (
          <DropdownMenuItem onClick={() => onEditLeaseTerms(tenant.lease!, `${tenant.name || tenant.email} · ${tenant.units.map((u) => u.title).join(', ')}`)}>
            <FileEdit className="h-4 w-4" /> Edit lease terms
          </DropdownMenuItem>
        )}
        {tenant.units.length > 0 && <DropdownMenuItem onClick={() => onUnassign(tenant)}><UserMinus className="h-4 w-4" /> Move out</DropdownMenuItem>}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => onRemove(tenant)} className="text-red-600"><Trash2 className="h-4 w-4" /> Remove tenant</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
