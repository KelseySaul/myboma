import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { toast } from 'sonner';
import { ArrowRight, BadgeCheck, ChevronLeft, ChevronRight, Home, MapPin } from 'lucide-react';
import { useAvailableProperties } from '../../lib/queries';
import { resolveMediaUrl } from '../../lib/fileUrl';
import { formatDisplayMoney, isValidPublicListingPrice, normalizeDisplayText, useDisplayCurrency } from '../../lib/currency';
import { getSavedForLaterIds, toggleSavedForLater } from '../../lib/savedListings';
import ListingDialog from '../listings/LazyListingDialog';
import { TYPE_LABELS, priceUnit, type Listing } from '../listings/types';

const FEATURED_COUNT = 8;
const AUTO_ADVANCE_MS = 5000;

/**
 * Homepage "advert" for rentals: a few of the newest verified listings in a large, swipeable
 * carousel, with the full search living on /listings. One unit per building, so a block of
 * flats doesn't fill the whole strip.
 */
export default function FeaturedListings({ onLoginRequired }: { onLoginRequired: () => void }) {
  const [currency] = useDisplayCurrency();
  const { data, isPending } = useAvailableProperties();
  const [selected, setSelected] = useState<Listing | null>(null);
  const [savedIds, setSavedIds] = useState<Set<string>>(() => getSavedForLaterIds());
  const track = useRef<HTMLDivElement>(null);
  const [paused, setPaused] = useState(false);

  const all = useMemo(
    () => (Array.isArray(data) ? (data as Listing[]) : []).filter((p) => isValidPublicListingPrice(p.price)),
    [data],
  );
  const featured = useMemo(() => {
    const seenBuildings = new Set<string>();
    const picks: Listing[] = [];
    for (const listing of all) {
      if (listing.buildingId) {
        if (seenBuildings.has(listing.buildingId)) continue;
        seenBuildings.add(listing.buildingId);
      }
      picks.push(listing);
      if (picks.length === FEATURED_COUNT) break;
    }
    return picks;
  }, [all]);

  const scrollByCard = (direction: 1 | -1) => {
    const el = track.current;
    if (!el) return;
    const card = el.querySelector<HTMLElement>('[data-card]');
    const step = (card?.offsetWidth ?? el.clientWidth * 0.8) + 16;
    const atEnd = el.scrollLeft + el.clientWidth >= el.scrollWidth - 8;
    if (direction === 1 && atEnd) el.scrollTo({ left: 0, behavior: 'smooth' });
    else el.scrollBy({ left: direction * step, behavior: 'smooth' });
  };

  // Gentle auto-advance, like a rotating ad; stops while hovered, focused or a listing is open.
  useEffect(() => {
    if (paused || selected || featured.length < 2) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) scrollByCard(1);
    }, AUTO_ADVANCE_MS);
    return () => window.clearInterval(timer);
  }, [paused, selected, featured.length]);

  const toggleSave = (event: MouseEvent, id: string) => {
    event.stopPropagation();
    const { saved, next } = toggleSavedForLater(id);
    setSavedIds(next);
    toast.success(saved ? 'Saved for later — no account needed' : 'Removed from saved');
  };

  if (!isPending && featured.length === 0) return null;

  return (
    <section id="homes" aria-labelledby="featured-rentals-heading" className="scroll-mt-20 overflow-hidden bg-zinc-950 py-12 text-white sm:py-20">
      <div className="mx-auto max-w-7xl px-4 sm:px-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-2xl">
            <p className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs font-semibold text-emerald-300">
              <BadgeCheck className="h-3.5 w-3.5" /> Verified by the MyBoma team
            </p>
            <h2 id="featured-rentals-heading" className="mt-3 text-3xl font-extrabold tracking-tight sm:text-5xl">
              Featured rentals
            </h2>
            <p className="mt-2.5 text-sm leading-6 text-zinc-400 sm:text-base sm:leading-7">
              Homes, offices and short stays listed directly by landlords. No agent fees, real photos.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" aria-label="Previous rentals" onClick={() => scrollByCard(-1)}
              className="hidden h-11 w-11 items-center justify-center rounded-full border border-white/20 text-white transition hover:bg-white/10 sm:flex">
              <ChevronLeft className="h-5 w-5" />
            </button>
            <button type="button" aria-label="Next rentals" onClick={() => scrollByCard(1)}
              className="hidden h-11 w-11 items-center justify-center rounded-full border border-white/20 text-white transition hover:bg-white/10 sm:flex">
              <ChevronRight className="h-5 w-5" />
            </button>
            <a href="/listings"
              className="inline-flex h-11 items-center gap-2 rounded-xl bg-white px-5 text-sm font-semibold text-zinc-950 transition hover:bg-zinc-100">
              View all rentals{all.length > 0 ? ` (${all.length})` : ''} <ArrowRight className="h-4 w-4" />
            </a>
          </div>
        </div>

        <div
          ref={track}
          onMouseEnter={() => setPaused(true)}
          onMouseLeave={() => setPaused(false)}
          onFocusCapture={() => setPaused(true)}
          onBlurCapture={() => setPaused(false)}
          onTouchStart={() => setPaused(true)}
          className="-mx-4 mt-8 flex snap-x snap-mandatory gap-4 overflow-x-auto scroll-px-4 px-4 pb-2 [scrollbar-width:none] sm:-mx-6 sm:scroll-px-6 sm:px-6 [&::-webkit-scrollbar]:hidden"
        >
          {isPending
            ? Array.from({ length: 3 }, (_, i) => (
                <div key={i} className="aspect-[4/5] w-[82%] shrink-0 animate-pulse rounded-3xl bg-white/10 sm:w-[46%] lg:w-[31%]" />
              ))
            : featured.map((listing) => {
                const title = normalizeDisplayText(listing.buildingName || listing.title);
                const saved = savedIds.has(listing.id);
                return (
                  <article key={listing.id} data-card
                    className="group relative aspect-[4/5] w-[82%] shrink-0 snap-start overflow-hidden rounded-3xl bg-zinc-800 sm:w-[46%] lg:w-[31%]">
                    <button type="button" onClick={() => setSelected(listing)} aria-label={`${title}, ${normalizeDisplayText(listing.location)}`}
                      className="absolute inset-0 text-left outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-inset">
                      {listing.images?.[0] ? (
                        <img src={resolveMediaUrl(listing.images[0])} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
                          className="h-full w-full object-cover transition-transform duration-700 group-hover:scale-105" />
                      ) : (
                        <span className="flex h-full w-full items-center justify-center text-zinc-500"><Home className="h-10 w-10" /></span>
                      )}
                      <span aria-hidden className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/25 to-black/10" />
                      <span className="absolute left-4 top-4 rounded-full bg-white px-3 py-1 text-xs font-semibold text-zinc-950 shadow-sm">
                        {TYPE_LABELS[listing.type] ?? listing.type}
                      </span>
                      <span className="absolute inset-x-0 bottom-0 block p-5">
                        <span className="block text-2xl font-extrabold tabular-nums sm:text-3xl">
                          {formatDisplayMoney(listing.price, currency)}
                          <span className="ml-1 text-sm font-medium text-zinc-300">/{priceUnit(listing.type)}</span>
                        </span>
                        <span className="mt-1.5 block line-clamp-1 text-base font-semibold">{title}</span>
                        <span className="mt-1 flex items-center gap-1 text-sm text-zinc-300">
                          <MapPin className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">{normalizeDisplayText(listing.location)}</span>
                        </span>
                        <span className="mt-4 inline-flex items-center gap-1.5 text-sm font-semibold text-white">
                          View details <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
                        </span>
                      </span>
                    </button>
                    <button type="button" onClick={(event) => toggleSave(event, listing.id)} aria-pressed={saved}
                      aria-label={saved ? 'Remove from saved for later' : 'Save for later'}
                      className={`absolute right-4 top-4 rounded-full px-3 py-1 text-xs font-semibold shadow-sm backdrop-blur transition ${
                        saved ? 'bg-white text-zinc-950' : 'bg-black/45 text-white hover:bg-black/60'
                      }`}>
                      {saved ? 'Saved' : 'Save'}
                    </button>
                  </article>
                );
              })}
          {!isPending && (
            <a href="/listings" data-card
              className="flex aspect-[4/5] w-[82%] shrink-0 snap-start flex-col justify-end rounded-3xl border border-white/15 bg-gradient-to-br from-violet-600/30 to-white/5 p-6 transition hover:border-white/30 sm:w-[46%] lg:w-[31%]">
              <span className="text-3xl font-extrabold tracking-tight">{all.length > featured.length ? `${all.length - featured.length}+ more` : 'See them all'}</span>
              <span className="mt-2 text-sm leading-6 text-zinc-300">Search every verified rental by area, budget and type.</span>
              <span className="mt-5 inline-flex items-center gap-2 text-sm font-semibold">Browse all rentals <ArrowRight className="h-4 w-4" /></span>
            </a>
          )}
        </div>
      </div>

      <ListingDialog
        listing={selected}
        onClose={() => setSelected(null)}
        liked={false}
        saved={selected ? savedIds.has(selected.id) : false}
        onToggleLike={(event) => {
          event.stopPropagation();
          toast.info('Sign in or create an account to like houses. Use Save to keep it for later without an account.');
          onLoginRequired();
        }}
        onToggleSave={toggleSave}
      />
    </section>
  );
}
