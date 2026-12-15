import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Building2,
  Calendar,
  CheckCircle2,
  ChevronRight,
  Clock,
  Home,
  Send,
  Sparkles,
  UserPlus,
  Wallet,
  XCircle,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { IconTile, type TileTone } from '@/components/ui/icon-tile';
import { Pagination, usePagination } from '@/components/ui/pagination';
import { nonDepositBilled, nonDepositCollected } from '../../../../shared/billing';
import type { Property, RentPayment } from './types';
import { ActionButton, EmptyBlock, MobileFilterButton, Panel, SearchInput, StatusPill, daysLate, isLate, kes, shortDate } from './ui';
import { BottomSheet, SheetAction } from '../ui-mobile/BottomSheet';

export type UnitRentFilter = 'all' | 'unpaid' | 'overdue' | 'due-soon' | 'verifying' | 'paid' | 'vacant';

interface UnitRentRow {
  property: Property;
  tenantLabel: string;
  tenantEmail: string;
  payment: RentPayment | null;
  status: 'paid' | 'overdue' | 'due-soon' | 'verifying' | 'unbilled' | 'vacant';
  amount: number;
  /** Received so far on this invoice (part payments). */
  paid: number;
  lateDays: number;
  daysUntilDue: number | null;
  submittedReceipt: string | null;
}

interface UnitRentBoardProps {
  properties: Property[];
  payments: RentPayment[];
  tenantName: (emailOrId: string) => string;
  isBusy: (key: string) => boolean;
  onRemind: (payment: RentPayment) => void;
  onRemindAll: (payments: RentPayment[]) => void;
  onRecordCash: (payment: RentPayment) => void;
  /** Opens the record-payment dialog (amount, method, reference) instead of marking paid in full. */
  onRecordPayment?: (payment: RentPayment) => void;
  /** Rejects an unverified tenant M-Pesa / bank submission. */
  onRejectPayment?: (payment: RentPayment) => void;
  onAssign?: (property: Property) => void;
  onViewAll?: () => void;
  /** Compact overview mode shows the collection summary + top actionable/unit rows. */
  compact?: boolean;
}

const PROVIDERS: Record<string, string> = {
  mpesa: 'M-Pesa',
  pesapal: 'Card',
  stripe: 'Card',
  manual: 'Cash / Manual',
};

const formatProviderLabel = (p: RentPayment) => {
  const metaMethod = String(p.paymentMetadata?.method || p.paymentMetadata?.submittedMethod || '').toLowerCase();
  if (metaMethod === 'bank') return 'Bank transfer';
  if (metaMethod === 'mpesa') return 'M-Pesa';
  if (metaMethod === 'cash') return 'Cash';
  return p.paymentProvider ? PROVIDERS[p.paymentProvider] ?? p.paymentProvider : '';
};

const toMonthKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;

const paymentMonthKey = (payment: RentPayment) => {
  const source = payment.dueDate || payment.paidAt || payment.createdAt;
  const d = new Date(source);
  return Number.isNaN(d.getTime()) ? '' : toMonthKey(d);
};

const formatMonthOption = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return ym;
  return new Date(y, m - 1, 1).toLocaleDateString('en-KE', { month: 'long', year: 'numeric' });
};

const daysUntil = (dueDate: string) => {
  const due = new Date(dueDate);
  if (Number.isNaN(due.getTime())) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  due.setHours(0, 0, 0, 0);
  return Math.round((due.getTime() - today.getTime()) / 86_400_000);
};

const STATUS_SORT: Record<UnitRentRow['status'], number> = {
  overdue: 0,
  verifying: 1,
  'due-soon': 2,
  unbilled: 3,
  paid: 4,
  vacant: 5,
};

