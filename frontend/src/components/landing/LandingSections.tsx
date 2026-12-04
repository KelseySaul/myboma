import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import {
  ArrowRight,
  Building2,
  Check,
  ChevronLeft,
  ChevronRight,
  FileText,
  Laptop,
  Receipt,
  Search,
  Smartphone,
  Sparkles,
  Users,
  Wallet,
} from 'lucide-react';
import {
  DEFAULT_SUBSCRIPTION_PLANS,
  formatPlanLimitSummary,
  getDynamicPlanAmount,
  type BillingPeriod,
  type DynamicSubscriptionPlan,
} from '../../../../shared/landlordSubscription';
import { formatDisplayMoney, useDisplayCurrency } from '../../lib/currency';
import { useSubscriptionPlans } from '../../lib/queries';
import Reveal from './Reveal';

/** Hero backgrounds, pre-blurred and compressed by scripts/build-hero-images.mjs. */
const HERO_IMAGES = ['/hero/hero-1.webp', '/hero/hero-2.webp', '/hero/hero-3.webp', '/hero/hero-4.webp', '/hero/hero-5.webp'];
const SLIDE_MS = 6500;

export type ListingType = 'all' | 'residential' | 'commercial' | 'bnb';

/* Hero (Minimal, Clean, Uncluttered) --------------------------------------- */

interface HeroProps {
  onBrowse: () => void;
  onStartLandlord: () => void;
  onExploreDemo: () => void;
  onSearch?: (query: string) => void;
}

const QUICK_SEARCH_AREAS = ['Kilimani', 'Westlands', 'Kileleshwa', 'Lavington', 'Parklands', '2 Bedroom'] as const;

