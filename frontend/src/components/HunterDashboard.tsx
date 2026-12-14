import { useState, useEffect, useMemo, type MouseEvent } from 'react';
import { toast } from 'sonner';
import { UserProfile } from '../App';
import { Button } from '@/components/ui/button';
import { Pagination, usePagination } from '@/components/ui/pagination';
import { ArrowUpDown, Bookmark, Heart, Loader2, MapPin, Search, SlidersHorizontal, Wallet, X } from 'lucide-react';
import { useAvailableProperties } from '../lib/queries';
import {
  getLikedPropertyIds,
  getSavedForLaterIds,
  SAVED_LISTINGS_EVENT,
  toggleLikedProperty,
  toggleSavedForLater,
} from '../lib/savedListings';
import {
  formatDisplayMoney,
  isValidPublicListingPrice,
  normalizeDisplayText,
  useDisplayCurrency,
} from '../lib/currency';
import ListingCard from './listings/ListingCard';
import ListingDialog from './listings/LazyListingDialog';
import { priceUnit, type Listing } from './listings/types';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { resolveMediaUrl } from '../lib/fileUrl';
import { MobileTabBar } from './MobileNav';
import { navMeta } from './navMeta';
import { searchListings } from '../../../shared/listingSearch';

const PROPERTY_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'residential', label: 'Homes' },
  { id: 'commercial', label: 'Commercial' },
  { id: 'bnb', label: 'Short stays' },
] as const;

const BUDGET_PRESETS_KES = [15_000, 30_000, 50_000, 100_000, 200_000] as const;