export default function UnitRentBoard({
  properties,
  payments,
  tenantName,
  isBusy,
  onRemind,
  onRemindAll,
  onRecordCash,
  onRecordPayment,
  onRejectPayment,
  onAssign,
  onViewAll,
  compact = false,
}: UnitRentBoardProps) {
  const now = new Date();
  const currentMonth = toMonthKey(now);
  const [selectedMonth, setSelectedMonth] = useState(currentMonth);
  const [filter, setFilter] = useState<UnitRentFilter>('all');
  const [search, setSearch] = useState('');
  // Phones: rows have no buttons; tapping one opens this sheet with its actions.
  const [sheetRow, setSheetRow] = useState<UnitRentRow | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);

  const monthOptions = useMemo(() => {
    const set = new Set<string>([currentMonth]);
    for (let i = 1; i <= 5; i += 1) {
      set.add(toMonthKey(new Date(now.getFullYear(), now.getMonth() - i, 1)));
    }
    for (const p of payments) {
      const k = paymentMonthKey(p);
      if (k) set.add(k);
    }
    return [...set].sort((a, b) => b.localeCompare(a)).slice(0, 12);
  }, [payments, currentMonth]);

  const rows = useMemo<UnitRentRow[]>(() => {
    const byProperty = new Map<string, RentPayment[]>();
    for (const p of payments) {
      const list = byProperty.get(p.propertyId) ?? [];
      list.push(p);
      byProperty.set(p.propertyId, list);
    }

    // Monthly rent board covers long-term residential & commercial rentals only (exclude nightly BnB studios).
    return properties
      .filter((property) => property.type !== 'bnb')
      .map((property): UnitRentRow => {
        const unitPayments = byProperty.get(property.id) ?? [];
        const monthPayments = unitPayments.filter((p) => paymentMonthKey(p) === selectedMonth);
        // Pick the selected month's invoice; for current month also surface any older unpaid/overdue invoice
        const chosen =
          monthPayments.find((p) => p.status === 'paid') ??
          monthPayments.find((p) => p.status === 'verifying') ??
          monthPayments[0] ??
          (selectedMonth === currentMonth
            ? unitPayments.find((p) => p.status !== 'paid') ?? null
            : null);

        const isVacant = property.status === 'available' && !property.tenantId && !chosen;
        const tenantEmail = (chosen?.tenantId || property.tenantId || '').toLowerCase();
        const tenantLabel = tenantEmail ? tenantName(tenantEmail) : 'Vacant unit';
        const amount = chosen ? nonDepositBilled(chosen) : Number(property.price ?? 0);
        const rawPaid = chosen ? (chosen.status === 'paid' ? Number(chosen.amount || 0) : Number(chosen.amountPaid ?? 0)) : 0;
        const paid = chosen ? nonDepositCollected({ ...chosen, amountPaid: rawPaid }) : 0;
        const submittedReceipt =
          chosen && typeof (chosen as any).paymentMetadata?.submittedReceipt === 'string'
            ? String((chosen as any).paymentMetadata.submittedReceipt)
            : null;

        if (isVacant) {
          return {
            property,
            tenantLabel,
            tenantEmail,
            payment: null,
            status: 'vacant',
            amount: Number(property.price || 0),
            paid: 0,
            lateDays: 0,
            daysUntilDue: null,
            submittedReceipt: null,
          };
        }

        if (!chosen) {
          return {
            property,
            tenantLabel,
            tenantEmail,
            payment: null,
            status: 'unbilled',
            amount: Number(property.price || 0),
            paid: 0,
            lateDays: 0,
            daysUntilDue: null,
            submittedReceipt: null,
          };
        }

        if (chosen.status === 'paid') {
          return {
            property,
            tenantLabel,
            tenantEmail,
            payment: chosen,
            status: 'paid',
            amount,
            paid,
            lateDays: 0,
            daysUntilDue: null,
            submittedReceipt,
          };
        }

        if (chosen.status === 'verifying') {
          return {
            property,
            tenantLabel,
            tenantEmail,
            payment: chosen,
            status: 'verifying',
            amount,
            paid,
            lateDays: daysLate(chosen.dueDate),
            daysUntilDue: daysUntil(chosen.dueDate),
            submittedReceipt,
          };
        }

        const late = isLate(chosen);
        return {
          property,
          tenantLabel,
          tenantEmail,
          payment: chosen,
          status: late ? 'overdue' : 'due-soon',
          amount,
          paid,
          lateDays: late ? daysLate(chosen.dueDate) : 0,
          daysUntilDue: daysUntil(chosen.dueDate),
          submittedReceipt,
        };
      })
      .sort(
        (a, b) =>
          STATUS_SORT[a.status] - STATUS_SORT[b.status] ||
          b.lateDays - a.lateDays ||
          a.property.title.localeCompare(b.property.title),
      );
  }, [properties, payments, selectedMonth, currentMonth, tenantName]);

  const occupiedRows = useMemo(() => rows.filter((r) => r.status !== 'vacant'), [rows]);
  const paidRows = useMemo(() => occupiedRows.filter((r) => r.status === 'paid'), [occupiedRows]);
  const overdueRows = useMemo(() => occupiedRows.filter((r) => r.status === 'overdue'), [occupiedRows]);
  const dueSoonRows = useMemo(() => occupiedRows.filter((r) => r.status === 'due-soon'), [occupiedRows]);
  const verifyingRows = useMemo(() => occupiedRows.filter((r) => r.status === 'verifying'), [occupiedRows]);
  const vacantRows = useMemo(() => rows.filter((r) => r.status === 'vacant'), [rows]);
  const unpaidRows = useMemo(
    () => occupiedRows.filter((r) => r.status === 'overdue' || r.status === 'due-soon' || r.status === 'verifying'),
    [occupiedRows],
  );
  const overduePayments = useMemo(
    () => overdueRows.filter((r) => r.payment).map((r) => r.payment!),
    [overdueRows],
  );
  const dueSoonPayments = useMemo(
    () => dueSoonRows.filter((r) => r.payment).map((r) => r.payment!),
    [dueSoonRows],
  );

  const totals = useMemo(() => {
    // Part payments count as collected; overdue / due soon are what is still owed.
    const expected = occupiedRows.reduce((sum, r) => sum + r.amount, 0);
    const collected = occupiedRows.reduce((sum, r) => sum + r.paid, 0);
    const overdue = overdueRows.reduce((sum, r) => sum + Math.max(0, r.amount - r.paid), 0);
    const dueSoon = dueSoonRows.reduce((sum, r) => sum + Math.max(0, r.amount - r.paid), 0);
    const pct = occupiedRows.length > 0 ? Math.round((paidRows.length / occupiedRows.length) * 100) : 0;
    const moneyPct = expected > 0 ? Math.round((collected / expected) * 100) : 0;
    return { expected, collected, overdue, dueSoon, pct, moneyPct };
  }, [occupiedRows, paidRows, overdueRows, dueSoonRows]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (filter === 'all' && row.status === 'vacant') return false;
      if (filter === 'unpaid' && !['overdue', 'due-soon', 'verifying', 'unbilled'].includes(row.status)) return false;
      if (filter === 'overdue' && row.status !== 'overdue') return false;
      if (filter === 'due-soon' && row.status !== 'due-soon') return false;
      if (filter === 'verifying' && row.status !== 'verifying') return false;
      if (filter === 'paid' && row.status !== 'paid') return false;
      if (filter === 'vacant' && row.status !== 'vacant') return false;
      if (!q) return true;
      return [row.property.title, row.property.unitNumber, row.property.location, row.tenantLabel, row.tenantEmail].some(
        (v) => v?.toLowerCase().includes(q),
      );
    });
  }, [rows, filter, search]);

  const filterChips: { id: UnitRentFilter; label: string; count: number }[] = [
    { id: 'all', label: 'All occupied', count: occupiedRows.length },
    { id: 'unpaid', label: 'Not paid', count: unpaidRows.length },
    { id: 'overdue', label: 'Overdue', count: overdueRows.length },
    { id: 'due-soon', label: 'Due soon', count: dueSoonRows.length },
    ...(verifyingRows.length > 0 ? [{ id: 'verifying' as const, label: 'Confirm', count: verifyingRows.length }] : []),
    { id: 'paid', label: 'Paid', count: paidRows.length },
    { id: 'vacant', label: 'Vacant', count: vacantRows.length },
  ];

  const pager = usePagination(filtered, compact ? 6 : 12);
  const visibleRows = compact ? filtered.slice(0, 6) : pager.pageItems;

  return (
    <Panel className="overflow-hidden">
      {/* Header + Month Picker + Bulk Remind CTA */}
      <div className="border-b border-[#221844]/[0.07] px-4 py-4 dark:border-white/[0.07] sm:px-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-zinc-900 dark:bg-zinc-700 text-white shadow-xs">
                <Wallet className="h-3.5 w-3.5" />
              </span>
              <h2 className="text-base font-bold tracking-tight text-[#161426] dark:text-white">
                Rent status by unit
              </h2>
            </div>
            <p className="mt-1 text-xs text-[#5D5A73] dark:text-slate-400">
              See which units have paid, who is overdue or due soon, and send reminders in one tap.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!compact && (
              <div className="relative flex items-center">
                <Calendar className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-violet-600 dark:text-violet-400" />
                <select
                  aria-label="Billing month"
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(e.target.value)}
                  className="h-9 cursor-pointer rounded-lg border border-[#D5D2E3] bg-white pl-8 pr-3 text-xs font-semibold text-[#161426] outline-none focus:border-violet-600 dark:border-white/12 dark:bg-[#161722] dark:text-white"
                >
                  {monthOptions.map((m) => (
                    <option key={m} value={m}>
                      {formatMonthOption(m)}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {overduePayments.length > 0 && (
              <ActionButton
                size="sm"
                loading={isBusy('remind-bulk')}
                icon={<Bell className="h-3.5 w-3.5" />}
                onClick={() => onRemindAll(overduePayments)}
              >
                Remind overdue ({overduePayments.length})
              </ActionButton>
            )}
            {!compact && dueSoonPayments.length > 0 && (
              <ActionButton
                size="sm"
                variant="secondary"
                loading={isBusy('remind-bulk')}
                icon={<Bell className="h-3.5 w-3.5" />}
                onClick={() => onRemindAll(dueSoonPayments)}
              >
                Remind due soon ({dueSoonPayments.length})
              </ActionButton>
            )}

            {compact && onViewAll && (
              <Button type="button" variant="link" size="sm" onClick={onViewAll}>
                Full ledger →
              </Button>
            )}
          </div>
        </div>

        {/* At-a-Glance Progress Bar & Status Breakdown */}
        {occupiedRows.length > 0 && (
          <div className="mt-4 space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
              <span className="font-semibold text-[#161426] dark:text-white">
                <span className="text-violet-700 dark:text-violet-300 tabular-nums">
                  {paidRows.length} of {occupiedRows.length}
                </span>{' '}
                occupied {occupiedRows.length === 1 ? 'unit' : 'units'} paid ({totals.moneyPct}%)
              </span>
              <span className="tabular-nums text-[#5D5A73] dark:text-slate-400">
                <strong className="text-[#161426] dark:text-white">{kes(totals.collected)}</strong> of {kes(totals.expected)}
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-violet-200/60 dark:bg-white/10">
              <div
                className="h-full rounded-full bg-emerald-500 transition-all duration-500"
                style={{ width: `${Math.min(totals.moneyPct, 100)}%` }}
              />
            </div>

            {/* 4 Clickable Summary Tiles (desktop Rent & payments only; hidden on mobile & compact Overview to prevent KPI clutter) */}
            {!compact && (
            <div className="hidden grid-cols-2 gap-2 sm:grid sm:grid-cols-4">
              <SummaryTile
                active={filter === 'paid'}
                onClick={() => setFilter(filter === 'paid' ? 'all' : 'paid')}
                icon={CheckCircle2}
                tone="payments"
                label="Paid units"
                count={paidRows.length}
                amount={kes(totals.collected)}
              />
              <SummaryTile
                active={filter === 'overdue'}
                onClick={() => setFilter(filter === 'overdue' ? 'all' : 'overdue')}
                icon={AlertTriangle}
                tone="danger"
                label="Overdue"
                count={overdueRows.length}
                amount={kes(totals.overdue)}
              />
              <SummaryTile
                active={filter === 'due-soon'}
                onClick={() => setFilter(filter === 'due-soon' ? 'all' : 'due-soon')}
                icon={Clock}
                tone="maintenance"
                label="Due soon"
                count={dueSoonRows.length}
                amount={kes(totals.dueSoon)}
              />
              <SummaryTile
                active={filter === (verifyingRows.length > 0 ? 'verifying' : 'vacant')}
                onClick={() => {
                  const target: UnitRentFilter = verifyingRows.length > 0 ? 'verifying' : 'vacant';
                  setFilter(filter === target ? 'all' : target);
                }}
                icon={verifyingRows.length > 0 ? Sparkles : Home}
                tone={verifyingRows.length > 0 ? 'maintenance' : 'neutral'}
                label={verifyingRows.length > 0 ? 'To confirm' : 'Vacant units'}
                count={verifyingRows.length > 0 ? verifyingRows.length : vacantRows.length}
                amount={verifyingRows.length > 0 ? 'Codes to check' : 'Ready to let'}
              />
            </div>
            )}
          </div>
        )}
      </div>

      {/* Filter Pills + Search */}
      <div className="flex flex-col gap-2 border-b border-[#221844]/[0.06] px-4 py-2.5 dark:border-white/[0.06] sm:flex-row sm:items-center sm:justify-between sm:px-5 sm:py-3">
        {/* Phones: one Filter button instead of a sideways-scrolling chip row. */}
        <MobileFilterButton
          className="self-start sm:hidden"
          sections={[{ value: filter, defaultValue: 'all', onChange: (id) => setFilter(id as UnitRentFilter), options: filterChips }]}
        />
        <div className="no-scrollbar hidden max-w-full overflow-x-auto rounded-lg bg-zinc-100 p-0.5 sm:inline-flex dark:bg-white/[0.06]" role="tablist" aria-label="Filter units by rent status">
          {filterChips.map((chip) => {
            const active = filter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setFilter(chip.id)}
                className={`inline-flex shrink-0 cursor-pointer items-center rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  active
                    ? 'bg-white text-zinc-900 shadow-xs dark:bg-white/10 dark:text-white'
                    : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                }`}
              >
                {chip.label}
                <span className={`ml-1 tabular-nums ${active ? 'opacity-85' : 'opacity-65'}`}>{chip.count}</span>
              </button>
            );
          })}
        </div>

        {!compact && (rows.length > 4 || search.trim().length > 0) && (
          <SearchInput value={search} onChange={setSearch} placeholder="Search unit or tenant…" />
        )}
      </div>

      {/* Unit Rows */}
      {visibleRows.length === 0 ? (
        <EmptyBlock
          icon={<Building2 className="h-5 w-5" />}
          title={occupiedRows.length === 0 && filter !== 'vacant' ? 'No occupied units yet' : 'No units match this filter'}
          body={
            occupiedRows.length === 0 && filter !== 'vacant'
              ? 'Assign a tenant to any unit and MyBoma will generate monthly rent invoices and track payments here automatically.'
              : 'Switch tabs or clear your search to see other units.'
          }
        />
      ) : (
        <>
          <ul className="divide-y divide-[#221844]/[0.06] dark:divide-white/[0.06]">
            {visibleRows.map((row) => {
              const p = row.payment;
              const isVerifying = row.status === 'verifying';
              const hasActionButtons = Boolean(
                (p && (row.status === 'overdue' || row.status === 'due-soon' || isVerifying)) ||
                (row.status === 'vacant' && onAssign),
              );
              const amountText = kes(
                row.status === 'paid' || row.status === 'vacant' || row.status === 'unbilled'
                  ? row.amount
                  : Math.max(0, row.amount - row.paid),
              );
              return (
                <li
                  key={row.property.id}
                  className="relative flex flex-col gap-2.5 px-4 py-3 transition-colors hover:bg-[#F8F7FC] dark:hover:bg-white/[0.02] sm:flex-row sm:items-center sm:justify-between sm:gap-3 sm:px-5 sm:py-3.5"
                >
                  {hasActionButtons && (
                    <button
                      type="button"
                      onClick={() => {
                        setSheetRow(row);
                        setSheetOpen(true);
                      }}
                      aria-label={`Actions for ${row.property.title}`}
                      className="absolute inset-0 z-[1] active:bg-zinc-900/[0.03] sm:hidden dark:active:bg-white/[0.04]"
                    />
                  )}
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <span
                      className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-xs font-bold ${
                        row.status === 'paid'
                          ? 'bg-violet-100 text-violet-700 dark:bg-violet-500/20 dark:text-violet-300'
                          : row.status === 'overdue'
                            ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300'
                            : row.status === 'verifying' || row.status === 'due-soon'
                              ? 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300'
                              : 'bg-slate-100 text-slate-500 dark:bg-white/10 dark:text-slate-400'
                      }`}
                    >
                      {row.property.unitNumber ? row.property.unitNumber.slice(0, 4) : <Home className="h-4 w-4" />}
                    </span>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                          <p className="truncate text-sm font-semibold text-[#161426] dark:text-white">
                            {row.property.title}
                            {row.property.unitNumber && !row.property.title.includes(row.property.unitNumber)
                              ? ` · Unit ${row.property.unitNumber}`
                              : ''}
                          </p>
                          <StatusPill status={row.status === 'unbilled' ? 'pending' : row.status} />
                        </div>
                        {/* Mobile inline right-aligned amount: eliminates extra divider row on paid/vacant rows */}
                        <span className="flex shrink-0 items-center gap-0.5 text-right text-sm font-bold tabular-nums text-[#161426] dark:text-white sm:hidden">
                          <span>
                            {amountText}
                            {row.status === 'vacant' && <span className="text-[11px] font-normal text-[#8A86A1]">/mo</span>}
                          </span>
                          {hasActionButtons && <ChevronRight className="-mr-1 h-4 w-4 text-zinc-400" />}
                        </span>
                      </div>

                      <p className="mt-0.5 truncate text-xs text-[#5D5A73] dark:text-slate-400">
                        <span className="font-medium text-[#161426] dark:text-slate-200">{row.tenantLabel}</span>
                        {row.paid > 0 && row.status !== 'paid' && (
                          <span className="sm:hidden"> · of {kes(row.amount)}</span>
                        )}
                        {row.status === 'paid' && p && (
                          <>
                            {' · '}Paid {shortDate(p.paidAt || p.dueDate)}
                            {formatProviderLabel(p) ? ` via ${formatProviderLabel(p)}` : ''}
                          </>
                        )}
                        {row.status === 'overdue' && p && (
                          <>
                            {' · '}
                            <span className="font-semibold text-rose-600 dark:text-rose-400">
                              {row.lateDays === 0 ? 'Due today' : `${row.lateDays} ${row.lateDays === 1 ? 'day' : 'days'} overdue`}
                            </span>
                            {' · '}Due {shortDate(p.dueDate)}
                          </>
                        )}
                        {row.status === 'due-soon' && p && (
                          <>
                            {' · '}
                            <span className="font-medium text-amber-700 dark:text-amber-300">
                              {row.daysUntilDue === 0
                                ? 'Due today'
                                : row.daysUntilDue && row.daysUntilDue > 0
                                  ? `Due in ${row.daysUntilDue} ${row.daysUntilDue === 1 ? 'day' : 'days'}`
                                  : `Due ${shortDate(p.dueDate)}`}
                            </span>
                            {' · '}
                            {shortDate(p.dueDate)}
                          </>
                        )}
                        {isVerifying && (
                          <>
                            {' · '}
                            <span className="font-semibold text-amber-700 dark:text-amber-300">
                              {row.submittedReceipt || 'Tenant submitted receipt (review & confirm)'}
                            </span>
                          </>
                        )}
                        {row.status === 'vacant' && <> · {row.property.location}</>}
                        {row.status === 'unbilled' && <> · Invoice will generate on next billing cycle</>}
                      </p>
                    </div>
                  </div>

                  <div className="hidden flex-wrap items-center justify-end gap-2 sm:flex sm:shrink-0">
                    <span className="hidden text-sm font-bold tabular-nums text-[#161426] dark:text-white sm:inline">
                      {amountText}
                      {row.paid > 0 && row.status !== 'paid' && <span className="ml-1 text-xs font-normal text-[#8A86A1]">of {kes(row.amount)}</span>}
                      {row.status === 'vacant' && <span className="text-xs font-normal text-[#8A86A1]">/mo</span>}
                    </span>

                    {p && (row.status === 'overdue' || row.status === 'due-soon') && (
                      <div className="flex items-center gap-1.5">
                        <ActionButton
                          size="sm"
                          variant="secondary"
                          icon={<Send className="h-3.5 w-3.5" />}
                          loading={isBusy(`remind-${p.id}`)}
                          onClick={() => onRemind(p)}
                        >
                          Remind
                        </ActionButton>
                        <ActionButton
                          size="sm"
                          variant="success"
                          loading={isBusy(`cash-${p.id}`)}
                          onClick={() => (onRecordPayment ? onRecordPayment(p) : onRecordCash(p))}
                        >
                          {onRecordPayment ? 'Record payment' : 'Mark paid'}
                        </ActionButton>
                      </div>
                    )}

                    {p && isVerifying && (
                      <div className="flex items-center gap-1.5">
                        {onRejectPayment && (
                          <ActionButton
                            size="sm"
                            variant="secondary"
                            icon={<XCircle className="h-3.5 w-3.5" />}
                            loading={isBusy(`reject-${p.id}`)}
                            onClick={() => onRejectPayment(p)}
                          >
                            Reject
                          </ActionButton>
                        )}
                        <ActionButton
                          size="sm"
                          variant="success"
                          icon={<CheckCircle2 className="h-3.5 w-3.5" />}
                          loading={isBusy(`cash-${p.id}`)}
                          onClick={() => onRecordCash(p)}
                        >
                          Confirm paid
                        </ActionButton>
                      </div>
                    )}

                    {row.status === 'vacant' && onAssign && (
                      <ActionButton
                        size="sm"
                        variant="secondary"
                        icon={<UserPlus className="h-3.5 w-3.5" />}
                        onClick={() => onAssign(row.property)}
                      >
                        Assign tenant
                      </ActionButton>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>

          {compact && filtered.length > 6 && onViewAll && (
            <div className="border-t border-[#221844]/[0.06] px-4 py-3 text-center dark:border-white/[0.06]">
              <Button type="button" variant="link" size="sm" onClick={onViewAll}>
                View all {filtered.length} units in Rent &amp; payments →
              </Button>
            </div>
          )}

          {!compact && (
            <div className="px-4 pb-4 sm:px-5">
              <Pagination {...pager} onPageChange={pager.setPage} label="units" />
            </div>
          )}
        </>
      )}

      {sheetRow && (
        <RowActionsSheet
          open={sheetOpen}
          onOpenChange={setSheetOpen}
          row={sheetRow}
          onRemind={onRemind}
          onRecordCash={onRecordCash}
          onRecordPayment={onRecordPayment}
          onRejectPayment={onRejectPayment}
          onAssign={onAssign}
        />
      )}
    </Panel>
  );
}

/** Phone sheet with one unit's rent actions (the same handlers as the desktop row buttons). */
function RowActionsSheet({
  open,
  onOpenChange,
  row,
  onRemind,
  onRecordCash,
  onRecordPayment,
  onRejectPayment,
  onAssign,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  row: UnitRentRow;
  onRemind: (payment: RentPayment) => void;
  onRecordCash: (payment: RentPayment) => void;
  onRecordPayment?: (payment: RentPayment) => void;
  onRejectPayment?: (payment: RentPayment) => void;
  onAssign?: (property: Property) => void;
}) {
  const p = row.payment;
  const owed = Math.max(0, row.amount - row.paid);
  const description =
    row.status === 'vacant'
      ? `Vacant · ${kes(row.amount)}/mo`
      : row.status === 'verifying'
        ? `${row.tenantLabel} · ${row.submittedReceipt || 'Sent a payment code'}`
        : `${row.tenantLabel} · ${kes(owed)} ${row.status === 'overdue' ? 'overdue' : 'due'}`;
  return (
    <BottomSheet
      open={open}
      onOpenChange={onOpenChange}
      title={`${row.property.title}${row.property.unitNumber && !row.property.title.includes(row.property.unitNumber) ? ` · Unit ${row.property.unitNumber}` : ''}`}
      description={description}
    >
      {p && (row.status === 'overdue' || row.status === 'due-soon') && (
        <>
          <SheetAction
            icon={Wallet}
            tone="payments"
            label={onRecordPayment ? 'Record payment' : 'Mark paid'}
            hint={onRecordPayment ? 'Amount, method and reference' : `Record ${kes(owed)} as received`}
            onSelect={() => (onRecordPayment ? onRecordPayment(p) : onRecordCash(p))}
          />
          <SheetAction icon={Send} tone="invites" label="Send reminder" hint="By email, push and in-app notice" onSelect={() => onRemind(p)} />
        </>
      )}
      {p && row.status === 'verifying' && (
        <>
          <SheetAction icon={CheckCircle2} tone="payments" label="Confirm paid" hint="The tenant gets a receipt" onSelect={() => onRecordCash(p)} />
          {onRejectPayment && (
            <SheetAction icon={XCircle} tone="danger" label="Reject" hint="Ask the tenant to send the right code" danger onSelect={() => onRejectPayment(p)} />
          )}
        </>
      )}
      {row.status === 'vacant' && onAssign && (
        <SheetAction icon={UserPlus} tone="tenants" label="Assign tenant" hint="Move a tenant into this unit" onSelect={() => onAssign(row.property)} />
      )}
    </BottomSheet>
  );
}

function SummaryTile({
  active,
  onClick,
  icon,
  tone,
  label,
  count,
  amount,
}: {
  active: boolean;
  onClick: () => void;
  icon: LucideIcon;
  tone: TileTone;
  label: string;
  count: number;
  amount: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-xl border p-2.5 text-left transition sm:p-3 ${
        active
          ? 'border-[#5B21B6] bg-violet-50/60 ring-2 ring-violet-500/20 dark:border-violet-400 dark:bg-violet-500/10'
          : 'border-[#221844]/[0.08] bg-white hover:border-violet-300 dark:border-white/[0.08] dark:bg-[#181922]'
      }`}
    >
      <div className="flex items-center justify-between gap-1.5">
        <span className="truncate text-[11px] font-medium text-[#5D5A73] dark:text-slate-400">{label}</span>
        <IconTile icon={icon} tone={tone} size="sm" />
      </div>
      <p className="mt-1.5 text-lg font-bold tabular-nums leading-none text-[#161426] dark:text-white">{count}</p>
      <p className="mt-1 truncate text-[11px] font-medium tabular-nums text-[#5D5A73] dark:text-slate-400">{amount}</p>
    </button>
  );
}