export function LandingHero({ onBrowse, onStartLandlord, onExploreDemo, onSearch }: HeroProps) {
  const [audience, setAudience] = useState<'landlords' | 'renters'>('landlords');
  const [heroQuery, setHeroQuery] = useState('');
  const [slide, setSlide] = useState(0);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timer = setInterval(() => setSlide((current) => (current + 1) % HERO_IMAGES.length), SLIDE_MS);
    return () => clearInterval(timer);
  }, []);

  const triggerAreaFilter = (area: string) => {
    if (onSearch && area.trim()) {
      onSearch(area.trim());
    } else {
      onBrowse();
    }
  };

  const handleHeroSearchSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (heroQuery.trim() && onSearch) {
      onSearch(heroQuery.trim());
    } else {
      onBrowse();
    }
  };

  return (
    <section className="relative isolate flex min-h-[580px] flex-col justify-between overflow-hidden bg-zinc-950 pt-24 sm:min-h-[82svh] sm:max-h-[840px] sm:pt-28">
      {/* Load only slide 0 eagerly for fast LCP; reveal subsequent slides after mount */}
      {HERO_IMAGES.map((src, index) => {
        if (index > 0 && !mounted) return null;
        return (
          <img
            key={src}
            src={src}
            alt=""
            aria-hidden
            fetchPriority={index === 0 ? 'high' : 'low'}
            loading={index === 0 ? 'eager' : 'lazy'}
            decoding="async"
            className={`pointer-events-none absolute inset-0 -z-20 h-full w-full object-cover transition-[opacity,transform] duration-[1400ms] ease-out ${
              index === slide ? 'scale-105 opacity-100' : 'scale-110 opacity-0'
            }`}
          />
        );
      })}

      {/* Layered architectural dark scrim for crisp black-and-white legibility */}
      <div
        aria-hidden
        className="absolute inset-0 -z-10 bg-gradient-to-b from-zinc-950/82 via-zinc-950/55 to-zinc-950/90"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_center,transparent_25%,rgba(9,9,11,0.58)_100%)]"
      />

      {/* Focused Centered Hero Composition */}
      <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col items-center justify-center px-5 py-12 text-center sm:px-8 sm:py-16">
        {/* Interactive Audience Toggle Pill */}
        <div
          role="tablist"
          aria-label="Choose your MyBoma view"
          className="mb-8 inline-flex rounded-full border border-white/20 bg-black/45 p-1 backdrop-blur-xl"
        >
          <button
            type="button"
            role="tab"
            aria-selected={audience === 'landlords'}
            onClick={() => setAudience('landlords')}
            className={`rounded-full px-4 py-2 text-xs font-semibold transition sm:px-5 sm:text-sm ${
              audience === 'landlords'
                ? 'bg-white text-zinc-950 shadow-sm'
                : 'text-zinc-300 hover:text-white'
            }`}
          >
            For Landlords &amp; Agencies
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={audience === 'renters'}
            onClick={() => setAudience('renters')}
            className={`rounded-full px-4 py-2 text-xs font-semibold transition sm:px-5 sm:text-sm ${
              audience === 'renters'
                ? 'bg-white text-zinc-950 shadow-sm'
                : 'text-zinc-300 hover:text-white'
            }`}
          >
            Find a Rental
          </button>
        </div>

        {audience === 'landlords' ? (
          <div className="mx-auto max-w-3xl animate-in fade-in duration-300">
            <h1 className="text-[2.3rem] font-extrabold leading-[1.08] tracking-[-0.03em] text-white sm:text-6xl lg:text-[4.25rem]">
              Manage your rentals.
              <span className="mt-2.5 block font-semibold text-zinc-300">
                Track every unit calmly.
              </span>
            </h1>
            <p className="mx-auto mt-5 max-w-xl text-sm leading-6 text-zinc-300 sm:text-base sm:leading-7">
              Automate monthly rent invoices, let tenants pay you directly via M-Pesa or bank transfer, and keep receipts, leases, and repairs in one quiet workspace.
            </p>

            <div className="mt-8 flex flex-col justify-center gap-3 sm:mt-10 sm:flex-row sm:gap-4">
              <button
                type="button"
                onClick={onStartLandlord}
                className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-white px-7 text-sm font-semibold text-zinc-950 shadow-lg shadow-black/25 transition hover:bg-zinc-100 active:scale-[0.98]"
              >
                Start free — up to 2 units
                <ArrowRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={onExploreDemo}
                className="inline-flex h-12 items-center justify-center gap-2 rounded-xl border border-white/25 bg-white/10 px-7 text-sm font-semibold text-white backdrop-blur-md transition hover:border-white/45 hover:bg-white/15 active:scale-[0.98]"
              >
                Explore live demo
              </button>
            </div>
          </div>
        ) : (
          <div className="mx-auto w-full max-w-3xl animate-in fade-in duration-300">
            <h1 className="text-[2.3rem] font-extrabold leading-[1.08] tracking-[-0.03em] text-white sm:text-6xl lg:text-[4.25rem]">
              Find verified rentals.
              <span className="mt-2.5 block font-semibold text-zinc-300">
                Direct from owners &amp; managers.
              </span>
            </h1>

            <form
              onSubmit={handleHeroSearchSubmit}
              className="mx-auto mt-8 flex w-full max-w-2xl flex-col gap-2 rounded-2xl border border-white/20 bg-white/10 p-2 backdrop-blur-xl sm:flex-row"
            >
              <div className="flex flex-1 items-center gap-2.5 rounded-xl bg-white px-3.5 py-2.5 text-zinc-950">
                <Search className="h-4 w-4 shrink-0 text-zinc-400" aria-hidden />
                <input
                  type="search"
                  value={heroQuery}
                  onChange={(event) => setHeroQuery(event.target.value)}
                  placeholder="Search area, bedrooms, or building (e.g. Kilimani 2BR)..."
                  aria-label="Search rental listings"
                  className="w-full bg-transparent text-sm font-medium text-zinc-950 placeholder:text-zinc-400 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-white px-6 text-sm font-semibold text-zinc-950 transition hover:bg-zinc-100 sm:h-auto"
              >
                Search
                <ArrowRight className="h-4 w-4" />
              </button>
            </form>

            <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
              <span className="text-xs font-medium text-zinc-400">Popular areas:</span>
              {QUICK_SEARCH_AREAS.map((area) => (
                <button
                  key={area}
                  type="button"
                  onClick={() => triggerAreaFilter(area)}
                  className="rounded-full border border-white/15 bg-white/[0.08] px-3.5 py-1.5 text-xs font-medium text-zinc-100 backdrop-blur-xs transition hover:border-white/40 hover:bg-white/15"
                >
                  {area}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Minimal Slide Indicator Strip */}
      <div className="mx-auto flex w-full max-w-7xl items-center justify-end px-5 py-4 sm:px-8">
        <div className="flex items-center gap-3">
          <span className="font-mono text-[11px] font-medium tabular-nums text-zinc-400">
            0{slide + 1} / 0{HERO_IMAGES.length}
          </span>
          <div className="flex gap-1.5" role="tablist" aria-label="Background photos">
            {HERO_IMAGES.map((src, index) => (
              <button
                key={src}
                type="button"
                role="tab"
                aria-selected={index === slide}
                aria-label={`Show photo ${index + 1}`}
                onClick={() => setSlide(index)}
                className={`h-1.5 rounded-full transition-all ${
                  index === slide ? 'w-7 bg-white' : 'w-1.5 bg-white/35 hover:bg-white/70'
                }`}
              />
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

/* Public Listings Section (Clean — Category Image Cards Removed) ----------- */

interface ListingsProps {
  children: ReactNode;
}

export function ListingsSection({ children }: ListingsProps) {
  return (
    <section id="homes" className="scroll-mt-20 bg-white px-2 py-12 sm:px-6 sm:py-20">
      <div className="mx-auto max-w-7xl">
        <Reveal className="max-w-2xl px-2 sm:px-0">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-zinc-500">Available now</p>
          <h2 className="mt-2 text-2xl font-extrabold tracking-tight text-zinc-950 sm:text-4xl">
            Spaces listed directly on MyBoma
          </h2>
          <p className="mt-2.5 text-sm leading-6 text-zinc-600 sm:text-base sm:leading-7">
            Apartments, commercial offices, and short stays published directly by landlords and property managers — filter by location, category, or budget.
          </p>
        </Reveal>
        <Reveal delay={60} className="mt-6 sm:mt-8">
          {children}
        </Reveal>
      </div>
    </section>
  );
}

/* Studio Real-Life Hardware Mockups (Mockups-Design style, zero text) ------ */

function StudioPhoneMockup({
  src,
  alt,
  compact = false,
  onClick,
}: {
  src: string;
  alt: string;
  compact?: boolean;
  onClick?: () => void;
}) {
  return (
    <div
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={onClick ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); } } : undefined}
      aria-label={onClick ? alt : undefined}
      className={`group relative flex flex-col items-center select-none ${onClick ? 'cursor-pointer' : ''}`}
    >
      {/* Natural/Black Titanium Chassis with milled chamfer highlights & side hardware buttons */}
      <div
        className={`relative transition-transform duration-500 ease-out group-hover:-translate-y-1.5 ${
          compact ? 'w-[186px] sm:w-[216px] lg:w-[238px]' : 'w-[252px] sm:w-[292px]'
        }`}
      >
        {/* Left Action + Volume hardware buttons */}
        <span aria-hidden className="absolute -left-[2.5px] top-[15%] h-[5%] w-[2.5px] rounded-l-xs bg-gradient-to-b from-zinc-500 via-zinc-700 to-zinc-600 shadow-xs" />
        <span aria-hidden className="absolute -left-[2.5px] top-[23%] h-[10%] w-[2.5px] rounded-l-xs bg-gradient-to-b from-zinc-500 via-zinc-700 to-zinc-600 shadow-xs" />
        <span aria-hidden className="absolute -left-[2.5px] top-[35%] h-[10%] w-[2.5px] rounded-l-xs bg-gradient-to-b from-zinc-500 via-zinc-700 to-zinc-600 shadow-xs" />
        {/* Right Power button */}
        <span aria-hidden className="absolute -right-[2.5px] top-[26%] h-[13%] w-[2.5px] rounded-r-xs bg-gradient-to-b from-zinc-500 via-zinc-700 to-zinc-600 shadow-xs" />

        {/* Milled titanium rim + realistic studio shadow */}
        <div className="rounded-[2.85rem] bg-gradient-to-br from-zinc-400 via-zinc-800 to-zinc-600 p-[2.5px] shadow-[0_38px_70px_-20px_rgba(9,9,11,0.38),0_12px_24px_-10px_rgba(9,9,11,0.22)] ring-1 ring-black/10">
          {/* Inner glossy black glass bezel */}
          <div className="overflow-hidden rounded-[2.68rem] bg-[#09090b] p-[8px] sm:p-[9px]">
            {/* OLED display glass */}
            <div className="relative overflow-hidden rounded-[2.15rem] bg-white">
              {/* Hardware Dynamic Island pill overlaid on display */}
              <span
                aria-hidden
                className="pointer-events-none absolute left-1/2 top-2.5 z-20 flex h-[16px] w-[62px] -translate-x-1/2 items-center justify-end rounded-full bg-zinc-950 px-1.5 shadow-inner sm:h-[18px] sm:w-[70px]"
              >
                <span className="h-2 w-2 rounded-full bg-zinc-800 ring-1 ring-zinc-700/80" />
              </span>

              {/* Subtle diagonal studio glass reflection */}
              <span
                aria-hidden
                className="pointer-events-none absolute inset-0 z-10 bg-gradient-to-tr from-transparent via-white/[0.04] to-white/[0.16]"
              />

              {/* Crisp App Screenshot */}
              <div className="aspect-[375/812] w-full overflow-hidden bg-white pt-6">
                <img
                  src={src}
                  alt={alt}
                  loading="lazy"
                  decoding="async"
                  className="h-full w-full object-cover object-top"
                />
              </div>

              {/* Bottom home gesture indicator */}
              <span
                aria-hidden
                className="pointer-events-none absolute bottom-1.5 left-1/2 z-20 h-[3.5px] w-20 -translate-x-1/2 rounded-full bg-zinc-900/75"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Layered realistic studio floor contact shadow */}
      <div aria-hidden className="mt-4 h-3 w-[72%] rounded-full bg-zinc-950/18 blur-lg" />
    </div>
  );
}

function StudioLaptopMockup({
  src,
  alt,
  onClick,
}: {
  src: string;
  alt: string;
  onClick?: () => void;
}) {
  return (
    <div
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={onClick ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); } } : undefined}
      aria-label={onClick ? alt : undefined}
      className={`group relative mx-auto flex w-full max-w-[820px] flex-col items-center select-none ${onClick ? 'cursor-pointer' : ''}`}
    >
      <div className="w-full transition-transform duration-500 ease-out group-hover:-translate-y-1">
        {/* Precision Aluminum Display Lid */}
        <div className="mx-auto w-[88%] rounded-t-[1.25rem] bg-gradient-to-b from-zinc-300 via-zinc-500 to-zinc-700 p-[2px] shadow-[0_34px_75px_-22px_rgba(9,9,11,0.34)] ring-1 ring-black/10">
          <div className="relative overflow-hidden rounded-t-[1.15rem] bg-[#0a0a0c] px-[8px] pb-[10px] pt-[12px] sm:px-[12px] sm:pb-[13px] sm:pt-[16px]">
            {/* Studio camera notch */}
            <div
              aria-hidden
              className="absolute left-1/2 top-0 z-20 flex h-[12px] w-[52px] -translate-x-1/2 items-center justify-center rounded-b-md bg-[#0a0a0c] sm:h-[14px] sm:w-[64px]"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-zinc-800 ring-1 ring-zinc-700" />
            </div>

            {/* Subtle studio display glass sheen */}
            <div className="relative overflow-hidden rounded-[0.35rem] bg-white ring-1 ring-white/10">
              <span
                aria-hidden
                className="pointer-events-none absolute inset-0 z-10 bg-gradient-to-tr from-transparent via-white/[0.03] to-white/[0.12]"
              />
              <img
                src={src}
                alt={alt}
                loading="lazy"
                decoding="async"
                className="block aspect-[16/9] w-full object-cover object-top"
              />
            </div>
          </div>
        </div>

        {/* Dark anodized hinge gap */}
        <div aria-hidden className="mx-auto h-[3px] w-[88%] bg-gradient-to-r from-zinc-700 via-zinc-950 to-zinc-700" />

        {/* Unibody Silver-Aluminum Keyboard Deck / Base */}
        <div className="relative w-full">
          <div className="relative h-3.5 w-full rounded-b-[1.15rem] rounded-t-[2px] border-t border-white/80 bg-gradient-to-r from-zinc-300 via-zinc-100 to-zinc-300 shadow-[0_14px_28px_-8px_rgba(9,9,11,0.28)] sm:h-4.5">
            {/* Machined thumb indent */}
            <span
              aria-hidden
              className="absolute left-1/2 top-0 h-[5px] w-16 -translate-x-1/2 rounded-b-lg bg-gradient-to-b from-zinc-400/90 to-zinc-300/80 shadow-inner sm:h-[6px] sm:w-24"
            />
          </div>
          {/* Bottom metallic taper + rubber feet */}
          <div aria-hidden className="mx-auto h-[3px] w-[95%] rounded-b-full bg-gradient-to-r from-zinc-400 via-zinc-500 to-zinc-400" />
          <div aria-hidden className="mx-auto flex w-[84%] justify-between">
            <span className="h-[2.5px] w-7 rounded-b-full bg-zinc-700/80" />
            <span className="h-[2.5px] w-7 rounded-b-full bg-zinc-700/80" />
          </div>
        </div>
      </div>

      {/* Layered realistic studio floor shadow */}
      <div aria-hidden className="mt-2 h-4 w-[86%] rounded-full bg-zinc-950/16 blur-xl" />
    </div>
  );
}

