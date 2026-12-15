import { useState } from 'react';
import { toast } from 'sonner';
import { ArrowLeft, Building2, Download, FileText, Loader2, Mail, Phone, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SectionTabs } from '@/components/ui/section-tabs';
import { cn } from '@/lib/utils';
import type { AgencyBrand, AgencyLandlordDetail as Detail } from '../../lib/api';
import { AGENCY_CARD, kes, LandlordAvatar, MonthSelect } from './AgencyParts';
import { currentMonth, monthLabel, useAgencyLandlord } from './agencyQueries';
import { downloadOwnerStatementPdf } from './ownerStatementPdf';

type DetailTab = 'statement' | 'units' | 'tenants';

/** One landlord the agency manages: its monthly owner statement, units and tenants. */
export default function AgencyLandlordDetail({
  agencyUid,
  landlordId,
  agencyName,
  brand,
  onBack,
  initialMonth,
}: {
  agencyUid: string;
  landlordId: string;
  agencyName: string;
  brand: AgencyBrand | null;
  onBack: () => void;
  initialMonth?: string;
}) {
  const [month, setMonth] = useState(initialMonth ?? currentMonth());
  const [tab, setTab] = useState<DetailTab>('statement');
  const [downloading, setDownloading] = useState(false);
  const { data, isPending, isFetching, error } = useAgencyLandlord(agencyUid, landlordId, month);

  const download = async () => {
    if (!data) return;
    setDownloading(true);
    try {
      await downloadOwnerStatementPdf({ detail: data, agencyName, brand });
    } catch (err) {
      toast.error((err as Error).message || 'Could not create the statement.');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="space-y-4">
      <Button variant="ghost" size="sm" onClick={onBack} className="-ml-2">
        <ArrowLeft />
        All landlords
      </Button>

      {error ? (
        <div className={cn(AGENCY_CARD, 'p-6 text-center')}>
          <p className="text-sm font-semibold text-zinc-900 dark:text-white">Could not load this landlord</p>
          <p className="mt-1 text-xs text-zinc-500">{(error as Error).message}</p>
        </div>
      ) : isPending || !data ? (
        <div className={cn(AGENCY_CARD, 'h-48 animate-pulse bg-zinc-50 dark:bg-white/[0.03]')} />
      ) : (
        <>
          <div className={cn(AGENCY_CARD, 'flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5')}>
            <div className="flex min-w-0 items-center gap-3">
              <LandlordAvatar name={data.landlord.name} avatarUrl={data.landlord.avatarUrl} size="lg" />
              <div className="min-w-0">
                <p className="truncate text-base font-semibold text-zinc-950 dark:text-white">
                  {data.landlord.isAgency ? 'Your own units' : data.landlord.name}
                </p>
                <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-zinc-500 dark:text-slate-400">
                  <span className="inline-flex min-w-0 items-center gap-1">
                    <Mail className="h-3 w-3 shrink-0" />
                    <span className="truncate">{data.landlord.email}</span>
                  </span>
                  {data.landlord.phone && (
                    <span className="inline-flex items-center gap-1">
                      <Phone className="h-3 w-3" />
                      {data.landlord.phone}
                    </span>
                  )}
                  <span>{data.landlord.managementFeePercent}% management fee</span>
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <MonthSelect value={month} onChange={setMonth} className="min-w-0 flex-1 sm:flex-none" />
              <Button onClick={download} disabled={downloading || isFetching} size="sm" className="h-9">
                {downloading ? <Loader2 className="animate-spin" /> : <Download />}
                <span className="hidden min-[400px]:inline">Download statement</span>
              </Button>
            </div>
          </div>

          <SectionTabs<DetailTab>
            tabs={[
              { id: 'statement', label: 'Statement', icon: FileText },
              { id: 'units', label: 'Units', icon: Building2, count: data.properties.length },
              { id: 'tenants', label: 'Tenants', icon: Users, count: data.tenants.length },
            ]}
            value={tab}
            onChange={setTab}
          />

          {tab === 'statement' && <StatementView detail={data} />}
          {tab === 'units' && <UnitsView detail={data} />}
          {tab === 'tenants' && <TenantsView detail={data} />}
        </>
      )}
    </div>
  );
}

function StatementView({ detail }: { detail: Detail }) {
  const s = detail.statement;
  const fee = detail.landlord.managementFeePercent;
  const rows: Array<[string, number, string?]> = [
    ['Balance brought forward', s.opening],
    ['Rent collected', s.collected, `of ${kes(s.billed)} billed`],
    [`Management fee${fee ? ` (${fee}%)` : ''}`, -s.commission],
    ['Expenses', -s.expenses],
    ['Paid to owner this month', -s.payouts],
  ];
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
      <div className={cn(AGENCY_CARD, 'p-4 sm:p-5')}>
        <p className="text-xs font-medium text-zinc-500 dark:text-slate-400">{monthLabel(detail.month)}</p>
        <dl className="mt-3 divide-y divide-zinc-100 dark:divide-white/[0.06]">
          {rows.map(([label, amount, hint]) => (
            <div key={label} className="flex items-baseline justify-between gap-3 py-2">
              <dt className="min-w-0 text-sm text-zinc-700 dark:text-slate-300">
                {label}
                {hint && <span className="block text-[11px] text-zinc-500">{hint}</span>}
              </dt>
              <dd className={cn('shrink-0 text-sm font-medium tabular-nums', amount < 0 ? 'text-zinc-500' : 'text-zinc-900 dark:text-slate-100')}>
                {amount < 0 ? `- ${kes(-amount)}` : kes(amount)}
              </dd>
            </div>
          ))}
        </dl>
        <div className="mt-3 flex items-center justify-between gap-3 rounded-xl bg-violet-50 px-3.5 py-3 dark:bg-violet-500/10">
          <span className="text-sm font-semibold text-violet-900 dark:text-violet-200">Payable to owner</span>
          <span className="text-base font-semibold tabular-nums text-violet-900 dark:text-violet-100">{kes(s.closing)}</span>
        </div>
      </div>

      <div className="space-y-4">
        <div className={cn(AGENCY_CARD, 'overflow-hidden')}>
          <p className="border-b border-zinc-100 px-4 py-2.5 text-xs font-semibold text-zinc-700 dark:border-white/[0.06] dark:text-slate-300">Rent by unit</p>
          {s.lines.length === 0 ? (
            <p className="px-4 py-5 text-center text-xs text-zinc-500">No rent billed for this month.</p>
          ) : (
            <ul className="divide-y divide-zinc-100 dark:divide-white/[0.06]">
              {s.lines.map((line) => (
                <li key={line.propertyId} className="flex items-center justify-between gap-3 px-4 py-2.5">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-zinc-900 dark:text-slate-100">{line.unit}</p>
                    <p className="text-[11px] text-zinc-500">
                      {kes(line.collected)} of {kes(line.billed)} · fee {kes(line.fee)}
                    </p>
                  </div>
                  <span className={cn('shrink-0 text-xs font-semibold', line.collected >= line.billed ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400')}>
                    {line.collected >= line.billed ? 'Paid' : 'Part paid'}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        {s.expenseLines.length > 0 && (
          <div className={cn(AGENCY_CARD, 'overflow-hidden')}>
            <p className="border-b border-zinc-100 px-4 py-2.5 text-xs font-semibold text-zinc-700 dark:border-white/[0.06] dark:text-slate-300">Expenses</p>
            <ul className="divide-y divide-zinc-100 dark:divide-white/[0.06]">
              {s.expenseLines.map((e) => (
                <li key={e.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                  <div className="min-w-0">
                    <p className="truncate text-sm text-zinc-900 dark:text-slate-100">{e.description}</p>
                    <p className="truncate text-[11px] text-zinc-500">
                      {e.date}
                      {e.unit ? ` · ${e.unit}` : ''}
                    </p>
                  </div>
                  <span className="shrink-0 text-sm tabular-nums text-zinc-700 dark:text-slate-300">{kes(e.amount)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

function UnitsView({ detail }: { detail: Detail }) {
  if (detail.properties.length === 0) return <EmptyNote text="No units yet." />;
  return (
    <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
      {detail.properties.map((p) => (
        <div key={p.id} className={cn(AGENCY_CARD, 'min-w-0 p-3.5')}>
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-zinc-900 dark:text-white">{p.unit}</p>
              {p.building && <p className="truncate text-[11px] text-zinc-500">{p.building}</p>}
            </div>
            <span
              className={cn(
                'shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium',
                p.status === 'available'
                  ? 'bg-zinc-100 text-zinc-600 dark:bg-white/[0.06] dark:text-slate-300'
                  : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
              )}
            >
              {p.status === 'available' ? 'Vacant' : 'Occupied'}
            </span>
          </div>
          <div className="mt-2.5 flex items-center justify-between gap-2 text-xs">
            <span className="min-w-0 truncate text-zinc-600 dark:text-slate-400">{p.tenant ?? 'No tenant'}</span>
            <span className="shrink-0 font-medium tabular-nums text-zinc-900 dark:text-slate-100">{kes(p.rent)}</span>
          </div>
          {p.arrears > 0 && <p className="mt-1 text-[11px] font-medium text-red-600 dark:text-red-400">{kes(p.arrears)} overdue</p>}
        </div>
      ))}
    </div>
  );
}

function TenantsView({ detail }: { detail: Detail }) {
  if (detail.tenants.length === 0) return <EmptyNote text="No current tenants." />;
  return (
    <div className={cn(AGENCY_CARD, 'overflow-hidden')}>
      <ul className="divide-y divide-zinc-100 dark:divide-white/[0.06]">
        {detail.tenants.map((t) => (
          <li key={t.leaseId} className="flex items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-zinc-900 dark:text-slate-100">{t.name}</p>
              <p className="truncate text-[11px] text-zinc-500">
                {t.unit}
                {t.phone ? ` · ${t.phone}` : ''} · since {t.startDate}
              </p>
            </div>
            <div className="shrink-0 text-right">
              <p className="text-sm tabular-nums text-zinc-900 dark:text-slate-100">{kes(t.rent)}</p>
              {t.arrears > 0 && <p className="text-[11px] font-medium text-red-600 dark:text-red-400">{kes(t.arrears)} overdue</p>}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function EmptyNote({ text }: { text: string }) {
  return <p className="rounded-2xl border border-dashed border-zinc-200 p-6 text-center text-xs text-zinc-500 dark:border-white/[0.1]">{text}</p>;
}
