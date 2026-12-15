import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { LucideIcon } from 'lucide-react';
import { BarChart3, CheckCircle2, ChevronDown, Download, FileDown, FileText, Gauge, Hourglass, Inbox, Plus, Receipt, Send, Settings2, Wallet, XCircle } from 'lucide-react';
import type { TileTone } from '@/components/ui/icon-tile';
import { SectionGrid } from '../ui-mobile/SectionGrid';
import { SectionTabs } from '@/components/ui/section-tabs';
import { Pagination, usePagination } from '@/components/ui/pagination';
import { invoiceBalance, nonDepositCollected } from '../../../../shared/billing';
import { getArrearsAgingReport, getMyMpesaStk, type ArrearsAgingBucket } from '../../lib/api';
import { downloadReceiptPdf } from '../../lib/receiptPdf';
import { PlanLockedBadge, UpgradeHint, openPlanAndBilling, usePlanPerks } from '../PlanLockedBadge';
import { perkTierLabel } from '../../../../shared/landlordSubscription';
import type { UserProfile } from '../../App';
import type { Booking, Building, Expense, Property, RentPayment } from './types';
import { ActionButton, EmptyBlock, FilterChips, Panel, SearchInput, StatusPill, daysLate, isLate, kes, shortDate } from './ui';
import UnitRentBoard from './UnitRentBoard';
import InvoiceActionsDialog, { InvoiceBreakdown, type InvoiceAction } from './billing/InvoiceActionsDialog';
import PaybillInbox from './billing/PaybillInbox';
import MeterReadingsPanel from './billing/MeterReadingsPanel';
import BillingSetup from './billing/BillingSetup';
import ReportsPanel from './billing/ReportsPanel';
import OwnerStatementsPanel from './billing/OwnerStatementsPanel';

type Filter = 'all' | 'unpaid' | 'late' | 'verifying' | 'paid';
type Section = 'invoices' | 'paybill' | 'meters' | 'reports' | 'aging' | 'owners' | 'setup';

interface PaymentsTabProps {
  profile: UserProfile;
  buildings: Building[];
  /** Super-admin account selection; undefined for a landlord's own view. */
  accountIds?: string[];
  onRefresh: () => void;
  properties: Property[];
  payments: RentPayment[];
  expenses: Expense[];
  bookings: Booking[];
  depositsHeldTotal?: number;
  tenantName: (emailOrId: string) => string;
  propertyName: (id: string) => string;
  isBusy: (key: string) => boolean;
  onRemind: (payment: RentPayment) => void;
  onRemindAll: (payments: RentPayment[]) => void;
  onRecordCash: (payment: RentPayment) => void;
  onRejectCash?: (payment: RentPayment) => void;
  onAssignProperty: (property: Property) => void;
  onRecordExpense: () => void;
  onOpenSettings?: () => void;
}

const csvCell = (value: unknown) => {
  const text = String(value ?? '');
  const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
};

const PROVIDERS: Record<string, string> = { mpesa: 'M-Pesa', pesapal: 'Card', stripe: 'Card', manual: 'Cash' };
const methodLabelFor = (p: RentPayment) => {
  const m = String(p.paymentMetadata?.method || p.paymentMetadata?.submittedMethod || '').toLowerCase();
  if (m === 'bank') return 'Bank transfer';
  if (m === 'mpesa') return 'M-Pesa';
  if (m === 'cash') return 'Cash';
  return p.paymentProvider ? PROVIDERS[p.paymentProvider] ?? p.paymentProvider : '';
};

/** Branded PDF receipt for a paid invoice (Starter and up). */
const downloadInvoiceReceipt = (payment: RentPayment, tenant: string, unit: string) => {
  const reference = `MB-RENT-${payment.id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8).toUpperCase()}`;
  const lines = payment.lineItems?.length
    ? payment.lineItems.map((line) => ({ description: line.description || line.kind, detail: unit, amount: Number(line.amount || 0) }))
    : [{ description: `Rent (${new Date(payment.dueDate).toLocaleDateString('en-KE', { month: 'long', year: 'numeric' })})`, detail: unit, amount: Number(payment.amount) }];
  return downloadReceiptPdf({
    title: 'Rent receipt',
    receiptNumber: reference,
    issuedAt: payment.paidAt,
    status: 'Paid',
    billedTo: { name: tenant, extra: [unit] },
    items: lines,
    meta: [
      ['Due date', shortDate(payment.dueDate)],
      ['Paid on', shortDate(payment.paidAt)],
      ['Paid with', methodLabelFor(payment) || 'Not recorded'],
      ['Reference', reference],
    ],
    fileName: `MyBoma-receipt-${reference}`,
  });
};