/* Wordless Interactive Real-Life Mockup Showcase --------------------------- */

interface MockupScene {
  id: string;
  laptop: { src: string; alt: string };
  phone: { src: string; alt: string };
}

const STUDIO_SCENES: MockupScene[] = [
  {
    id: 'rent-ledger',
    laptop: {
      src: '/screenshots/myboma%20(3).png',
      alt: 'MyBoma desktop rent and payments screen',
    },
    phone: {
      src: '/screenshots/myboma%20(1).png',
      alt: 'MyBoma mobile rent and payments screen',
    },
  },
  {
    id: 'workspaces-properties',
    laptop: {
      src: '/screenshots/myboma%20(5).png',
      alt: 'MyBoma desktop workspaces and platforms screen',
    },
    phone: {
      src: '/screenshots/myboma%20(7).png',
      alt: 'MyBoma mobile properties and buildings screen',
    },
  },
];

export function LandlordFeatures(_props?: { onStartLandlord?: () => void }) {
  const [sceneIndex, setSceneIndex] = useState(0);
  const [viewMode, setViewMode] = useState<'both' | 'laptop' | 'phone'>('both');
  const scene = STUDIO_SCENES[sceneIndex];

  const prevScene = () => setSceneIndex((i) => (i - 1 + STUDIO_SCENES.length) % STUDIO_SCENES.length);
  const nextScene = () => setSceneIndex((i) => (i + 1) % STUDIO_SCENES.length);

  return (
    <section
      id="workspace-demo"
      aria-label="Interactive product screenshots"
      className="scroll-mt-20 bg-white px-4 py-12 sm:px-6 sm:py-20"
    >
      <span id="landlords" className="sr-only scroll-mt-20" aria-hidden />
      <div className="mx-auto max-w-6xl">
        <Reveal>
          <div className="relative flex flex-col items-center">
            {/* Minimal icon-only device view selector (zero visible words) */}
            <div
              className="mb-8 inline-flex items-center gap-1 rounded-full border border-zinc-200 bg-white p-1 shadow-2xs"
              role="tablist"
              aria-label="Choose device preview"
            >
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'both'}
                aria-label="Show laptop and phone mockups"
                onClick={() => setViewMode('both')}
                className={`inline-flex h-8 items-center gap-1 rounded-full px-3 transition ${
                  viewMode === 'both' ? 'bg-zinc-950 text-white' : 'text-zinc-500 hover:text-zinc-950'
                }`}
              >
                <Laptop className="h-3.5 w-3.5" />
                <Smartphone className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'laptop'}
                aria-label="Show laptop mockup"
                onClick={() => setViewMode('laptop')}
                className={`inline-flex h-8 w-8 items-center justify-center rounded-full transition ${
                  viewMode === 'laptop' ? 'bg-zinc-950 text-white' : 'text-zinc-500 hover:text-zinc-950'
                }`}
              >
                <Laptop className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'phone'}
                aria-label="Show phone mockup"
                onClick={() => setViewMode('phone')}
                className={`inline-flex h-8 w-8 items-center justify-center rounded-full transition ${
                  viewMode === 'phone' ? 'bg-zinc-950 text-white' : 'text-zinc-500 hover:text-zinc-950'
                }`}
              >
                <Smartphone className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Interactive Studio Stage — pure white canvas, zero text */}
            <div className="relative flex w-full items-center justify-center">
              <button
                type="button"
                onClick={prevScene}
                aria-label="Previous screenshot"
                className="absolute left-0 top-1/2 z-30 hidden h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-zinc-200 bg-white/95 text-zinc-900 shadow-sm backdrop-blur-xs transition hover:border-zinc-400 hover:bg-zinc-50 md:inline-flex"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>

              <div
                key={`${scene.id}-${viewMode}`}
                className="w-full animate-in fade-in duration-300 md:px-14"
              >
                {viewMode === 'both' ? (
                  <div className="relative mx-auto flex flex-col items-center justify-center gap-8 md:block md:max-w-[940px] md:pb-6 md:pt-2">
                    <div className="w-full md:w-[84%]">
                      <StudioLaptopMockup
                        src={scene.laptop.src}
                        alt={scene.laptop.alt}
                        onClick={nextScene}
                      />
                    </div>
                    <div className="md:absolute md:bottom-0 md:right-2 md:z-20">
                      <StudioPhoneMockup
                        src={scene.phone.src}
                        alt={scene.phone.alt}
                        compact
                        onClick={nextScene}
                      />
                    </div>
                  </div>
                ) : viewMode === 'laptop' ? (
                  <div className="mx-auto w-full max-w-[860px] py-2">
                    <StudioLaptopMockup
                      src={scene.laptop.src}
                      alt={scene.laptop.alt}
                      onClick={nextScene}
                    />
                  </div>
                ) : (
                  <div className="mx-auto flex justify-center py-2">
                    <StudioPhoneMockup
                      src={scene.phone.src}
                      alt={scene.phone.alt}
                      onClick={nextScene}
                    />
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={nextScene}
                aria-label="Next screenshot"
                className="absolute right-0 top-1/2 z-30 hidden h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-zinc-200 bg-white/95 text-zinc-900 shadow-sm backdrop-blur-xs transition hover:border-zinc-400 hover:bg-zinc-50 md:inline-flex"
              >
                <ChevronRight className="h-5 w-5" />
              </button>
            </div>

            {/* Minimal dot switcher + mobile chevrons (zero visible words) */}
            <div className="mt-6 flex items-center justify-center gap-4">
              <button
                type="button"
                onClick={prevScene}
                aria-label="Previous screenshot"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-zinc-200 bg-white text-zinc-900 transition hover:bg-zinc-50 md:hidden"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>

              <div className="flex items-center gap-2" role="tablist" aria-label="Choose screenshot">
                {STUDIO_SCENES.map((item, idx) => (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={sceneIndex === idx}
                    aria-label={`View screenshot ${idx + 1}`}
                    onClick={() => setSceneIndex(idx)}
                    className={`h-2 rounded-full transition-all ${
                      sceneIndex === idx ? 'w-8 bg-zinc-950' : 'w-2 bg-zinc-300 hover:bg-zinc-500'
                    }`}
                  />
                ))}
              </div>

              <button
                type="button"
                onClick={nextScene}
                aria-label="Next screenshot"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-zinc-200 bg-white text-zinc-900 transition hover:bg-zinc-50 md:hidden"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

/* Compact 3-Step "How Rent Collection Works" Strip ------------------------- */

export function RentCollectionStrip() {
  const steps = [
    {
      step: '01',
      title: 'Auto-Invoice',
      body: 'Monthly rent, water meters, and recurring service charges generate automatically before every due date.',
      icon: FileText,
    },
    {
      step: '02',
      title: 'Direct Payment to Landlord',
      body: 'Tenants pay you directly via your own M-Pesa Paybill, Till, phone, bank account, or cash — and submit their payment reference in one tap.',
      icon: Wallet,
    },
    {
      step: '03',
      title: 'Instant Receipt & Ledger Sync',
      body: 'Confirm payments in one click (or import your bank/M-Pesa CSV), update balances automatically, and email branded PDF receipts.',
      icon: Receipt,
    },
  ];

  return (
    <section className="bg-white px-4 py-14 sm:px-6 sm:py-20">
      <div className="mx-auto max-w-7xl">
        <Reveal className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-zinc-500">
              How rent collection works
            </p>
            <h2 className="mt-2 text-2xl font-extrabold tracking-tight text-zinc-950 sm:text-3xl">
              From due date to confirmed receipt in three steps.
            </h2>
          </div>
          <p className="max-w-sm text-xs leading-5 text-zinc-500 sm:text-right sm:text-sm">
            Tenants always pay directly into your account — MyBoma never holds your rent.
          </p>
        </Reveal>

        <Reveal delay={70} className="mt-8 grid gap-4 md:grid-cols-3">
          {steps.map((item, idx) => {
            const Icon = item.icon;
            return (
              <div
                key={item.step}
                className="relative flex flex-col rounded-2xl border border-zinc-200 bg-zinc-50/50 p-5 sm:p-6"
              >
                <div className="flex items-center justify-between">
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-zinc-200 bg-white text-zinc-950 shadow-2xs">
                    <Icon className="h-4 w-4" strokeWidth={2} />
                  </span>
                  <span className="font-mono text-xs font-semibold text-zinc-400">STEP {item.step}</span>
                </div>
                <h3 className="mt-4 text-base font-bold text-zinc-950">{item.title}</h3>
                <p className="mt-1.5 text-sm leading-6 text-zinc-600">{item.body}</p>
                {idx < steps.length - 1 && (
                  <span
                    aria-hidden
                    className="pointer-events-none absolute -right-3 top-1/2 z-10 hidden h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full border border-zinc-200 bg-white text-zinc-500 shadow-2xs md:flex"
                  >
                    <ArrowRight className="h-3 w-3" />
                  </span>
                )}
              </div>
            );
          })}
        </Reveal>
      </div>
    </section>
  );
}

/* Interactive "Free up to 2 units" Pricing Preview Section ----------------- */

const CLEAN_PLAN_AUDIENCE: Record<string, string> = {
  free: 'Individual landlords starting with 1–2 units.',
  starter: 'Small residential blocks, courts, or commercial suites.',
  pro: 'Growing multi-building landlords with caretakers.',
  proplus: 'Property management agencies & multi-landlord portfolios.',
};

const CLEAN_PLAN_HIGHLIGHTS: Record<string, string[]> = {
  free: [
    'Digital tenant & rent ledger',
    'Direct payment logging & receipts',
    'Expense tracking & vacant listings',
  ],
  starter: [
    'Automated email & SMS reminders',
    'Branded PDF rent receipts',
    'Maintenance & repair ticket hub',
  ],
  pro: [
    'Bank & M-Pesa CSV reconciliation',
    'Tenant self-service portal & aging reports',
    'Caretaker & field staff access',
  ],
  proplus: [
    'Multi-landlord agency portfolios',
    'Whitelabel branding & owner statements',
    'Utility meter billing & priority support',
  ],
};

export function PricingPreviewSection({ onStartLandlord }: { onStartLandlord: () => void }) {
  const [billing, setBilling] = useState<BillingPeriod>('monthly');
  const [currency, setCurrency] = useDisplayCurrency();
  const { data: livePlans } = useSubscriptionPlans();

  const plans: DynamicSubscriptionPlan[] = (Array.isArray(livePlans) && livePlans.length ? livePlans : DEFAULT_SUBSCRIPTION_PLANS)
    .filter((p) => p.isActive !== false)
    .slice(0, 4);

  return (
    <section
      id="pricing"
      className="scroll-mt-20 border-t border-zinc-200/80 bg-zinc-50 px-4 py-14 sm:px-6 sm:py-24"
    >
      <div className="mx-auto max-w-7xl">
        <Reveal className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-zinc-500">
              Transparent prepaid pricing
            </p>
            <h2 className="mt-2 text-2xl font-extrabold tracking-tight text-zinc-950 sm:text-4xl">
              Free up to 2 units. Scale when your portfolio grows.
            </h2>
            <p className="mt-2.5 text-sm leading-6 text-zinc-600 sm:text-base">
              Tenants, caretakers, and house hunters always use MyBoma free. Tenants pay rent directly to you — never through a middleman.
            </p>
          </div>

          {/* Billing Period + Currency Controls */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div
              role="tablist"
              aria-label="Billing interval"
              className="inline-flex rounded-xl border border-zinc-200 bg-white p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={billing === 'monthly'}
                onClick={() => setBilling('monthly')}
                className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                  billing === 'monthly' ? 'bg-zinc-950 text-white' : 'text-zinc-600 hover:text-zinc-950'
                }`}
              >
                Monthly
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={billing === 'yearly'}
                onClick={() => setBilling('yearly')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                  billing === 'yearly' ? 'bg-zinc-950 text-white' : 'text-zinc-600 hover:text-zinc-950'
                }`}
              >
                Yearly
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                    billing === 'yearly' ? 'bg-white/20 text-white' : 'bg-zinc-100 text-zinc-700'
                  }`}
                >
                  Save 2 mo
                </span>
              </button>
            </div>

            <div className="inline-flex rounded-xl border border-zinc-200 bg-white p-1" role="group" aria-label="Pricing currency">
              {(['KES', 'USD', 'GBP'] as const).map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => setCurrency(code)}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                    currency === code ? 'bg-zinc-950 text-white' : 'text-zinc-500 hover:text-zinc-950'
                  }`}
                >
                  {code}
                </button>
              ))}
            </div>
          </div>
        </Reveal>

        {/* 4 Clean Black-and-White Plan Cards */}
        <Reveal delay={70} className="mt-9 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {plans.map((plan) => {
            const isFree = plan.monthlyPriceKes <= 0;
            const isPopular = plan.id === 'pro' || Boolean(plan.badge);
            const totalKes = getDynamicPlanAmount(plan, billing);
            const monthlyEquivalentKes = billing === 'yearly' ? Math.round(totalKes / 12) : totalKes;
            const summary = formatPlanLimitSummary(plan.maxListings, plan.maxBuildings);
            const description = CLEAN_PLAN_AUDIENCE[plan.id] || plan.description;
            const highlights = CLEAN_PLAN_HIGHLIGHTS[plan.id] || plan.highlights.slice(0, 3);

            return (
              <div
                key={plan.id}
                className={`flex flex-col justify-between rounded-2xl border p-5 transition sm:p-6 ${
                  isPopular
                    ? 'border-zinc-950 bg-zinc-950 text-white shadow-xl shadow-zinc-950/15'
                    : 'border-zinc-200 bg-white text-zinc-950 hover:border-zinc-300'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-base font-bold">{plan.label}</h3>
                    {isPopular && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-0.5 text-[10px] font-semibold text-white">
                        <Sparkles className="h-3 w-3" />
                        Popular
                      </span>
                    )}
                    {isFree && !isPopular && (
                      <span className="rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-0.5 text-[10px] font-semibold text-zinc-700">
                        Forever free
                      </span>
                    )}
                  </div>

                  <p className={`mt-1.5 text-xs leading-5 ${isPopular ? 'text-zinc-300' : 'text-zinc-500'}`}>
                    {description}
                  </p>

                  <div className="mt-5 flex items-baseline gap-1.5">
                    <span className="text-3xl font-extrabold tabular-nums tracking-tight">
                      {isFree ? 'Free' : formatDisplayMoney(monthlyEquivalentKes, currency)}
                    </span>
                    {!isFree && (
                      <span className={`text-xs font-medium ${isPopular ? 'text-zinc-400' : 'text-zinc-500'}`}>
                        / month
                      </span>
                    )}
                  </div>
                  <p className={`mt-1 text-[11px] ${isPopular ? 'text-zinc-400' : 'text-zinc-500'}`}>
                    {isFree
                      ? 'No card required · Upgrade anytime'
                      : billing === 'yearly'
                        ? `Billed ${formatDisplayMoney(totalKes, currency)} yearly`
                        : 'Prepaid monthly · Cancel anytime'}
                  </p>

                  <div
                    className={`mt-4 inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold ${
                      isPopular ? 'bg-white/10 text-zinc-100' : 'bg-zinc-100 text-zinc-800'
                    }`}
                  >
                    {plan.agencyAccess ? <Users className="h-3.5 w-3.5" /> : <Building2 className="h-3.5 w-3.5" />}
                    {summary}
                  </div>

                  <ul className="mt-5 space-y-2.5">
                    {highlights.map((bullet) => (
                      <li key={bullet} className="flex items-start gap-2 text-xs leading-5">
                        <Check
                          className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                            isPopular ? 'text-emerald-400' : 'text-zinc-950'
                          }`}
                        />
                        <span className={isPopular ? 'text-zinc-200' : 'text-zinc-600'}>{bullet}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <button
                  type="button"
                  onClick={onStartLandlord}
                  className={`mt-6 inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl text-xs font-semibold transition active:scale-[0.98] ${
                    isPopular
                      ? 'bg-white text-zinc-950 hover:bg-zinc-100'
                      : 'bg-zinc-950 text-white hover:bg-zinc-800'
                  }`}
                >
                  {isFree ? 'Start free' : `Choose ${plan.label}`}
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })}
        </Reveal>

        {currency !== 'KES' && (
          <p className="mt-4 text-center text-[11px] text-zinc-500">
            Displayed {currency} amounts are indicative equivalents converted from base KES pricing.
          </p>
        )}
      </div>
    </section>
  );
}

