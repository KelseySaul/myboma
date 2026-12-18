import { useMemo, useState } from 'react';
import { Banknote, BellRing, Building2, CheckCircle2, ChevronDown, ChevronRight, Home, Mail, Plus, ShieldCheck, UserPlus, Wallet, Wrench } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { IconTile, type TileTone } from '@/components/ui/icon-tile';
import { invoiceBalance, nonDepositBilled, nonDepositCollected } from '../../../../shared/billing';
import type { LandlordTab, MaintenanceRequest, Property, RentPayment } from './types';
import { ActionButton, EmptyBlock, Panel, Skeleton, StatusPill, daysLate, isLate, kes } from './ui';
import UnitRentBoard from './UnitRentBoard';
import SetupChecklist, { useSetupChecklist, type SetupStep } from './SetupChecklist';

interface OverviewTabProps {
  firstName: string;
  loading: boolean;
  properties: Property[];
  payments: RentPayment[];
  requests: MaintenanceRequest[];
  pendingInvitesCount?: number;
  uid: string;
  buildingsCount: number;
  tenantsCount: number;
  /** Whether a rent payout method is saved; null when it does not apply (admin views). */
  payoutReady: boolean | null;
  /** Phones use the floating "+" button, so the row of add buttons is hidden there. */
  mobileFab?: boolean;
  onOpenSettings: () => void;
  /** Opens the add-several-units dialog; set when the landlord has buildings. */
  onAddUnitsToBuilding?: () => void;
  tenantName: (emailOrId: string) => string;
  propertyName: (id: string) => string;
  maintenanceEnabled: boolean;
  planLabel: string;
  sharedPortfolio?: boolean;
  buildingLimit: number | null;
  unitLimit: number | null;
  onFreePlan: boolean;
  isBusy: (key: string) => boolean;
  onOpenTab: (tab: LandlordTab) => void;
  onRemind: (payment: RentPayment) => void;
  onRemindAll: (payments: RentPayment[]) => void;
  onRecordCash: (payment: RentPayment) => void;
  onRejectCash?: (payment: RentPayment) => void;
  onAssignProperty: (property: Property) => void;
  onAddProperty: () => void;
  onInviteTenant: () => void;
  onUpgrade: () => void;
  /** Set when the plan can take extra units (paid plan with a unit limit). */
  onAddUnits?: () => void;
}

const monthKey = (date: Date) => `${date.getFullYear()}-${date.getMonth()}`;

interface AttentionItem {
  id: string;
  icon: LucideIcon;
  tone: TileTone;
  title: string;
  detail: string;
  onOpen: () => void;
  action?: { label: string; onClick: () => void; loading?: boolean };
}