const AGING_COLUMNS: Array<{ id: ArrearsAgingBucket; label: string }> = [
  { id: 'current', label: 'Not yet due' },
  { id: '1-30', label: '1 to 30 days' },
  { id: '31-60', label: '31 to 60 days' },
  { id: '61-90', label: '61 to 90 days' },
  { id: '90+', label: 'Over 90 days' },
];

/** Arrears aging per tenant and unit (Pro and up). */
function ArrearsAgingPanel({ accountIds }: { accountIds?: string[] }) {
  const { data, isPending, error } = useQuery({
    queryKey: ['landlord', 'reports', 'arrears-aging', accountIds?.join(',') ?? 'own'],
    queryFn: () => getArrearsAgingReport(accountIds),
  });
  if (error) return <EmptyBlock title="Could not load the arrears report" body={(error as Error).message} />;
  if (isPending || !data) return <EmptyBlock title="Loading arrears" body="Adding up open balances by age." />;
  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {[...AGING_COLUMNS, { id: 'total' as const, label: 'Total owed' }].map((col) => (
          <div key={col.id} className={`rounded-xl border border-[#221844]/[0.09] bg-white p-3.5 dark:border-white/[0.08] dark:bg-[#181922] ${col.id === 'total' ? 'finance-highlight' : 'stat-tint'}`}>
            <p className="truncate text-xs text-[#5D5A73] dark:text-slate-400">{col.label}</p>
            <p className={`mt-1.5 text-lg font-bold tabular-nums ${col.id === '90+' || col.id === '61-90' ? 'text-rose-600 dark:text-rose-400' : 'text-[#161426] dark:text-white'}`}>
              {kes(data.totals[col.id])}
            </p>
          </div>
        ))}
      </div>
      <Panel title={`Arrears by tenant (as of ${shortDate(data.asOf)})`}>
        {data.rows.length === 0 ? (
          <EmptyBlock icon={<Receipt className="h-5 w-5" />} title="No open balances" body="Every tenant is up to date." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[44rem] text-sm">
              <thead>
                <tr className="border-b border-[#221844]/[0.07] text-left text-xs text-[#5D5A73] dark:border-white/[0.07] dark:text-slate-400">
                  <th className="px-4 py-2.5 font-medium sm:px-5">Tenant</th>
                  {AGING_COLUMNS.map((col) => (
                    <th key={col.id} className="px-3 py-2.5 text-right font-medium">{col.label}</th>
                  ))}
                  <th className="px-4 py-2.5 text-right font-medium sm:px-5">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#221844]/[0.06] dark:divide-white/[0.06]">
                {data.rows.map((row) => (
                  <tr key={`${row.propertyId}-${row.tenant}`}>
                    <td className="px-4 py-3 sm:px-5">
                      <p className="truncate font-medium text-[#161426] dark:text-white">{row.tenant || 'No tenant'}</p>
                      <p className="truncate text-xs text-[#5D5A73] dark:text-slate-400">
                        {row.unit}
                        {row.oldestDaysOverdue > 0 ? ` · oldest ${row.oldestDaysOverdue} days late` : ''}
                      </p>
                    </td>
                    {AGING_COLUMNS.map((col) => (
                      <td key={col.id} className={`px-3 py-3 text-right tabular-nums ${row.buckets[col.id] > 0 ? 'text-[#161426] dark:text-white' : 'text-[#8A86A1]'}`}>
                        {row.buckets[col.id] > 0 ? kes(row.buckets[col.id]) : '-'}
                      </td>
                    ))}
                    <td className="px-4 py-3 text-right font-semibold tabular-nums text-[#161426] dark:text-white sm:px-5">{kes(row.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}

export default function PaymentsTab(props: PaymentsTabProps) {
  const { properties, payments, expenses, bookings } = props;
  const [section, setSection] = useState<Section>('invoices');
  const [invoiceView, setInvoiceView] = useState<'board' | 'ledger'>('board');
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const [invoiceAction, setInvoiceAction] = useState<InvoiceAction>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const { data: mpesa } = useQuery({ queryKey: ['me', 'mpesa-stk'], queryFn: getMyMpesaStk, enabled: !props.accountIds });
  // Plan perks; a super admin inspecting other accounts (accountIds) is an admin and has them all.
  const plan = usePlanPerks(props.profile);
  const openPlans = () => openPlanAndBilling(props.onOpenSettings);

  const now = new Date();
  const inThisMonth = (value?: string | null) => {
    if (!value) return false;
    const d = new Date(value);
    return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
  };

  const summary = useMemo(() => {
    const paidThisMonth = payments.filter((p) => p.status === 'paid' && inThisMonth(p.paidAt || p.dueDate));
    const unpaid = payments.filter((p) => p.status !== 'paid');
    // Money received this month excluding refundable security deposits (CRIT-09):
    // part payments on open invoices + net rent on invoices settled this month.
    const receipts = (p: RentPayment) =>
      (Array.isArray(p.paymentMetadata?.receipts) ? (p.paymentMetadata!.receipts as Array<{ amount?: number; receivedAt?: string }>) : []);
    const receivedThisMonth = (p: RentPayment) => {
      const monthReceipts = receipts(p).filter((r) => inThisMonth(r.receivedAt)).reduce((s, r) => s + Number(r.amount || 0), 0);
      const raw = monthReceipts > 0 ? monthReceipts : inThisMonth(p.paidAt || p.dueDate) ? Number(p.amountPaid || 0) : 0;
      return nonDepositCollected({ ...p, amountPaid: raw });
    };
    const receivedEarlier = (p: RentPayment) => receipts(p).filter((r) => r.receivedAt && !inThisMonth(r.receivedAt)).reduce((s, r) => s + Number(r.amount || 0), 0);
    return {
      received:
        paidThisMonth.reduce(
          (s, p) => s + Math.max(0, nonDepositCollected({ ...p, amountPaid: Number(p.amount || 0) }) - receivedEarlier(p)),
          0,
        ) +
        unpaid.reduce((s, p) => s + receivedThisMonth(p), 0),
      unpaid: unpaid.reduce((s, p) => s + invoiceBalance(p), 0),
      late: payments.filter(isLate).reduce((s, p) => s + invoiceBalance(p), 0),
      expenses: expenses.filter((e) => inThisMonth(e.expenseDate)).reduce((s, e) => s + Number(e.amount || 0), 0),
      shortStays: bookings.filter((b) => b.status === 'confirmed' && inThisMonth(b.startDate)).reduce((s, b) => s + Number(b.totalPrice || 0), 0),
    };
  }, [payments, expenses, bookings]);

  const verifyingCount = useMemo(() => payments.filter((p) => p.status === 'verifying').length, [payments]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return payments.filter((p) => {
      if (filter === 'paid' && p.status !== 'paid') return false;
      if (filter === 'unpaid' && p.status === 'paid') return false;
      if (filter === 'late' && !isLate(p)) return false;
      if (filter === 'verifying' && p.status !== 'verifying') return false;
      if (!q) return true;
      return [props.tenantName(p.tenantId), p.tenantId, props.propertyName(p.propertyId)].some((v) => v.toLowerCase().includes(q));
    });
  }, [payments, filter, search]);

  const { pageItems, ...pager } = usePagination(filtered, 10);
  const expensePager = usePagination(expenses, 8);

  const exportCsv = () => {
    const header = ['Tenant', 'Property', 'Amount (KSh)', 'Paid (KSh)', 'Balance (KSh)', 'Due date', 'Status', 'Paid on', 'Paid by'];
    const rows = filtered.map((p) => [
      props.tenantName(p.tenantId), props.propertyName(p.propertyId), p.amount, p.amountPaid ?? 0, invoiceBalance(p), p.dueDate, p.status,
      p.paidAt ? new Date(p.paidAt).toISOString().slice(0, 10) : '', p.paymentProvider ? PROVIDERS[p.paymentProvider] ?? p.paymentProvider : '',
    ]);
    const csv = [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `myboma-rent-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const cards = [
    { label: 'Received this month', value: summary.received },
    { label: 'Still unpaid', value: summary.unpaid },
    { label: 'Overdue', value: summary.late },
    { label: 'Expenses this month', value: summary.expenses },
    ...(Number(props.depositsHeldTotal || 0) > 0 ? [{ label: 'Deposits held (refundable)', value: Number(props.depositsHeldTotal || 0) }] : []),
    ...(bookings.length ? [{ label: 'Short-stay income', value: summary.shortStays }] : []),
  ];

  const isAgencyOrAdmin = Boolean(
    props.profile.role === 'admin' || props.profile.isAdmin || props.profile.isSuperAdmin || props.accountIds,
  );
  const sectionTabs: Array<{ id: Section; label: string; icon: LucideIcon; tone: TileTone; locked?: boolean }> = [
    { id: 'invoices', label: 'Invoices', icon: Receipt, tone: 'payments' },
    { id: 'paybill', label: 'Payment inbox', icon: Inbox, tone: 'invites' },
    { id: 'meters', label: 'Meter readings', icon: Gauge, tone: 'meters' },
    { id: 'reports', label: 'Reports', icon: BarChart3, tone: 'reports' },
    { id: 'aging', label: 'Arrears aging', icon: Hourglass, tone: 'maintenance', locked: !plan.has('arrearsReports') },
    ...(isAgencyOrAdmin && plan.has('ownerStatements')
      ? [{ id: 'owners' as const, label: 'Owner statements', icon: FileText, tone: 'revenue' as TileTone }]
      : []),
    // Billing rules belong to the signed-in landlord, not to accounts a super admin inspects.
    ...(!props.accountIds ? [{ id: 'setup' as const, label: 'Billing setup', icon: Settings2, tone: 'settings' as TileTone }] : []),
  ];

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-bold tracking-tight text-[#161426] dark:text-white sm:text-2xl">Rent &amp; payments</h1>
          <p className="hidden text-xs text-[#5D5A73] dark:text-slate-400 sm:block sm:text-sm">
            Monthly invoices run automatically. Direct M-Pesa &amp; bank payments update balances and receipts in real time.
          </p>
        </div>
        {section === 'invoices' && (
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {payments.length > 0 && (
              <ActionButton size="sm" variant="secondary" icon={<Download className="h-3.5 w-3.5" />} onClick={exportCsv}>
                <span className="hidden sm:inline">Export CSV</span>
                <span className="sm:hidden">CSV</span>
              </ActionButton>
            )}
            <ActionButton size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={props.onRecordExpense}>
              <span className="hidden sm:inline">Record expense</span>
              <span className="sm:hidden">Expense</span>
            </ActionButton>
          </div>
        )}
      </div>

      {/* Phones: every section as a visible shortcut; wider screens: underlined tabs */}
      <SectionGrid<Section> sections={sectionTabs} value={section} onChange={setSection} className="sm:hidden" />
      <SectionTabs<Section>
        tabs={sectionTabs.map(({ id, label }) => ({ id, label }))}
        value={section}
        onChange={setSection}
        className="hidden sm:flex"
      />

      {section === 'paybill' && (
        <PaybillInbox
          properties={properties}
          accountIds={props.accountIds}
          matchingEnabled={Boolean(mpesa?.paybillMatchingSince) || Boolean(props.accountIds)}
          tenantName={props.tenantName}
          propertyName={props.propertyName}
          onChanged={props.onRefresh}
          onOpenSetup={() => setSection('setup')}
        />
      )}
      {section === 'meters' && (
        <MeterReadingsPanel
          properties={properties}
          buildings={props.buildings}
          accountIds={props.accountIds}
          propertyName={props.propertyName}
          tenantName={props.tenantName}
          onChanged={props.onRefresh}
        />
      )}
      {section === 'reports' && <ReportsPanel accountIds={props.accountIds} />}
      {section === 'aging' &&
        (plan.has('arrearsReports') ? (
          <ArrearsAgingPanel accountIds={props.accountIds} />
        ) : (
          <div className="space-y-3">
            <UpgradeHint perk="arrearsReports" text="See who owes what, grouped by how many days late." onNavigate={props.onOpenSettings} />
            <EmptyBlock icon={<Receipt className="h-5 w-5" />} title="Arrears aging report" body="Every open balance per tenant and unit, split into 1 to 30, 31 to 60, 61 to 90 and 90+ days late." />
          </div>
        ))}
      {section === 'owners' && <OwnerStatementsPanel accountIds={props.accountIds} currentUid={props.profile.uid} />}
      {section === 'setup' && (
        <BillingSetup profile={props.profile} properties={properties} buildings={props.buildings} propertyName={props.propertyName} onChanged={props.onRefresh} onOpenSettings={props.onOpenSettings} />
      )}

      <InvoiceActionsDialog
        action={invoiceAction}
        tenantName={props.tenantName}
        propertyName={props.propertyName}
        onClose={() => setInvoiceAction(null)}
        onDone={(message) => {
          toast.success(message);
          props.onRefresh();
        }}
      />

      {section === 'invoices' && (
      <>

      {/* Mobile compact 1-card summary bar (replaces 5 stacked KPI cards on phones) */}
      <div className="rounded-xl border border-[#221844]/[0.09] bg-white p-3.5 dark:border-white/[0.08] dark:bg-[#181922] sm:hidden">
        <div className="grid grid-cols-2 divide-x divide-[#221844]/[0.08] dark:divide-white/[0.08]">
          <div className="pr-3">
            <p className="text-[11px] font-medium text-[#5D5A73] dark:text-slate-400">Received this month</p>
            <p className="mt-1 text-lg font-bold tabular-nums text-[#161426] dark:text-white">{kes(summary.received)}</p>
          </div>
          <div className="pl-3">
            <p className="text-[11px] font-medium text-[#5D5A73] dark:text-slate-400">Still unpaid</p>
            <p className="mt-1 text-lg font-bold tabular-nums text-[#161426] dark:text-white">{kes(summary.unpaid)}</p>
          </div>
        </div>
        {(summary.late > 0 || summary.expenses > 0 || Number(props.depositsHeldTotal || 0) > 0) && (
          <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-[#221844]/[0.06] pt-2 text-[11px] text-[#5D5A73] dark:border-white/[0.06] dark:text-slate-400">
            {summary.late > 0 && (
              <span className="font-semibold text-rose-600 dark:text-rose-400">Overdue {kes(summary.late)}</span>
            )}
            {summary.expenses > 0 && <span>Expenses {kes(summary.expenses)}</span>}
            {Number(props.depositsHeldTotal || 0) > 0 && (
              <span>Deposits {kes(Number(props.depositsHeldTotal || 0))}</span>
            )}
          </div>
        )}
      </div>

      {/* Desktop multi-card KPI strip */}
      <div className={`hidden gap-4 sm:grid sm:grid-cols-2 ${cards.length >= 5 ? 'lg:grid-cols-5' : 'lg:grid-cols-4'}`}>
        {cards.map((card) => (
          <div key={card.label} className={`rounded-xl border border-[#221844]/[0.09] bg-white p-5 dark:border-white/[0.08] dark:bg-[#181922] ${card.label === 'Received this month' ? 'finance-highlight' : 'stat-tint'}`}>
            <p className="truncate text-sm text-[#5D5A73] dark:text-slate-400">{card.label}</p>
            <p className="mt-2 text-xl font-bold tabular-nums text-[#161426] dark:text-white">{kes(card.value)}</p>
          </div>
        ))}
      </div>

      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex rounded-lg bg-zinc-100 p-0.5 dark:bg-white/[0.06]" role="tablist" aria-label="Invoice view mode">
          <button
            type="button"
            role="tab"
            aria-selected={invoiceView === 'board'}
            onClick={() => setInvoiceView('board')}
            className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
              invoiceView === 'board'
                ? 'bg-white text-zinc-900 shadow-xs dark:bg-white/10 dark:text-white'
                : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
            }`}
          >
            Unit board
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={invoiceView === 'ledger'}
            onClick={() => setInvoiceView('ledger')}
            className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
              invoiceView === 'ledger'
                ? 'bg-white text-zinc-900 shadow-xs dark:bg-white/10 dark:text-white'
                : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
            }`}
          >
            Invoice ledger ({payments.length})
          </button>
        </div>
      </div>

      {/* Full Unit-by-Unit Rent Status Board with Month Picker + Bulk Reminders */}
      {invoiceView === 'board' && (
      <UnitRentBoard
        properties={properties}
        payments={payments}
        tenantName={props.tenantName}
        isBusy={props.isBusy}
        onRemind={props.onRemind}
        onRemindAll={props.onRemindAll}
        onRecordCash={props.onRecordCash}
        onRejectPayment={props.onRejectCash}
        onRecordPayment={(payment) => setInvoiceAction({ mode: 'payment', payment })}
        onAssign={props.onAssignProperty}
      />
      )}

      {/* Full Invoice Ledger */}
      {invoiceView === 'ledger' && (
      <Panel title="All rent invoices">
        <div className="flex flex-col gap-3 border-b border-[#221844]/[0.07] px-4 py-3.5 lg:flex-row lg:items-center lg:justify-between dark:border-white/[0.07] sm:px-5">
          <FilterChips
            value={filter}
            onChange={setFilter}
            options={[
              { id: 'all', label: 'All', count: payments.length },
              { id: 'unpaid', label: 'Unpaid', count: payments.filter((p) => p.status !== 'paid').length },
              { id: 'late', label: 'Overdue', count: payments.filter(isLate).length },
              ...(verifyingCount > 0 ? [{ id: 'verifying' as const, label: 'Confirm', count: verifyingCount }] : []),
              { id: 'paid', label: 'Paid', count: payments.filter((p) => p.status === 'paid').length },
            ]}
          />
          <SearchInput value={search} onChange={setSearch} placeholder="Search tenant or property" />
        </div>

        {filtered.length === 0 ? (
          <EmptyBlock
            icon={<Receipt className="h-5 w-5" />}
            title={payments.length ? 'Nothing matches' : 'No invoices yet'}
            body={payments.length ? 'Try a different filter.' : 'Invoices appear here once a tenant is assigned to a unit.'}
          />
        ) : (
          <>
            <ul className="divide-y divide-[#221844]/[0.06] dark:divide-white/[0.06]">
              {pageItems.map((payment) => {
                const late = isLate(payment);
                const isVerifying = payment.status === 'verifying';
                const balance = invoiceBalance(payment);
                const partPaid = payment.status !== 'paid' && Number(payment.amountPaid || 0) > 0;
                const itemised = (payment.lineItems?.length ?? 0) > 1;
                const submittedReceipt =
                  typeof payment.paymentMetadata?.submittedReceipt === 'string'
                    ? payment.paymentMetadata.submittedReceipt
                    : null;
                return (
                  <li key={payment.id} className="px-4 py-4 sm:px-5">
                   <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate text-sm font-semibold text-[#161426] dark:text-white">{props.tenantName(payment.tenantId)}</p>
                        <StatusPill status={isVerifying ? 'verifying' : late ? 'overdue' : payment.status} />
                        {partPaid && (
                          <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-semibold text-sky-700 dark:bg-sky-500/15 dark:text-sky-300">
                            Part-paid {kes(payment.amountPaid || 0)}
                          </span>
                        )}
                        {payment.invoiceType === 'move_in' && Number(payment.depositPortion || 0) > 0 && (
                          <span className="rounded-full bg-violet-50 px-2 py-0.5 text-[10px] font-semibold text-violet-700 dark:bg-violet-500/15 dark:text-violet-300">
                            Move-in (incl. {kes(payment.depositPortion || 0)} deposit)
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 truncate text-xs text-[#5D5A73] dark:text-slate-400">
                        {props.propertyName(payment.propertyId)} · due {shortDate(payment.dueDate)}
                        {payment.status === 'paid'
                          ? ` · paid ${shortDate(payment.paidAt)}${methodLabelFor(payment) ? ` by ${methodLabelFor(payment)}` : ''}`
                          : isVerifying && submittedReceipt
                            ? ` · ${submittedReceipt}`
                            : late
                              ? ` · ${daysLate(payment.dueDate)} days late`
                              : ''}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2.5 sm:shrink-0 sm:justify-end">
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 text-right text-sm font-semibold tabular-nums text-[#161426] dark:text-white"
                        onClick={() => setExpanded(expanded === payment.id ? null : payment.id)}
                        aria-expanded={expanded === payment.id}
                        title="Show charges"
                      >
                        {payment.status === 'paid' ? kes(payment.amount) : kes(balance)}
                        {partPaid && <span className="text-xs font-normal text-[#5D5A73]">of {kes(payment.amount)}</span>}
                        <ChevronDown className={`h-3.5 w-3.5 text-[#8A86A1] transition ${expanded === payment.id ? 'rotate-180' : ''} ${itemised || partPaid ? '' : 'opacity-50'}`} />
                      </button>
                      {payment.status === 'paid' && (
                        <ActionButton
                          size="sm"
                          variant="ghost"
                          icon={<FileDown className="h-3.5 w-3.5" />}
                          onClick={() => {
                            if (!plan.has('pdfReceipts')) {
                              toast.info(`PDF receipts come with the ${perkTierLabel('pdfReceipts')} plan.`, { action: { label: 'See plans', onClick: openPlans } });
                              return;
                            }
                            downloadInvoiceReceipt(payment, props.tenantName(payment.tenantId), props.propertyName(payment.propertyId)).catch(() =>
                              toast.error('Could not create the PDF receipt.'),
                            );
                          }}
                        >
                          Receipt
                          {!plan.has('pdfReceipts') && <PlanLockedBadge perk="pdfReceipts" className="ml-1" />}
                        </ActionButton>
                      )}
                      {payment.status !== 'paid' && (
                        <div className="flex flex-wrap gap-2">
                          {!isVerifying && (
                            <ActionButton size="sm" variant="secondary" icon={<Send className="h-3.5 w-3.5" />} loading={props.isBusy(`remind-${payment.id}`)} onClick={() => props.onRemind(payment)}>
                              Remind
                            </ActionButton>
                          )}
                          {isVerifying ? (
                            <>
                              {props.onRejectCash && (
                                <ActionButton size="sm" variant="secondary" icon={<XCircle className="h-3.5 w-3.5" />} loading={props.isBusy(`reject-${payment.id}`)} onClick={() => props.onRejectCash!(payment)}>
                                  Reject
                                </ActionButton>
                              )}
                              <ActionButton size="sm" variant="success" icon={<CheckCircle2 className="h-3.5 w-3.5" />} loading={props.isBusy(`cash-${payment.id}`)} onClick={() => props.onRecordCash(payment)}>
                                Confirm paid
                              </ActionButton>
                            </>
                          ) : (
                            <ActionButton size="sm" variant="success" icon={<Wallet className="h-3.5 w-3.5" />} onClick={() => setInvoiceAction({ mode: 'payment', payment })}>
                              Record payment
                            </ActionButton>
                          )}
                          {!props.accountIds && (
                            <ActionButton size="sm" variant="ghost" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setInvoiceAction({ mode: 'charge', payment })}>
                              Charge
                            </ActionButton>
                          )}
                        </div>
                      )}
                    </div>
                   </div>
                   {expanded === payment.id && <div className="mt-3 sm:max-w-md"><InvoiceBreakdown payment={payment} /></div>}
                  </li>
                );
              })}
            </ul>
            <div className="px-4 pb-4 sm:px-5"><Pagination {...pager} onPageChange={pager.setPage} label="invoices" /></div>
          </>
        )}
      </Panel>
      )}

      {expenses.length === 0 ? (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-[#221844]/[0.09] bg-white px-4 py-3 dark:border-white/[0.08] dark:bg-[#181922] sm:px-5 sm:py-3.5">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-[#161426] dark:text-white">Expenses</p>
            <p className="truncate text-xs text-[#5D5A73] dark:text-slate-400">Log repairs or utilities to track net profit.</p>
          </div>
          <ActionButton size="sm" variant="secondary" icon={<Plus className="h-3.5 w-3.5" />} onClick={props.onRecordExpense}>Add</ActionButton>
        </div>
      ) : (
      <Panel title="Expenses" action={<ActionButton size="sm" variant="secondary" icon={<Plus className="h-4 w-4" />} onClick={props.onRecordExpense}>Add</ActionButton>}>
        <>
          <ul className="divide-y divide-[#221844]/[0.06] dark:divide-white/[0.06]">
            {expensePager.pageItems.map((expense) => (
              <li key={expense.id} className="flex items-center justify-between gap-3 px-4 py-3 sm:px-5">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-[#161426] dark:text-white">{expense.description || expense.category}</p>
                  <p className="truncate text-xs capitalize text-[#5D5A73] dark:text-slate-400">
                    {expense.category} · {shortDate(expense.expenseDate)}{expense.propertyId ? ` · ${props.propertyName(expense.propertyId)}` : ''}
                  </p>
                </div>
                <span className="shrink-0 text-sm font-semibold tabular-nums text-[#161426] dark:text-white">{kes(expense.amount)}</span>
              </li>
            ))}
          </ul>
          <div className="px-4 pb-4 sm:px-5">
            <Pagination {...expensePager} onPageChange={expensePager.setPage} label="expenses" />
          </div>
        </>
      </Panel>
      )}
      </>
      )}
    </div>
  );
}