/* Final Closing CTA Band --------------------------------------------------- */

export function GetStarted({ onStartLandlord, onSignIn }: { onStartLandlord: () => void; onSignIn: () => void }) {
  return (
    <section className="bg-white px-4 py-14 sm:px-6 sm:py-20">
      <Reveal className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-6 rounded-3xl border border-zinc-800 bg-zinc-950 px-6 py-9 text-white shadow-xl sm:flex-row sm:items-center sm:px-10 sm:py-12">
        <div className="max-w-xl">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-zinc-400">Ready in minutes</p>
          <h2 className="mt-2 text-2xl font-extrabold tracking-tight sm:text-3xl">
            Add your first 2 units free — keep your existing properties, tenants, and receipts in one ledger.
          </h2>
        </div>
        <div className="flex w-full flex-col gap-2.5 sm:w-auto sm:flex-row sm:gap-3">
          <button
            type="button"
            onClick={onStartLandlord}
            className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-white px-6 text-sm font-semibold text-zinc-950 transition hover:bg-zinc-100 active:scale-[0.98]"
          >
            Start free
            <ArrowRight className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onSignIn}
            className="inline-flex h-11 items-center justify-center rounded-xl border border-white/20 bg-white/[0.06] px-6 text-sm font-semibold text-white transition hover:bg-white/15 active:scale-[0.98]"
          >
            Sign in
          </button>
        </div>
      </Reveal>
    </section>
  );
}