export default function HunterDashboard({
  profile,
  onLoginRequired,
  activeTab,
  setActiveTab,
  variant = 'default',
  externalSearchTerm,
  onExternalSearchChange,
  previewLimit,
}: {
  profile: UserProfile | null;
  onLoginRequired?: () => void;
  activeTab: string;
  setActiveTab: (tab: string) => void;
  variant?: 'default' | 'embedded';
  externalSearchTerm?: string;
  onExternalSearchChange?: (v: string) => void;
  /** Homepage preview: show this many listings and link to /listings instead of paging. */
  previewLimit?: number;
}) {
  const [currency] = useDisplayCurrency();
  const { data: availableProperties, isPending: loading, error: propertiesError } = useAvailableProperties();
  // Filter out invalid/test prices (<= 10 KES) so public listings stay clean and trustworthy.
  const properties = useMemo(
    () => (Array.isArray(availableProperties) ? (availableProperties as Listing[]) : []).filter((p) => isValidPublicListingPrice(p.price)),
    [availableProperties],
  );

  useEffect(() => {
    if (propertiesError) console.error('Failed to load available properties:', propertiesError);
  }, [propertiesError]);

  const [_internalSearchTerm, _setInternalSearchTerm] = useState('');
  const searchTerm = externalSearchTerm !== undefined ? externalSearchTerm : _internalSearchTerm;
  const setSearchTerm = onExternalSearchChange !== undefined ? onExternalSearchChange : _setInternalSearchTerm;
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [locationFilter, setLocationFilter] = useState('all');
  const [maxBudgetKes, setMaxBudgetKes] = useState<number>(0);
  const [sortBy, setSortBy] = useState<'newest' | 'price_asc' | 'price_desc'>('newest');

  const filterType = activeTab === 'dashboard' || activeTab === 'all' || !activeTab ? 'all' : activeTab;
  const setFilterType = setActiveTab;
  const [selected, setSelected] = useState<Listing | null>(null);
  const [openGroup, setOpenGroup] = useState<{ name: string; units: Listing[] } | null>(null);

  const [savedIds, setSavedIds] = useState<Set<string>>(() => getSavedForLaterIds());
  const [likedIds, setLikedIds] = useState<Set<string>>(() => getLikedPropertyIds(profile?.uid));

  useEffect(() => {
    setLikedIds(getLikedPropertyIds(profile?.uid));
  }, [profile?.uid]);

  useEffect(() => {
    const sync = () => {
      setSavedIds(getSavedForLaterIds());
      setLikedIds(getLikedPropertyIds(profile?.uid));
    };
    window.addEventListener(SAVED_LISTINGS_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(SAVED_LISTINGS_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, [profile?.uid]);

  const locationOptions = useMemo(() => {
    const byKey = new Map<string, string>();
    for (const p of properties) {
      const area = normalizeDisplayText((p.location || '').split(',')[0]);
      if (!area) continue;
      const key = area.toLowerCase();
      if (!byKey.has(key)) byKey.set(key, area);
    }
    return [...byKey.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [properties]);

  const handleToggleSave = (e: MouseEvent, id: string) => {
    e.stopPropagation();
    const { saved, next } = toggleSavedForLater(id);
    setSavedIds(next);
    toast.success(saved ? 'Saved for later, no account needed' : 'Removed from saved');
  };

  const handleToggleLike = (e: MouseEvent, id: string) => {
    e.stopPropagation();
    if (!profile) {
      toast.info('Sign in or create an account to like houses. Use the bookmark icon to save for later without an account.');
      onLoginRequired?.();
      return;
    }
    const { liked, next } = toggleLikedProperty(profile.uid, id);
    setLikedIds(next);
    toast.success(liked ? 'Added to your liked houses' : 'Removed from liked houses');
  };

  const ofType = useMemo(() => {
    return properties.filter((p) => {
      if (filterType === 'saved') {
        if (!savedIds.has(p.id)) return false;
      } else if (filterType === 'liked') {
        if (!likedIds.has(p.id)) return false;
      } else if (filterType !== 'all' && p.type !== filterType) {
        return false;
      }

      if (locationFilter !== 'all') {
        const primaryArea = normalizeDisplayText((p.location || '').split(',')[0]).toLowerCase();
        const fullLoc = (p.location || '').toLowerCase();
        if (primaryArea !== locationFilter && !fullLoc.includes(locationFilter)) return false;
      }

      if (maxBudgetKes > 0 && Number(p.price) > maxBudgetKes) {
        return false;
      }

      return true;
    });
  }, [properties, filterType, savedIds, likedIds, locationFilter, maxBudgetKes]);

  const filteredProperties = useMemo(() => {
    const base = searchTerm.trim()
      ? searchListings(ofType, searchTerm).map((result) => result.listing)
      : [...ofType];
    if (sortBy === 'price_asc') {
      return [...base].sort((a, b) => Number(a.price) - Number(b.price));
    }
    if (sortBy === 'price_desc') {
      return [...base].sort((a, b) => Number(b.price) - Number(a.price));
    }
    if (searchTerm.trim()) return base;
    return [...base].sort(
      (a, b) =>
        Number(likedIds.has(b.id)) - Number(likedIds.has(a.id)) ||
        Number(savedIds.has(b.id)) - Number(savedIds.has(a.id)),
    );
  }, [ofType, searchTerm, sortBy, likedIds, savedIds]);

  const hasActiveFilters = Boolean(searchTerm.trim() || locationFilter !== 'all' || maxBudgetKes > 0 || filterType !== 'all' || sortBy !== 'newest');
  const clearAllFilters = () => {
    setSearchTerm('');
    setLocationFilter('all');
    setMaxBudgetKes(0);
    setSortBy('newest');
    setFilterType('all');
  };

  // Units in the same building show once on the homepage; Saved/Liked stay per unit.
  type GridItem = { kind: 'unit'; listing: Listing } | { kind: 'building'; key: string; name: string; units: Listing[] };
  const gridItems: GridItem[] = (() => {
    if (filterType === 'saved' || filterType === 'liked') return filteredProperties.map((listing) => ({ kind: 'unit' as const, listing }));
    const byBuilding = new Map<string, Listing[]>();
    for (const listing of filteredProperties) {
      if (!listing.buildingId) continue;
      byBuilding.set(listing.buildingId, [...(byBuilding.get(listing.buildingId) ?? []), listing]);
    }
    const placed = new Set<string>();
    const items: GridItem[] = [];
    for (const listing of filteredProperties) {
      const units = listing.buildingId ? byBuilding.get(listing.buildingId) ?? [] : [];
      if (units.length < 2) {
        items.push({ kind: 'unit', listing });
      } else if (!placed.has(listing.buildingId!)) {
        placed.add(listing.buildingId!);
        items.push({ kind: 'building', key: listing.buildingId!, name: normalizeDisplayText(listing.buildingName || listing.location), units });
      }
    }
    return items;
  })();

  const listingsPager = usePagination(gridItems, previewLimit ?? 12);

  const filterCount = Number(locationFilter !== 'all') + Number(maxBudgetKes > 0) + Number(sortBy !== 'newest');
  const segmentedFilterBar = (
    <div
      data-tour="hunter-search"
      className={`grid grid-cols-[minmax(0,1fr)_auto] gap-2 rounded-2xl border border-zinc-200/90 p-2 dark:border-white/10 dark:bg-zinc-900/70 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,0.9fr)_minmax(0,0.9fr)_minmax(0,0.85fr)_auto] ${
        variant === 'embedded' ? 'bg-white' : 'bg-zinc-50/70'
      }`}
    >

      <div className="relative flex min-w-0 h-11 items-center rounded-xl border border-zinc-200/80 bg-white px-3 transition focus-within:border-zinc-950 dark:border-white/10 dark:bg-zinc-950">
        <Search className="mr-2 h-3.5 w-3.5 shrink-0 text-zinc-400" aria-hidden />
        <input
          type="search"
          aria-label="Search listings"
          placeholder="Keyword, bedrooms, building…"
          className="h-full min-w-0 w-full bg-transparent text-base sm:text-sm font-medium text-zinc-950 placeholder:text-zinc-400 focus:outline-none dark:text-white"
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
        />
        {searchTerm && (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="Clear search text"
            onClick={() => setSearchTerm('')}
            className="ml-1 rounded-full"
          >
            <X />
          </Button>
        )}
      </div>

      <Button type="button" variant="outline" aria-expanded={filtersOpen} aria-controls="rental-filter-options"
        onClick={() => setFiltersOpen(open => !open)}
        className="h-11 sm:hidden">
        <SlidersHorizontal /> Filters{filterCount > 0 && ` (${filterCount})`}
      </Button>
      <div id="rental-filter-options" className={`col-span-2 grid-cols-2 gap-2 sm:contents ${filtersOpen ? 'grid' : 'hidden'}`}>

        <label className="flex min-w-0 h-11 items-center gap-2 rounded-xl border border-zinc-200/80 bg-white px-3 text-xs transition focus-within:border-zinc-950 dark:border-white/10 dark:bg-zinc-950">
          <MapPin className="h-3.5 w-3.5 shrink-0 text-zinc-400" aria-hidden />
          <span className="sr-only">Location</span>
          <select
            aria-label="Filter by location"
            value={locationFilter}
            onChange={(e) => setLocationFilter(e.target.value)}
            className="h-full min-w-0 w-full cursor-pointer bg-transparent text-xs font-medium text-zinc-900 outline-none dark:text-white [&>option]:bg-white [&>option]:text-zinc-900"
          >
            <option value="all">All locations</option>
            {locationOptions.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>

        <label className="flex min-w-0 h-11 items-center gap-2 rounded-xl border border-zinc-200/80 bg-white px-3 text-xs transition focus-within:border-zinc-950 dark:border-white/10 dark:bg-zinc-950 sm:col-span-1">
          <Wallet className="h-3.5 w-3.5 shrink-0 text-zinc-400" aria-hidden />
          <span className="sr-only">Max budget</span>
          <select
            aria-label="Filter by max budget"
            value={String(maxBudgetKes)}
            onChange={(e) => setMaxBudgetKes(Number(e.target.value) || 0)}
            className="h-full min-w-0 w-full cursor-pointer bg-transparent text-xs font-medium text-zinc-900 outline-none dark:text-white [&>option]:bg-white [&>option]:text-zinc-900"
          >
            <option value="0">Any budget ({currency})</option>
            {BUDGET_PRESETS_KES.map((kesAmount) => (
              <option key={kesAmount} value={String(kesAmount)}>
                Up to {formatDisplayMoney(kesAmount, currency)}
              </option>
            ))}
          </select>
        </label>

        <label className="col-span-2 flex min-w-0 h-11 items-center gap-2 rounded-xl border border-zinc-200/80 bg-white px-3 text-xs transition focus-within:border-zinc-950 dark:border-white/10 dark:bg-zinc-950 sm:col-span-1">
          <ArrowUpDown className="h-3.5 w-3.5 shrink-0 text-zinc-400" aria-hidden />
          <span className="sr-only">Sort listings</span>
          <select
            aria-label="Sort listings"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as 'newest' | 'price_asc' | 'price_desc')}
            className="h-full min-w-0 w-full cursor-pointer bg-transparent text-xs font-medium text-zinc-900 outline-none dark:text-white [&>option]:bg-white [&>option]:text-zinc-900"
          >
            <option value="newest">Sort: Newest</option>
            <option value="price_asc">Price: Low to high</option>
            <option value="price_desc">Price: High to low</option>
          </select>
        </label>
      </div>
      {/* Clear all button when filters active */}
      {hasActiveFilters && (
        <Button
          type="button"
          variant="outline"
          onClick={clearAllFilters}
          className="col-span-2 h-11 sm:col-span-1"
        >
          <X />
          Reset
        </Button>
      )}
    </div>
  );

  const SavedIcon = navMeta('saved').icon;
  const LikedIcon = navMeta('liked').icon;
  const filterChips = (
    <div data-tour="hunter-filters" className="no-scrollbar flex max-w-full gap-1.5 overflow-x-auto pb-0.5">
      {PROPERTY_FILTERS.map((f) => {
        const Icon = navMeta(f.id).icon;
        return (
        <button
          key={f.id}
          type="button"
          onClick={() => setFilterType(f.id)}
          className={`flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
            filterType === f.id
              ? 'bg-[#173663] text-white dark:bg-white dark:text-[#102646]'
              : 'border border-slate-200 bg-white text-slate-600 hover:border-[#173663]/40 hover:text-[#173663] dark:border-white/10 dark:bg-zinc-900 dark:text-zinc-300'
          }`}
        >
          <Icon className="h-3.5 w-3.5" />
          {f.label}
        </button>
        );
      })}
      <button
        type="button"
        onClick={() => setFilterType('saved')}
        className={`flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
          filterType === 'saved'
            ? 'bg-[#173663] text-white dark:bg-white dark:text-[#102646]'
            : 'border border-slate-200 bg-white text-slate-600 hover:border-[#173663]/40 hover:text-[#173663] dark:border-white/10 dark:bg-zinc-900 dark:text-zinc-300'
        }`}
      >
        <SavedIcon className="h-3.5 w-3.5" />
        Saved{savedIds.size > 0 ? ` (${savedIds.size})` : ''}
      </button>
      {profile && (
        <button
          type="button"
          onClick={() => setFilterType('liked')}
          className={`flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
            filterType === 'liked'
              ? 'bg-pink-500 text-white'
              : 'border border-zinc-200 bg-white text-zinc-600 hover:border-zinc-400 hover:text-zinc-950 dark:border-white/10 dark:bg-zinc-900 dark:text-zinc-300'
          }`}
        >
          <LikedIcon className="h-3.5 w-3.5" />
          Liked{likedIds.size > 0 ? ` (${likedIds.size})` : ''}
        </button>
      )}
    </div>
  );

  return (
    <div className={`w-full min-w-0 animate-in fade-in duration-300 ${variant === 'embedded' ? 'bg-white pb-4' : 'db pb-24 sm:pb-8'}`}>
      {variant === 'embedded' ? (
        <div className="space-y-3 px-2 sm:px-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {filterChips}
            <p className="text-xs font-medium text-zinc-500">
              {loading
                ? 'Loading spaces…'
                : `${filteredProperties.length} ${filteredProperties.length === 1 ? 'space' : 'spaces'}${
                    filterType === 'saved' ? ' saved' : filterType === 'liked' ? ' liked' : ' verified direct'
                  }`}
            </p>
          </div>
          {segmentedFilterBar}
        </div>
      ) : (
        <div className="border-b border-zinc-200/80 bg-white px-4 py-4 dark:border-white/[0.08] dark:bg-[#181922] sm:px-6 sm:py-6 md:px-8">
          <div className="flex flex-col justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                {filteredProperties.length} {filteredProperties.length === 1 ? 'place' : 'places'} available
              </p>
              <h1 className="text-xl font-bold tracking-tight text-zinc-950 dark:text-white sm:text-2xl md:text-3xl">
                Find a place
              </h1>
            </div>
            {segmentedFilterBar}
          </div>
          <div className="mt-3">{filterChips}</div>
        </div>
      )}

      <div data-tour="hunter-grid" className={`mt-5 sm:mt-7 ${variant === 'embedded' ? 'px-2 sm:px-0' : 'px-3 sm:px-6 md:px-8'}`}>
        {loading ? (
          <div className="flex flex-col items-center justify-center gap-3 py-20">
            <Loader2 className="h-6 w-6 animate-spin text-zinc-400" />
            <p className="text-xs font-medium text-zinc-400">Loading spaces…</p>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-x-2.5 gap-y-5 sm:gap-x-5 sm:gap-y-8 lg:grid-cols-3 xl:grid-cols-4">
              {listingsPager.pageItems.map((item) => {
                if (item.kind === 'unit') {
                  return (
                    <ListingCard
                      key={item.listing.id}
                      listing={item.listing}
                      liked={likedIds.has(item.listing.id)}
                      saved={savedIds.has(item.listing.id)}
                      onToggleLike={handleToggleLike}
                      onToggleSave={handleToggleSave}
                      onOpen={setSelected}
                    />
                  );
                }
                const cover = item.units.find((u) => u.images?.[0]) ?? item.units[0];
                const cheapest = Math.min(...item.units.map((u) => Number(u.price) || 0));
                return (
                  <ListingCard
                    key={`building-${item.key}`}
                    listing={{ ...cover, id: `building-${item.key}`, title: item.name, price: cheapest }}
                    unitCount={item.units.length}
                    liked={false}
                    saved={false}
                    onToggleLike={handleToggleLike}
                    onToggleSave={handleToggleSave}
                    onOpen={() => setOpenGroup({ name: item.name, units: item.units })}
                  />
                );
              })}
            </div>
            {previewLimit ? (
              gridItems.length > 0 && (
                <div className="mt-8 flex justify-center">
                  <a
                    href="/listings"
                    className="inline-flex h-11 items-center justify-center rounded-xl bg-[#173663] px-6 text-sm font-semibold text-white shadow-xs transition hover:bg-[#102646]"
                  >
                    View all {filteredProperties.length} listings
                  </a>
                </div>
              )
            ) : (
              <div className="mt-6">
                <Pagination
                  page={listingsPager.page}
                  pageCount={listingsPager.pageCount}
                  total={listingsPager.total}
                  pageSize={listingsPager.pageSize}
                  onPageChange={listingsPager.setPage}
                  label="listings"
                />
              </div>
            )}
          </>
        )}

        {filteredProperties.length === 0 && !loading && (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-xl bg-zinc-100 text-zinc-400 dark:bg-zinc-800">
              {filterType === 'saved' ? <Bookmark className="h-4 w-4" fill="currentColor" /> : filterType === 'liked' ? <Heart className="h-4 w-4" fill="currentColor" /> : <Search className="h-4 w-4" />}
            </div>
            {filterType === 'saved' ? (
              <>
                <h3 className="mb-1 text-base font-bold text-zinc-950 dark:text-white">No saved houses yet</h3>
                <p className="max-w-xs text-xs text-zinc-500">Tap the bookmark icon on any listing to save it for later, with no account needed.</p>
                <Button variant="outline" size="sm" className="mt-4" onClick={() => setFilterType('all')}>
                  Browse all homes
                </Button>
              </>
            ) : filterType === 'liked' ? (
              <>
                <h3 className="mb-1 text-base font-bold text-zinc-950 dark:text-white">No liked houses yet</h3>
                <p className="max-w-xs text-xs text-zinc-500">Tap the heart icon on any listing to add it to your favorites.</p>
                <Button variant="outline" size="sm" className="mt-4" onClick={() => setFilterType('all')}>
                  Browse all homes
                </Button>
              </>
            ) : hasActiveFilters ? (
              <>
                <h3 className="mb-1 text-base font-bold text-zinc-950 dark:text-white">Nothing matches your filters</h3>
                <p className="max-w-xs text-xs text-zinc-500">Try a higher budget, another area, or reset the filters.</p>
                <Button variant="outline" size="sm" className="mt-4" onClick={clearAllFilters}>
                  Clear filters
                </Button>
              </>
            ) : (
              <>
                <h3 className="mb-1 text-base font-bold text-zinc-950 dark:text-white">No listings yet</h3>
                <p className="max-w-xs text-xs text-zinc-500">New homes and spaces appear here as soon as landlords publish them.</p>
              </>
            )}
          </div>
        )}
      </div>

      <Dialog open={Boolean(openGroup)} onOpenChange={(open) => !open && setOpenGroup(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{openGroup?.name}</DialogTitle>
            <DialogDescription>
              {openGroup?.units.length} units available{openGroup?.units[0]?.location ? ` · ${normalizeDisplayText(openGroup.units[0].location)}` : ''}. Tap a unit to see photos and request a viewing.
            </DialogDescription>
          </DialogHeader>
          <ul className="max-h-[60vh] divide-y divide-zinc-100 overflow-auto dark:divide-zinc-800">
            {openGroup?.units.map((unit) => (
              <li key={unit.id}>
                <button
                  type="button"
                  onClick={() => {
                    setOpenGroup(null);
                    setSelected(unit);
                  }}
                  className="flex w-full items-center gap-3 rounded-lg px-1 py-2.5 text-left transition hover:bg-zinc-50 dark:hover:bg-zinc-800/60"
                >
                  <span className="h-14 w-20 shrink-0 overflow-hidden rounded-lg bg-zinc-100 dark:bg-zinc-800">
                    {unit.images?.[0] && <img src={resolveMediaUrl(unit.images[0])} alt="" loading="lazy" className="h-full w-full object-cover" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-zinc-950 dark:text-white">
                      {unit.unitNumber ? `Unit ${unit.unitNumber}` : normalizeDisplayText(unit.title)}
                    </span>
                    <span className="block truncate text-xs text-zinc-500">{normalizeDisplayText(unit.title)}</span>
                  </span>
                  <span className="shrink-0 text-sm font-semibold tabular-nums text-zinc-950 dark:text-white">
                    {formatDisplayMoney(unit.price, currency)}
                    <span className="text-xs font-normal text-zinc-500">/{priceUnit(unit.type) === 'night' ? 'night' : 'mo'}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>

      <ListingDialog
        listing={selected}
        onClose={() => setSelected(null)}
        liked={selected ? likedIds.has(selected.id) : false}
        saved={selected ? savedIds.has(selected.id) : false}
        onToggleLike={handleToggleLike}
        onToggleSave={handleToggleSave}
        prefill={profile ? { name: profile.displayName, email: profile.email, phone: profile.phone } : undefined}
      />

      {/* Mobile Bottom Navigation Bar for signed-in hunters */}
      {profile && variant !== 'embedded' && (
        <MobileTabBar
          role="hunter"
          activeId={filterType}
          onSelect={setFilterType}
          tabs={[...PROPERTY_FILTERS, { id: 'saved', label: 'Saved' }]}
        />
      )}
    </div>
  );
}
