import { useState } from 'react';
import { toast } from 'sonner';
import { ChevronRight, Download, Loader2 } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { UserProfile } from '../../App';
import { getAgencyLandlord } from '../../lib/api';
import { AGENCY_CARD, AgencyLoading, kes, LandlordAvatar, MiniFigure, MonthSelect } from './AgencyParts';
import AgencyLandlordDetail from './AgencyLandlordDetail';
import { agencyKeys, currentMonth, monthLabel, useAgencyPortfolio } from './agencyQueries';
import { downloadOwnerStatementPdf } from './ownerStatementPdf';

/**
 * Owner statements for a month, one row per landlord: rent collected, the agency's fee,
 * expenses and what is payable to the owner, each with a branded PDF to send them.
 */
export default function AgencyStatements({ profile, onNavigate }: { profile: UserProfile; onNavigate: (tab: string) => void }) {
  const queryClient = useQueryClient();
  const [month, setMonth] = useState(currentMonth());
  const [openId, setOpenId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const { data, isPending, error } = useAgencyPortfolio(profile.uid, month);
  const agencyName = data?.agency.brand?.name || data?.agency.name || profile.displayName || 'Your agency';

  if (openId) {
    return (
      <AgencyLandlordDetail
        agencyUid={profile.uid}
        landlordId={openId}
        agencyName={agencyName}
        brand={data?.agency.brand ?? null}
        initialMonth={month}
        onBack={() => setOpenId(null)}
      />
    );
  }

  const download = async (landlordId: string) => {
    setDownloadingId(landlordId);
    try {
      const detail = await queryClient.fetchQuery({
        queryKey: agencyKeys.landlord(profile.uid, landlordId, month),
        queryFn: () => getAgencyLandlord(landlordId, month),
      });
      await downloadOwnerStatementPdf({ detail, agencyName, brand: data?.agency.brand ?? null });
    } catch (err) {
      toast.error((err as Error).message || 'Could not create the statement.');
    } finally {
      setDownloadingId(null);
    }
  };

  const rows = data?.landlords ?? [];
  const totals = rows.reduce(
    (acc, r) => ({ collected: acc.collected + r.collected, commission: acc.commission + r.commission, payable: acc.payable + r.payable }),
    { collected: 0, commission: 0, payable: 0 },
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-zinc-950 dark:text-white">{monthLabel(month)}</p>
          <p className="text-xs text-zinc-500 dark:text-slate-400">
            {kes(totals.collected)} collected · {kes(totals.commission)} in fees · {kes(totals.payable)} payable to owners
          </p>
        </div>
        <MonthSelect value={month} onChange={setMonth} className="w-full sm:w-48" />
      </div>

      {error ? (
        <p className={cn(AGENCY_CARD, 'p-6 text-center text-sm text-zinc-600')}>{(error as Error).message}</p>
      ) : isPending && !data ? (
        <AgencyLoading rows={2} />
      ) : rows.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-zinc-200 p-8 text-center text-xs text-zinc-500 dark:border-white/[0.1]">
          Statements appear here once you manage a landlord.
        </p>
      ) : (
        <div className={cn(AGENCY_CARD, 'divide-y divide-zinc-100 overflow-hidden dark:divide-white/[0.06]')}>
          {rows.map((r) => (
            <div key={r.uid} className="flex flex-col gap-3 p-3.5 sm:flex-row sm:items-center sm:gap-4 sm:px-4">
              <button type="button" onClick={() => setOpenId(r.uid)} className="group flex min-w-0 flex-1 items-center gap-3 text-left">
                <LandlordAvatar name={r.name} avatarUrl={r.avatarUrl} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-zinc-950 group-hover:text-violet-700 dark:text-white dark:group-hover:text-violet-300">
                    {r.isAgency ? 'Your own units' : r.name}
                  </p>
                  <p className="truncate text-xs text-zinc-500">
                    {r.units} {r.units === 1 ? 'unit' : 'units'} · {r.managementFeePercent}% fee
                  </p>
                </div>
                <ChevronRight className="h-4 w-4 shrink-0 text-zinc-400 sm:hidden" />
              </button>
              <div className="grid grid-cols-3 gap-2 sm:w-[22rem] sm:shrink-0">
                <MiniFigure label="Collected" value={kes(r.collected)} />
                <MiniFigure label="Fee" value={kes(r.commission)} />
                <MiniFigure label="Payable" value={kes(r.payable)} tone={r.payable > 0 ? 'good' : undefined} />
              </div>
              <Button variant="outline" size="sm" onClick={() => download(r.uid)} disabled={downloadingId !== null} className="sm:shrink-0">
                {downloadingId === r.uid ? <Loader2 className="animate-spin" /> : <Download />}
                Download
              </Button>
            </div>
          ))}
        </div>
      )}

      <p className="text-xs text-zinc-500 dark:text-slate-400">
        Set each landlord's fee and record payouts to owners in{' '}
        <button type="button" onClick={() => onNavigate('finances')} className="font-medium text-violet-700 hover:underline dark:text-violet-300">
          Rent & payments
        </button>
        .
      </p>
    </div>
  );
}