export default function OverviewTab(props: OverviewTabProps) {
  const { properties, payments, requests, loading } = props;
  const [boardOpen, setBoardOpen] = useState(false);

  const now = new Date();
  const thisMonth = monthKey(now);

  // Unified financial math (HIGH-09 + CRIT-09):
  // - Counts partial + full rent collected (excluding refundable deposits)
  // - Late rent sums remaining unpaid balance (invoiceBalance), never gross invoice total
  const month = useMemo(() => {
    const due = payments.filter((p) => monthKey(new Date(p.dueDate)) === thisMonth);
    const expected = due.reduce((sum, p) => sum + nonDepositBilled(p), 0);
    const collected = due.reduce((sum, p) => {
      const paidAmount = p.status === 'paid' ? Number(p.amount || 0) : Number(p.amountPaid || 0);
      return sum + nonDepositCollected({ ...p, amountPaid: paidAmount });
    }, 0);
    return { expected, collected, count: due.length };
  }, [payments, thisMonth]);

  const late = useMemo(
    () => payments.filter(isLate).sort((a, b) => daysLate(b.dueDate) - daysLate(a.dueDate)),
    [payments],
  );
  const lateTotal = late.reduce((sum, p) => sum + invoiceBalance(p), 0);

  const rentedCount = properties.filter((p) => p.status === 'rented').length;
  const bookedCount = properties.filter((p) => p.status === 'booked').length;
  const occupied = rentedCount + bookedCount;
  const vacant = properties.filter((p) => p.status === 'available').length;
  const openRepairs = requests.filter((r) => r.status !== 'resolved');
  const vacantUnits = properties.filter((p) => p.status === 'available' && p.type !== 'bnb');
  const verifying = payments.filter((p) => p.status === 'verifying');
  const lateTenantCount = new Set(late.map((p) => String(p.tenantId).toLowerCase())).size;

  const setupSteps: SetupStep[] = [
    {
      id: 'property',
      label: 'Add your first property',
      hint: 'A house, or a building with units',
      done: properties.length > 0 || props.buildingsCount > 0,
      onStart: props.onAddProperty,
    },
    {
      id: 'units',
      label: 'Add units',
      hint: 'Each unit gets its own rent and tenant',
      done: properties.length > 0,
      onStart: props.onAddUnitsToBuilding ?? props.onAddProperty,
    },
    {
      id: 'tenant',
      label: 'Invite a tenant',
      hint: 'They get a link to pay rent from their phone',
      done: props.tenantsCount > 0,
      onStart: props.onInviteTenant,
    },
    ...(props.payoutReady === null
      ? []
      : [{
          id: 'payout',
          label: 'Choose how rent is paid',
          hint: 'M-Pesa, bank or cash',
          done: props.payoutReady,
          onStart: props.onOpenSettings,
        }]),
  ];
  const checklist = useSetupChecklist(props.uid, setupSteps);
  const checklistShowing = checklist.visible;

  // Phone Home leads with the few things that need the landlord today, most urgent first.
  const attention: AttentionItem[] = [];
  if (late.length > 0) {
    attention.push({
      id: 'late',
      icon: BellRing,
      tone: 'danger',
      title: `${lateTenantCount} ${lateTenantCount === 1 ? 'tenant is' : 'tenants are'} overdue`,
      detail: `${kes(lateTotal)} unpaid`,
      onOpen: () => props.onOpenTab('finances'),
      action: { label: 'Remind', onClick: () => props.onRemindAll(late), loading: props.isBusy('remind-bulk') },
    });
  }
  if (verifying.length > 0) {
    attention.push({
      id: 'verifying',
      icon: ShieldCheck,
      tone: 'maintenance',
      title: `${verifying.length} ${verifying.length === 1 ? 'payment' : 'payments'} to confirm`,
      detail: 'Check the M-Pesa or bank codes tenants sent',
      onOpen: () => props.onOpenTab('finances'),
    });
  }
  if (props.maintenanceEnabled && openRepairs.length > 0) {
    const urgent = openRepairs.filter((r) => r.priority === 'urgent' || r.priority === 'high').length;
    attention.push({
      id: 'repairs',
      icon: Wrench,
      tone: 'maintenance',
      title: `${openRepairs.length} open ${openRepairs.length === 1 ? 'repair' : 'repairs'}`,
      detail: urgent > 0 ? `${urgent} marked urgent` : openRepairs[0].title,
      onOpen: () => props.onOpenTab('maintenance'),
    });
  }
  // While the setup checklist is up it already carries this step.
  if (props.payoutReady === false && !checklistShowing) {
    attention.push({
      id: 'payout',
      icon: Wallet,
      tone: 'payments',
      title: 'Choose how you get paid',
      detail: 'Add your M-Pesa or bank details',
      onOpen: props.onOpenSettings,
    });
  }
  if (vacantUnits.length > 0) {
    const only = vacantUnits.length === 1 ? vacantUnits[0] : null;
    attention.push({
      id: 'vacant',
      icon: Home,
      tone: 'properties',
      title: only ? `${only.unitNumber ? `Unit ${only.unitNumber}` : only.title} is vacant` : `${vacantUnits.length} units are vacant`,
      detail: only ? 'Move a tenant in or list it' : 'Move tenants in or list them',
      onOpen: () => props.onOpenTab('properties'),
      action: only ? { label: 'Assign', onClick: () => props.onAssignProperty(only) } : undefined,
    });
  }
  const pendingInvites = props.pendingInvitesCount ?? 0;
  if (pendingInvites > 0) {
    attention.push({
      id: 'invites',
      icon: Mail,
      tone: 'invites',
      title: `${pendingInvites} ${pendingInvites === 1 ? 'invite is' : 'invites are'} not accepted yet`,
      detail: 'Resend the link if it has expired',
      onOpen: () => props.onOpenTab('pending'),
    });
  }

  // Rent actually received in each of the last six months (partial + full, excluding refundable deposits).
  const history = useMemo(() => {
    const months = Array.from({ length: 6 }, (_, index) => {
      const date = new Date(now.getFullYear(), now.getMonth() - (5 - index), 1);
      return { key: monthKey(date), label: date.toLocaleDateString('en-KE', { month: 'short' }), total: 0, count: 0 };
    });
    for (const payment of payments) {
      const paidVal = payment.status === 'paid' ? Number(payment.amount || 0) : Number(payment.amountPaid || 0);
      const netRent = nonDepositCollected({ ...payment, amountPaid: paidVal });
      if (netRent <= 0) continue;
      const key = monthKey(new Date(payment.paidAt || payment.dueDate));
      const bucket = months.find((m) => m.key === key);
      if (bucket) {
        bucket.total += netRent;
        bucket.count += 1;
      }
    }
    return months;
  }, [payments]);

  const collectedPct = month.expected ? Math.round((month.collected / month.expected) * 100) : 0;
  const greeting = now.getHours() < 12 ? 'Good morning' : now.getHours() < 17 ? 'Good afternoon' : 'Good evening';

  if (loading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-8 w-64" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-32" />)}
        </div>
        <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
          <Skeleton className="h-72" />
          <Skeleton className="h-72" />
        </div>
      </div>
    );
  }

  // Phones: keep the name clear of the floating profile pill at the top right.
  const greetingBlock = (
    <div className="min-w-0">
      <h1 className="truncate text-xl font-bold tracking-tight text-zinc-950 dark:text-white sm:text-3xl">
        {greeting}, {props.firstName}
      </h1>
      <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400 sm:mt-1 sm:text-sm">
        <span className="sm:hidden">{now.toLocaleDateString('en-KE', { month: 'long', year: 'numeric' })}</span>
        <span className="hidden sm:inline">Here is how your rentals are doing in {now.toLocaleDateString('en-KE', { month: 'long', year: 'numeric' })}.</span>
      </p>
    </div>
  );

  if (properties.length === 0) {
    if (checklistShowing) {
      return (
        <div className="space-y-4 sm:space-y-6">
          {greetingBlock}
          <SetupChecklist steps={setupSteps} onDismiss={checklist.dismiss} />
        </div>
      );
    }
    return (
      <Panel>
        <EmptyBlock
          icon={<Home className="h-5 w-5" />}
          title={`${greeting}, ${props.firstName}. Let's add your first property.`}
          body="Add a house or unit with its rent. Then invite your tenant and MyBoma will send their invoices and reminders every month."
          action={<ActionButton icon={<Plus className="h-4 w-4" />} onClick={props.onAddProperty}>Add property</ActionButton>}
        />
      </Panel>
    );
  }

  const stats: { label: string; value: string; note: string; tab: LandlordTab; icon: typeof Home; tone: TileTone }[] = [
    {
      label: 'Collected this month',
      value: kes(month.collected),
      note: month.expected ? `${collectedPct}% of ${kes(month.expected)} due` : 'No rent due this month',
      tab: 'finances',
      icon: Banknote,
      tone: 'payments',
    },
    {
      label: 'Late rent',
      value: kes(lateTotal),
      note: late.length ? `${late.length} unpaid ${late.length === 1 ? 'invoice' : 'invoices'}` : 'Everyone is up to date',
      tab: 'finances',
      icon: BellRing,
      tone: 'danger',
    },
    {
      label: 'Occupied units',
      value: `${occupied} of ${properties.length}`,
      note:
        bookedCount > 0
          ? `${rentedCount} rented · ${bookedCount} booked · ${vacant} vacant`
          : vacant
            ? `${vacant} vacant`
            : 'Fully occupied',
      tab: 'properties',
      icon: Building2,
      tone: 'properties',
    },
    {
      label: 'Open repairs',
      value: props.maintenanceEnabled ? String(openRepairs.length) : '-',
      note: props.maintenanceEnabled ? (openRepairs.length ? 'Waiting for you' : 'Nothing to fix') : 'Available on Pro plans',
      tab: 'maintenance',
      icon: Wrench,
      tone: 'maintenance',
    },
  ];

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between sm:gap-4">
        {greetingBlock}
        {/* Phones reach these (and more) through the floating "+" button instead. */}
        <div data-tour="landlord-quick-actions" className={`${props.mobileFab ? 'hidden sm:flex' : 'flex'} no-scrollbar flex-nowrap gap-2 overflow-x-auto pb-0.5 sm:flex-wrap sm:overflow-visible`}>
          {(props.pendingInvitesCount ?? 0) > 0 && (
            <ActionButton size="sm" variant="secondary" className="shrink-0" icon={<Mail className="h-4 w-4" />} onClick={() => props.onOpenTab('pending')}>
              {props.pendingInvitesCount} pending
            </ActionButton>
          )}
          <ActionButton size="sm" className="shrink-0" icon={<Plus className="h-4 w-4" />} onClick={props.onAddProperty}>Add property</ActionButton>
          <ActionButton size="sm" variant="secondary" className="shrink-0" icon={<UserPlus className="h-4 w-4" />} onClick={props.onInviteTenant}>Invite tenant</ActionButton>
          <ActionButton size="sm" variant="secondary" className="shrink-0" icon={<Banknote className="h-4 w-4" />} onClick={() => props.onOpenTab('finances')}>Record payment</ActionButton>
        </div>
      </div>

      {checklistShowing && <SetupChecklist steps={setupSteps} onDismiss={checklist.dismiss} />}

      <NeedsAttention items={attention.slice(0, 4)} />

      <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4 lg:gap-3.5">
        {stats.map(({ label, value, note, tab, icon, tone }) => {
          const isRevenue = label === 'Collected this month';
          return (
            <button
              key={label}
              type="button"
              onClick={() => (tab === 'maintenance' && !props.maintenanceEnabled ? props.onUpgrade() : props.onOpenTab(tab))}
              className={`group rounded-xl border p-3 text-left transition sm:p-5 ${isRevenue ? 'finance-highlight' : 'stat-tint'}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-[11px] font-medium text-[#5D5A73] sm:text-[13px] dark:text-slate-400">{label}</span>
                <IconTile icon={icon} tone={tone} size="sm" />
              </div>
              <p className="mt-2.5 text-xl font-semibold tabular-nums tracking-[-0.03em] text-[#161426] sm:mt-3 sm:text-2xl dark:text-white">{value}</p>
              <p className="mt-1 truncate text-[11px] text-[#5D5A73] sm:text-xs dark:text-slate-400">{note}</p>
              {isRevenue && month.expected > 0 && (
                <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-violet-100 dark:bg-violet-950/60">
                  <div className="h-full rounded-full bg-emerald-500 transition-all duration-700" style={{ width: `${Math.min(collectedPct, 100)}%` }} />
                </div>
              )}
            </button>
          );
        })}
      </div>

      {/* Phones keep the unit-by-unit board folded away until asked for. */}
      <button
        type="button"
        onClick={() => setBoardOpen((open) => !open)}
        aria-expanded={boardOpen}
        className="flex w-full items-center justify-between gap-3 rounded-2xl border border-zinc-200/80 bg-white px-4 py-3 text-left text-sm font-semibold text-zinc-950 sm:hidden dark:border-white/[0.08] dark:bg-[#181922] dark:text-white"
      >
        <span className="flex items-center gap-3">
          <IconTile icon={Wallet} tone="payments" size="md" />
          {boardOpen ? 'Hide rent status by unit' : 'See rent status by unit'}
        </span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-zinc-400 transition-transform ${boardOpen ? 'rotate-180' : ''}`} />
      </button>

      {/* At-a-Glance Unit-by-Unit Rent Status Board (sorted overdue-first) */}
      <div className={boardOpen ? '' : 'hidden sm:block'}>
      <UnitRentBoard
        compact
        properties={properties}
        payments={payments}
        tenantName={props.tenantName}
        isBusy={props.isBusy}
        onRemind={props.onRemind}
        onRemindAll={props.onRemindAll}
        onRecordCash={props.onRecordCash}
        onRejectPayment={props.onRejectCash}
        onAssign={props.onAssignProperty}
        onViewAll={() => props.onOpenTab('finances')}
      />
      </div>

      <div className="grid gap-4 sm:gap-6 lg:grid-cols-[1.35fr_1fr]">
        <Panel title="Rent received, last 6 months">
          <RentChart months={history} />
        </Panel>

        <div className="space-y-4 sm:space-y-6">
          {/* On phones the Needs attention card covers repairs. */}
          <Panel
            className="hidden sm:block"
            title="Repairs"
            action={props.maintenanceEnabled && openRepairs.length > 0 && <Button type="button" variant="link" size="sm" onClick={() => props.onOpenTab('maintenance')}>See all</Button>}
          >
            {!props.maintenanceEnabled ? (
              <div className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-sm text-zinc-500">Let tenants report repairs and track them until they are fixed. Included in Pro plans.</p>
                <ActionButton size="sm" variant="secondary" onClick={props.onUpgrade}>See plans</ActionButton>
              </div>
            ) : openRepairs.length === 0 ? (
              <p className="p-5 text-sm text-zinc-500">No open repair requests.</p>
            ) : (
              <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {openRepairs.slice(0, 4).map((request) => (
                  <li key={request.id} className="flex items-center justify-between gap-3 px-5 py-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-zinc-950 dark:text-white">{request.title}</p>
                      <p className="truncate text-xs text-zinc-500">{props.propertyName(request.propertyId)}</p>
                    </div>
                    <StatusPill status={request.status} />
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel title={props.sharedPortfolio ? 'Portfolio plan' : 'Your plan'}>
            <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-lg font-semibold text-zinc-950 dark:text-white">{props.planLabel}</p>
                <p className="text-sm text-zinc-500">
                  {properties.length} of {props.unitLimit ?? 'unlimited'} {props.unitLimit === 1 ? 'unit' : 'units'} used
                  {' · '}{props.buildingsCount} of {props.buildingLimit ?? 'unlimited'} {props.buildingLimit === 1 ? 'building' : 'buildings'} used
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {props.onAddUnits && (
                  <ActionButton size="sm" variant="secondary" onClick={props.onAddUnits}>Add units</ActionButton>
                )}
                {!props.sharedPortfolio && (props.onFreePlan || (props.unitLimit !== null && properties.length >= props.unitLimit)) && (
                  <ActionButton size="sm" onClick={props.onUpgrade}>Upgrade plan</ActionButton>
                )}
              </div>
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}

/** Phone Home: the short list of things to do today, or a calm all-clear. */
function NeedsAttention({ items }: { items: AttentionItem[] }) {
  return (
    <section className="rounded-2xl border border-zinc-200/80 bg-white sm:hidden dark:border-white/[0.08] dark:bg-[#181922]">
      {items.length === 0 ? (
        <div className="flex items-center gap-3 px-4 py-4">
          <IconTile icon={CheckCircle2} tone="payments" size="lg" />
          <div className="min-w-0">
            <p className="text-sm font-semibold text-zinc-950 dark:text-white">You're all caught up</p>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">No late rent, repairs or empty units right now.</p>
          </div>
        </div>
      ) : (
        <>
          <h2 className="px-4 pb-1 pt-3.5 text-sm font-semibold text-zinc-950 dark:text-white">Needs attention</h2>
          <ul className="divide-y divide-zinc-100 dark:divide-white/[0.06]">
            {items.map((item) => (
              <li key={item.id} className="flex items-center gap-2 pr-3">
                <button type="button" onClick={item.onOpen} className="flex min-w-0 flex-1 items-center gap-3 py-3 pl-4 text-left">
                  <IconTile icon={item.icon} tone={item.tone} size="md" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-zinc-950 dark:text-white">{item.title}</span>
                    <span className="block truncate text-xs text-zinc-500 dark:text-zinc-400">{item.detail}</span>
                  </span>
                  {!item.action && <ChevronRight className="h-4 w-4 shrink-0 text-zinc-300 dark:text-zinc-600" />}
                </button>
                {item.action && (
                  <ActionButton size="sm" variant="secondary" className="shrink-0" loading={item.action.loading} onClick={item.action.onClick}>
                    {item.action.label}
                  </ActionButton>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function RentChart({ months }: { months: { label: string; total: number; count: number }[] }) {
  const [hovered, setHovered] = useState<number | null>(null);
  const max = Math.max(...months.map((m) => m.total), 1);
  const empty = months.every((m) => m.total === 0);

  return (
    <div className="p-5">
      {empty && <p className="mb-3 text-sm text-zinc-500">No rent has been received yet. Paid invoices will show here.</p>}
      <div className="flex h-48 items-end gap-2 sm:gap-3" role="list" aria-label="Rent received per month">
        {months.map((month, index) => {
          const height = month.total ? Math.max((month.total / max) * 100, 4) : 2;
          return (
            <div
              key={month.label + index}
              role="listitem"
              aria-label={`${month.label}: ${kes(month.total)}`}
              tabIndex={0}
              onMouseEnter={() => setHovered(index)}
              onMouseLeave={() => setHovered(null)}
              onFocus={() => setHovered(index)}
              onBlur={() => setHovered(null)}
              className="relative flex h-full flex-1 flex-col items-center justify-end outline-none"
            >
              {hovered === index && (
                <div className="absolute bottom-full z-10 mb-2 whitespace-nowrap rounded-lg bg-zinc-950 px-2.5 py-1.5 text-xs text-white shadow-lg dark:bg-white dark:text-zinc-950">
                  <span className="font-semibold">{kes(month.total)}</span>
                  <span className="block opacity-70">{month.count} {month.count === 1 ? 'payment' : 'payments'}</span>
                </div>
              )}
              <div
                className={`w-full rounded-t-lg transition-all duration-500 ${
                  hovered === index
                    ? 'bg-zinc-900 dark:bg-zinc-200 '
                    : index === months.length - 1 && hovered === null
                      ? 'bg-zinc-400 dark:bg-zinc-500 '
                      : 'bg-violet-300/65 dark:bg-violet-800/70'
                }`}
                style={{ height: `${height}%` }}
              />
            </div>
          );
        })}
      </div>
      <div className="mt-2 flex gap-2 sm:gap-3">
        {months.map((month, index) => (
          <span key={month.label + index} className="flex-1 text-center text-xs text-zinc-500">{month.label}</span>
        ))}
      </div>
    </div>
  );
}
