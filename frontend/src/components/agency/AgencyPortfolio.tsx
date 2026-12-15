import { useMemo, useState } from 'react';
import { AlertTriangle, ArrowRight, Building2, ChevronRight, Contact, FileText, Percent, Search, UserPlus, Wallet, Wrench } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import type { UserProfile } from '../../App';
import type { AgencyPortfolioLandlord } from '../../lib/api';
import { resolveMediaUrl } from '../../lib/fileUrl';
import { AGENCY_CARD, AgencyLoading, AgencyStat, kes, LandlordAvatar, MiniFigure } from './AgencyParts';
import AgencyLandlordDetail from './AgencyLandlordDetail';
import { ChartCard, CollectionTrend, LandlordCollections, OccupancyRing, PropertiesAtAGlance, UnitMixDonut } from './AgencyCharts';
import { monthLabel, useAgencyPortfolio } from './agencyQueries';

interface AgencyPortfolioProps {
  profile: UserProfile;
  /** `portfolio` is the agency's home; `landlords` lists every landlord with search. */
  view: 'portfolio' | 'landlords';
  onNavigate: (tab: string) => void;
  onInviteLandlord: () => void;
}

/** How many landlord cards the home shows before "See all landlords". */
const HOME_CARDS = 6;

/**
 * The agency's own home: its brand, a summary of the whole portfolio and one card per
 * landlord it manages. A card opens that landlord's units, tenants and owner statement.
 */
