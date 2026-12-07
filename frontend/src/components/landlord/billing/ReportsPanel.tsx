import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, FileSpreadsheet } from 'lucide-react';
import { toast } from 'sonner';
import { downloadReportCsv, getReportsSummary } from '../../../lib/api';
import { ActionButton, EmptyBlock, Panel, Skeleton, inputClass, kes, shortDate } from '../ui';

const AGING_LABELS: Record<string, string> = {
  current: 'Not yet due',
  '1-30': '1–30 days',
  '31-60': '31–60 days',
  '61-90': '61–90 days',
  '90+': 'Over 90 days',
};

const REPORTS = [
  { kind: 'statement', label: 'Owner statement', body: 'Per unit: billed, collected, expenses and net.' },
  { kind: 'arrears', label: 'Arrears ageing', body: 'Every unpaid balance with its age.' },
  { kind: 'collections', label: 'Invoice ledger', body: 'Every charge on every invoice in the period.' },
  { kind: 'rent-roll', label: 'Rent roll', body: 'Units, tenants, rent, charges and balances today.' },
] as const;

const startOfYear = () => `${new Date().getFullYear()}-01-01`;
const today = () => new Date().toISOString().slice(0, 10);

/** Portfolio reports: KPIs, arrears ageing, monthly collections, owner statement, CSV exports. */
export default function ReportsPanel({ accountIds }: { accountIds?: string[] }) {
  const [from, setFrom] = useState(startOfYear);
  const [to, setTo] = useState(today);
  const [downloading, setDownloading] = useState<string | null>(null);
  const { data, isPending, error } = useQuery({
    queryKey: ['landlord', 'reports', from, to, accountIds?.join(',') ?? 'own'],
    queryFn: () => getReportsSummary(from, to, accountIds),
    enabled: from <= to,
  });

  const download = async (kind: (typeof REPORTS)[number]['kind']) => {
    setDownloading(kind);
    try {
      await downloadReportCsv(kind, from, to, accountIds);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setDownloading(null);
    }
  };

  const maxAging = data ? Math.max(1, ...Object.values(data.aging)) : 1;
  const maxBilled = data ? Math.max(1, ...data.collections.map((c) => c.billed)) : 1;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-xs text-[#5D5A73] dark:text-slate-400">
          From
          <input className={`${inputClass} h-10 w-40`} type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="grid gap-1 text-xs text-[#5D5A73] dark:text-slate-400">
          To
          <input className={`${inputClass} h-10 w-40`} type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
        </label>
      </div>

      {error ? (
        <EmptyBlock title="Could not load reports" body={(error as Error).message} />
      ) : isPending || !data ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-20" />)}</div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            {[
              { label: 'Billed', value: kes(data.totals.billed) },
              { label: `Collected (${data.totals.collectionRate}%)`, value: kes(data.totals.collected) },
              { label: 'Arrears today', value: kes(data.totals.arrears) },
              { label: 'Net after expenses', value: kes(data.totals.net) },
              { label: 'Expenses', value: kes(data.totals.expenses) },
              { label: 'Occupancy', value: `${data.totals.occupancy}% of ${data.totals.units}` },
            ].map((card) => (
              <div key={card.label} className="stat-tint rounded-xl border border-[#221844]/[0.09] bg-white p-3.5 dark:border-white/[0.08] dark:bg-[#181922] sm:p-5">
                <p className="truncate text-xs text-[#5D5A73] dark:text-slate-400 sm:text-sm">{card.label}</p>
                <p className="mt-1.5 text-lg font-bold tabular-nums text-[#161426] dark:text-white sm:text-xl">{card.value}</p>
              </div>
            ))}
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <Panel title="Arrears by age">
              <ul className="space-y-2.5 px-5 py-4">
                {Object.entries(data.aging).map(([bucket, amount]) => (
                  <li key={bucket} className="grid grid-cols-[7rem_1fr_auto] items-center gap-3 text-sm">
                    <span className="text-[#5D5A73] dark:text-slate-400">{AGING_LABELS[bucket]}</span>
                    <span className="h-2 rounded-full bg-zinc-100 dark:bg-zinc-800">
                      <span
                        className={`block h-2 rounded-full ${bucket === 'current' ? 'bg-zinc-400' : bucket === '1-30' ? 'bg-amber-400' : 'bg-rose-500'}`}
                        style={{ width: `${(amount / maxAging) * 100}%` }}
                      />
                    </span>
                    <span className="tabular-nums">{kes(amount)}</span>
                  </li>
                ))}
              </ul>
            </Panel>

            <Panel title="Billed vs collected">
              {data.collections.length === 0 ? (
                <p className="px-5 py-4 text-sm text-[#5D5A73]">No invoices due in this period.</p>
              ) : (
                <ul className="space-y-2.5 px-5 py-4">
                  {data.collections.map((row) => (
                    <li key={row.month} className="grid grid-cols-[4.5rem_1fr_auto] items-center gap-3 text-sm">
                      <span className="text-[#5D5A73] dark:text-slate-400">{new Date(`${row.month}-01T00:00:00`).toLocaleDateString('en-KE', { month: 'short', year: '2-digit' })}</span>
                      <span className="relative h-2 rounded-full bg-zinc-100 dark:bg-zinc-800" title={`Billed ${kes(row.billed)}, collected ${kes(row.collected)}`}>
                        <span className="absolute inset-y-0 left-0 rounded-full bg-violet-200 dark:bg-violet-900" style={{ width: `${(row.billed / maxBilled) * 100}%` }} />
                        <span className="absolute inset-y-0 left-0 rounded-full bg-violet-700" style={{ width: `${(row.collected / maxBilled) * 100}%` }} />
                      </span>
                      <span className="tabular-nums">{row.rate}%</span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>

          <Panel title="Biggest arrears">
            {data.arrears.length === 0 ? (
              <p className="px-5 py-4 text-sm text-[#5D5A73]">No one owes rent. 🎉</p>
            ) : (
              <ul className="divide-y divide-[#221844]/[0.06] dark:divide-white/[0.06]">
                {data.arrears.slice(0, 10).map((row) => (
                  <li key={row.invoiceId} className="flex items-center justify-between gap-3 px-4 py-3 text-sm sm:px-5">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-[#161426] dark:text-white">{row.tenant}</p>
                      <p className="truncate text-xs text-[#5D5A73] dark:text-slate-400">{row.unit} · due {shortDate(row.dueDate)}{row.daysOverdue > 0 ? ` · ${row.daysOverdue} days late` : ''}</p>
                    </div>
                    <span className="shrink-0 font-semibold tabular-nums">{kes(row.balance)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </>
      )}

      <Panel title="Download (Excel / CSV)">
        <ul className="grid gap-px bg-[#221844]/[0.06] sm:grid-cols-2 dark:bg-white/[0.06]">
          {REPORTS.map((report) => (
            <li key={report.kind} className="flex items-center justify-between gap-3 bg-white px-5 py-4 dark:bg-[#1A1D21]">
              <div className="flex min-w-0 items-start gap-3">
                <FileSpreadsheet className="mt-0.5 h-4 w-4 shrink-0 text-violet-700" />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[#161426] dark:text-white">{report.label}</p>
                  <p className="text-xs text-[#5D5A73] dark:text-slate-400">{report.body}</p>
                </div>
              </div>
              <ActionButton size="sm" variant="secondary" icon={<Download className="h-3.5 w-3.5" />} loading={downloading === report.kind} onClick={() => download(report.kind)}>
                CSV
              </ActionButton>
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}