export default function AgencyPortfolio({ profile, view, onNavigate, onInviteLandlord }: AgencyPortfolioProps) {
  const { data, isPending, error } = useAgencyPortfolio(profile.uid);
  const [openLandlordId, setOpenLandlordId] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  const landlords = useMemo(() => {
    const rows = data?.landlords ?? [];
    const q = search.trim().toLowerCase();
    return q ? rows.filter((l) => l.name.toLowerCase().includes(q) || l.email.toLowerCase().includes(q)) : rows;
  }, [data?.landlords, search]);

  const agencyName = data?.agency.brand?.name || data?.agency.name || profile.displayName || 'Your agency';

  if (openLandlordId) {
    return (
      <AgencyLandlordDetail
        agencyUid={profile.uid}
        landlordId={openLandlordId}
        agencyName={agencyName}
        brand={data?.agency.brand ?? null}
        onBack={() => setOpenLandlordId(null)}
      />
    );
  }

  if (error) {
    return (
      <div className={cn(AGENCY_CARD, 'p-6 text-center')}>
        <p className="text-sm font-semibold text-zinc-900 dark:text-white">Could not load your portfolio</p>
        <p className="mt-1 text-xs text-zinc-500">{(error as Error).message}</p>
      </div>
    );
  }

  const totals = data?.totals;
  const shown = view === 'portfolio' ? landlords.slice(0, HOME_CARDS) : landlords;

  return (
    <div className="space-y-4 sm:space-y-5">
      {view === 'portfolio' && (
        <BrandHeader
          name={agencyName}
          logoUrl={data?.agency.brand?.brandLogoUrl ?? null}
          color={data?.agency.brand?.brandPrimaryColor ?? null}
          month={data?.month}
          onInvite={onInviteLandlord}
          onStatements={() => onNavigate('statements')}
          onBranding={() => onNavigate('branding')}
          hasBrand={Boolean(data?.agency.brand)}
        />
      )}

      {totals ? (
        <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-5">
          <AgencyStat icon={Contact} tone="invites" label="Landlords" value={String(totals.landlords)} />
          <AgencyStat icon={Building2} tone="properties" label="Units" value={String(totals.units)} hint={`${totals.occupied} occupied`} />
          <AgencyStat icon={Percent} tone="brand" label="Occupancy" value={`${totals.occupancyPercent}%`} />
          <AgencyStat
            icon={Wallet}
            tone="payments"
            label="Collected this month"
            value={kes(totals.collected)}
            hint={totals.commission > 0 ? `${kes(totals.commission)} in fees` : undefined}
          />
          <AgencyStat
            icon={AlertTriangle}
            tone="notifications"
            label="Arrears"
            value={kes(totals.arrears)}
            danger={totals.arrears > 0}
            hint={totals.openRepairs > 0 ? `${totals.openRepairs} open repairs` : undefined}
          />
        </div>
      ) : (
        isPending && <div className="h-20 animate-pulse rounded-2xl bg-zinc-100 dark:bg-white/[0.04]" />
      )}

      {view === 'portfolio' && totals && totals.units > 0 && (
        <div className="grid gap-2.5 sm:gap-3 md:grid-cols-2 xl:grid-cols-4">
          {data?.trend && data.trend.length > 0 && (
            <ChartCard title="Rent billed vs collected" subtitle="Last six months, all landlords" className="md:col-span-2">
              <CollectionTrend data={data.trend} />
            </ChartCard>
          )}
          <ChartCard title="Occupancy" subtitle="Units with a tenant or booking">
            <OccupancyRing occupied={totals.occupied} units={totals.units} />
          </ChartCard>
          {data?.unitTypes && data.unitTypes.length > 0 && (
            <ChartCard title="Unit mix" subtitle="Units by property type">
              <UnitMixDonut data={data.unitTypes} />
            </ChartCard>
          )}
          {(data?.landlords.length ?? 0) > 1 && (
            <ChartCard title="Collected by landlord" subtitle={data?.month ? `${monthLabel(data.month)}, with arrears owed` : undefined} className="md:col-span-2 xl:col-span-4">
              <LandlordCollections landlords={data!.landlords} />
            </ChartCard>
          )}
        </div>
      )}

      {view === 'portfolio' && data?.places && <PropertiesAtAGlance places={data.places} onOpenLandlord={setOpenLandlordId} />}

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-zinc-950 dark:text-white">
            {view === 'portfolio' ? 'Your landlords' : `${landlords.length} ${landlords.length === 1 ? 'landlord' : 'landlords'}`}
          </h2>
          {view === 'landlords' ? (
            <div className="flex w-full items-center gap-2 sm:w-auto">
              <div className="relative min-w-0 flex-1 sm:w-64 sm:flex-none">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
                <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search landlords" className="h-9 pl-8" />
              </div>
              <Button size="sm" onClick={onInviteLandlord}>
                <UserPlus />
                <span className="hidden sm:inline">Add landlord</span>
              </Button>
            </div>
          ) : (
            (data?.landlords.length ?? 0) > HOME_CARDS && (
              <Button variant="ghost" size="sm" onClick={() => onNavigate('landlords')}>
                See all
                <ArrowRight />
              </Button>
            )
          )}
        </div>

        {isPending && !data ? (
          <AgencyLoading />
        ) : shown.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-zinc-200 bg-zinc-50/60 p-8 text-center dark:border-white/[0.1] dark:bg-white/[0.02]">
            <p className="text-sm font-semibold text-zinc-900 dark:text-white">{search ? 'No landlords match your search' : 'No landlords yet'}</p>
            {!search && (
              <>
                <p className="mx-auto mt-1 max-w-sm text-xs text-zinc-500">Invite the owners you manage for. Their units, rent and repairs show up here.</p>
                <Button className="mt-4" size="sm" onClick={onInviteLandlord}>
                  <UserPlus />
                  Invite a landlord
                </Button>
              </>
            )}
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {shown.map((landlord) => (
              <LandlordCard key={landlord.uid} landlord={landlord} onOpen={() => setOpenLandlordId(landlord.uid)} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function BrandHeader({
  name,
  logoUrl,
  color,
  month,
  hasBrand,
  onInvite,
  onStatements,
  onBranding,
}: {
  name: string;
  logoUrl: string | null;
  color: string | null;
  month?: string;
  hasBrand: boolean;
  onInvite: () => void;
  onStatements: () => void;
  onBranding: () => void;
}) {
  const accent = color && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(color) ? color : '#5B21B6';
  return (
    <div className={cn(AGENCY_CARD, 'relative overflow-hidden p-4 sm:p-5')}>
      <span className="absolute inset-x-0 top-0 h-1" style={{ backgroundColor: accent }} aria-hidden />
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          <span
            className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-zinc-200/80 bg-white text-lg font-semibold text-white dark:border-white/[0.08]"
            style={logoUrl ? undefined : { backgroundColor: accent }}
          >
            {logoUrl ? <img src={resolveMediaUrl(logoUrl)} alt="" className="h-full w-full object-contain p-1" /> : name.charAt(0).toUpperCase()}
          </span>
          <div className="min-w-0">
            <p className="truncate text-lg font-semibold tracking-[-0.02em] text-zinc-950 dark:text-white">{name}</p>
            <p className="truncate text-xs text-zinc-500 dark:text-slate-400">
              Agency portfolio{month ? ` for ${monthLabel(month)}` : ''}
              {!hasBrand && (
                <>
                  {' · '}
                  <button type="button" onClick={onBranding} className="font-medium text-violet-700 hover:underline dark:text-violet-300">
                    Add your logo
                  </button>
                </>
              )}
            </p>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:flex">
          <Button variant="outline" size="sm" onClick={onStatements}>
            <FileText />
            Statements
          </Button>
          <Button size="sm" onClick={onInvite}>
            <UserPlus />
            Add landlord
          </Button>
        </div>
      </div>
    </div>
  );
}

function LandlordCard({ landlord, onOpen }: { landlord: AgencyPortfolioLandlord; onOpen: () => void }) {
  const occupancy = landlord.units > 0 ? Math.round((landlord.occupied / landlord.units) * 100) : 0;
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        AGENCY_CARD,
        'group flex w-full min-w-0 flex-col gap-3 p-4 text-left transition hover:border-violet-300 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/40 dark:hover:border-violet-500/40',
      )}
    >
      <div className="flex min-w-0 items-center gap-3">
        <LandlordAvatar name={landlord.name} avatarUrl={landlord.avatarUrl} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-zinc-950 dark:text-white">{landlord.isAgency ? 'Your own units' : landlord.name}</p>
          <p className="truncate text-xs text-zinc-500 dark:text-slate-400">
            {landlord.units} {landlord.units === 1 ? 'unit' : 'units'} · {landlord.occupied} occupied
            {landlord.managementFeePercent > 0 ? ` · ${landlord.managementFeePercent}% fee` : ''}
          </p>
        </div>
        <ChevronRight className="h-4 w-4 shrink-0 text-zinc-400 transition group-hover:translate-x-0.5 group-hover:text-violet-600" />
      </div>

      <div className="h-1.5 overflow-hidden rounded-full bg-zinc-100 dark:bg-white/[0.06]" aria-label={`${occupancy}% occupied`}>
        <div className="h-full rounded-full bg-violet-600 dark:bg-violet-400" style={{ width: `${occupancy}%` }} />
      </div>

      <div className="grid grid-cols-3 gap-2">
        <MiniFigure label="Collected" value={kes(landlord.collected)} tone={landlord.collected > 0 ? 'good' : undefined} />
        <MiniFigure label="Arrears" value={kes(landlord.arrears)} tone={landlord.arrears > 0 ? 'danger' : undefined} />
        <MiniFigure
          label="Repairs"
          value={
            <span className="inline-flex items-center gap-1">
              <Wrench className="h-3 w-3 text-amber-500" />
              {landlord.openRepairs} open
            </span>
          }
        />
      </div>
    </button>
  );
}
