import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  ArrowRight,
  BadgeCheck,
  Building2,
  Check,
  ChevronDown,
  Globe2,
  Monitor,
  Search,
  ShieldCheck,
  Smartphone,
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
import { tenantConfig } from '../../config/tenant';
import { formatDisplayMoney } from '../../lib/currency';
import { useSubscriptionPlans } from '../../lib/queries';
import Reveal from './Reveal';

/** Hero backgrounds, pre-blurred and compressed by scripts/build-hero-images.mjs. */
const HERO_IMAGES = ['/hero/hero-1.webp', '/hero/hero-2.webp', '/hero/hero-3.webp', '/hero/hero-4.webp', '/hero/hero-5.webp'];

/** Advances on its own every `delay` ms; skips ticks while the tab is hidden. */
function useSlideshow(length: number, delay: number) {
  const [index, setIndex] = useState(0);
  const [previous, setPrevious] = useState<number | null>(null);
  useEffect(() => {
    if (length < 2) return;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      setIndex((current) => {
        setPrevious(current);
        return (current + 1) % length;
      });
    }, delay);
    return () => window.clearInterval(timer);
  }, [length, delay]);
  return { index, previous };
}

/**
 * Full-bleed photo backdrop: the incoming photo fades in over the outgoing one so it never dips to
 * black while each photo slowly zooms out. Only the current and next photos are mounted.
 */
export function HeroBackdrop({ images, delay = 7000 }: { images: readonly string[]; delay?: number }) {
  const { index, previous } = useSlideshow(images.length, delay);
  const [mounted, setMounted] = useState(1);
  useEffect(() => {
    const t = window.setTimeout(() => setMounted((n) => Math.min(images.length, Math.max(n, index + 2))), 1500);
    return () => window.clearTimeout(t);
  }, [index, images.length]);

  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 -z-20 overflow-hidden">
      {images.slice(0, mounted).map((src, i) => {
        const state = i === index ? 'on' : i === previous ? 'prev' : 'off';
        return (
          <img
            key={src}
            src={src}
            alt=""
            fetchPriority={i === 0 ? 'high' : 'low'}
            decoding="async"
            data-state={state}
            className="hero-shot absolute inset-0 size-full object-cover"
          />
        );
      })}
    </div>
  );
}

export type ListingType = 'all' | 'residential' | 'commercial' | 'bnb';

/* 1. Editorial Hero -------------------------------------------------------- */

interface HeroProps {
  onBrowse: () => void;
  onStartLandlord: () => void;
  onExploreDemo: () => void;
  onSearch?: (query: string) => void;
}

const QUICK_SEARCH_AREAS = ['Kilimani', 'Westlands', 'Kileleshwa', 'Lavington', 'Parklands', '2 Bedroom'] as const;

const HERO_PROOF_ITEMS = [
  '0% commission on rent',
  'Paid directly to your M-Pesa or bank',
  'Phone-verified listings',
  'Free up to 2 units',
] as const;

export function LandingHero({ onBrowse, onStartLandlord, onExploreDemo, onSearch }: HeroProps) {
  const [audience, setAudience] = useState<'landlords' | 'renters'>('landlords');
  const [heroQuery, setHeroQuery] = useState('');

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
    <section className="relative isolate flex min-h-[100svh] flex-col overflow-hidden bg-zinc-950 pt-20 sm:min-h-[86svh] sm:pt-28">
      <HeroBackdrop images={HERO_IMAGES} />

      <div
        aria-hidden
        className="absolute inset-0 -z-10 bg-gradient-to-b from-zinc-950/65 via-zinc-950/42 to-zinc-950/92 sm:from-zinc-950/78 sm:via-zinc-950/50 sm:to-zinc-950/90"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_center,transparent_25%,rgba(9,9,11,0.54)_100%)]"
      />

      <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col items-start justify-end px-5 pb-10 pt-8 text-left sm:items-center sm:justify-center sm:px-8 sm:py-16 sm:text-center">
        {/* Audience Switcher */}
        <div
          role="tablist"
          aria-label="Choose your MY-BOMA CLOUD view"
          className="mb-6 inline-flex rounded-full border border-white/20 bg-black/45 p-1 backdrop-blur-xl"
        >
          <button
            type="button"
            role="tab"
            aria-selected={audience === 'landlords'}
            onClick={() => setAudience('landlords')}
            className={`rounded-full px-4 py-2 text-xs font-semibold transition sm:px-5 sm:text-sm ${
              audience === 'landlords'
                ? 'bg-white text-[#102646] shadow-sm'
                : 'text-zinc-200 hover:text-white'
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
                ? 'bg-white text-[#102646] shadow-sm'
                : 'text-zinc-200 hover:text-white'
            }`}
          >
            Find a Rental
          </button>
        </div>

        {audience === 'landlords' ? (
          <div className="max-w-3xl animate-in fade-in slide-in-from-bottom-3 duration-500 sm:mx-auto">
            <h1 className="text-[2.25rem] font-extrabold leading-[1.06] tracking-[-0.03em] text-white sm:text-6xl lg:text-[4.25rem]">
              Manage your rentals.
              <span className="mt-2 hidden font-semibold text-zinc-300 sm:block">
                Keep every unit and payment clear.
              </span>
            </h1>
            <p className="mt-4 max-w-xl text-sm leading-6 text-zinc-200 sm:mx-auto sm:mt-5 sm:text-base sm:leading-7">
              Built in Nairobi and used worldwide. Send monthly invoices, track repairs, and collect rent directly to your M-Pesa or bank account with zero commission.
            </p>

            <div className="mt-7 flex flex-col gap-3 sm:mt-9 sm:flex-row sm:justify-center sm:gap-3.5">
              <button
                type="button"
                onClick={onStartLandlord}
                className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-white px-7 text-sm font-semibold text-[#102646] shadow-lg shadow-black/30 transition hover:bg-zinc-100 active:scale-[0.98]"
              >
                Start free (up to 2 units)
                <ArrowRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={onExploreDemo}
                className="inline-flex h-12 items-center justify-center gap-2 rounded-xl border border-white/25 bg-white/10 px-7 text-sm font-semibold text-white backdrop-blur-md transition hover:border-white/45 hover:bg-white/15 active:scale-[0.98]"
              >
                Try the live demo
              </button>
            </div>

            <ul className="mt-8 flex flex-wrap gap-x-5 gap-y-2 border-t border-white/15 pt-5 text-xs text-zinc-200 sm:justify-center">
              {HERO_PROOF_ITEMS.map((item) => (
                <li key={item} className="inline-flex items-center gap-1.5">
                  <Check className="h-3.5 w-3.5 shrink-0 text-white" aria-hidden />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <div className="w-full max-w-3xl animate-in fade-in slide-in-from-bottom-3 duration-500 sm:mx-auto">
            <h1 className="text-[2.25rem] font-extrabold leading-[1.06] tracking-[-0.03em] text-white sm:text-6xl lg:text-[4.25rem]">
              Find verified rentals.
              <span className="mt-2 hidden font-semibold text-zinc-300 sm:block">
                Enquire directly with landlords.
              </span>
            </h1>
            <p className="mt-4 max-w-xl text-sm leading-6 text-zinc-200 sm:mx-auto sm:mt-5 sm:text-base">
              Every public listing requires at least two genuine photos and a reachable phone number reviewed by our team. Free to enquire, with zero viewing fees.
            </p>

            <form
              onSubmit={handleHeroSearchSubmit}
              className="mt-6 flex w-full max-w-2xl gap-2 rounded-2xl border border-white/20 bg-white/10 p-2 backdrop-blur-xl sm:mx-auto sm:flex-row"
            >
              <div className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl bg-white px-3.5 py-2.5 text-slate-950">
                <Search className="h-4 w-4 shrink-0 text-[#173663]" aria-hidden />
                <input
                  type="search"
                  value={heroQuery}
                  onChange={(event) => setHeroQuery(event.target.value)}
                  placeholder="Area, bedrooms, or building"
                  aria-label="Search rental listings"
                  className="min-w-0 w-full bg-transparent text-base font-medium text-slate-950 placeholder:text-slate-400 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-white px-6 text-sm font-semibold text-[#102646] transition hover:bg-zinc-100 sm:h-auto"
              >
                Search
                <ArrowRight className="h-4 w-4" />
              </button>
            </form>

            <div className="mt-5 hidden flex-wrap items-center justify-center gap-2 sm:flex">
              <span className="text-xs font-medium text-zinc-300">Popular areas:</span>
              {QUICK_SEARCH_AREAS.map((area) => (
                <button
                  key={area}
                  type="button"
                  onClick={() => triggerAreaFilter(area)}
                  className="rounded-full border border-white/20 bg-white/[0.08] px-3.5 py-1.5 text-xs font-medium text-zinc-100 backdrop-blur-xs transition hover:border-white/45 hover:bg-white/15"
                >
                  {area}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

/* 2. Grounded Trust & Verification Architecture Strip ---------------------- */

const TRUST_GUARANTEES = [
  {
    icon: Wallet,
    title: 'Zero rent custody',
    body: 'Tenants pay straight into your own M-Pesa Paybill, Till, bank account, or in cash. MY-BOMA CLOUD never holds rent funds and takes 0% commission.',
  },
  {
    icon: BadgeCheck,
    title: 'Phone-verified listings',
    body: 'Public listings require at least 2 real photos and a reachable phone number checked by our team before going live. Enquiring is always free.',
  },
  {
    icon: ShieldCheck,
    title: 'Data protection & upload safety',
    body: 'Operated under Kenya Data Protection Act 2019 principles, with database-level landlord isolation and automated ClamAV malware scanning on uploads.',
  },
  {
    icon: Globe2,
    title: 'Built in Nairobi, ready worldwide',
    body: 'Designed around real East African rental workflows while working cleanly for landlords, agencies, and tenants anywhere in the world.',
  },
] as const;

export function TrustGuaranteesStrip() {
  return (
    <section
      aria-label="How MY-BOMA CLOUD protects landlords and renters"
      className="border-b border-slate-200/80 bg-[#F7F6F3]"
    >
      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 sm:py-14">
        <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          {TRUST_GUARANTEES.map(({ icon: Icon, title, body }, idx) => (
            <Reveal
              key={title}
              delay={idx * 75}
              className="rounded-2xl border border-slate-200/90 bg-white p-5 transition duration-300 hover:-translate-y-0.5 hover:border-[#173663]/40 hover:shadow-md hover:shadow-slate-900/5 sm:p-6"
            >
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#173663]/15 bg-[#EDF3FC] text-[#173663]">
                  <Icon className="h-4 w-4" aria-hidden />
                </span>
                <h2 className="text-sm font-bold tracking-tight text-slate-950">{title}</h2>
              </div>
              <p className="mt-3 text-xs leading-5 text-slate-600 sm:text-[13px] sm:leading-6">{body}</p>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

/* 3. Public Listings Section ----------------------------------------------- */

interface ListingsProps {
  children: ReactNode;
}

export function ListingsSection({ children }: ListingsProps) {
  return (
    <section id="homes" className="scroll-mt-20 bg-white px-2 py-12 sm:px-6 sm:py-20">
      <div className="mx-auto max-w-7xl">
        <Reveal className="flex flex-col gap-3 px-2 sm:flex-row sm:items-end sm:justify-between sm:px-0">
          <div className="max-w-2xl">
            <h2 className="text-2xl font-extrabold tracking-tight text-slate-950 sm:text-4xl">
              Find a rental
            </h2>
            <p className="mt-2 text-sm leading-6 text-slate-600 sm:text-base">
              Homes, commercial spaces, and short stays published directly by landlords and property managers. Never pay a viewing fee before visiting in person.
            </p>
          </div>
          <a
            href="/listings"
            className="inline-flex shrink-0 items-center gap-1.5 text-sm font-semibold text-[#173663] underline decoration-[#173663]/35 underline-offset-4 transition hover:text-[#102646] hover:decoration-[#173663]"
          >
            Browse all listings
            <ArrowRight className="h-4 w-4" />
          </a>
        </Reveal>
        <Reveal delay={80} className="mt-6 sm:mt-8">
          {children}
        </Reveal>
      </div>
    </section>
  );
}

/* 4. Interactive Workspace Walkthrough ------------------------------------- */

const WORKSPACE_TABS = [
  {
    id: 'rent',
    step: '01',
    label: 'Rent & arrears board',
    headline: 'Know who has paid and who is overdue in seconds.',
    description:
      'Every occupied unit shows its monthly balance, partial payments, and due dates on one screen. Send reminders or confirm received payments in one tap.',
    points: [
      'Automatic monthly rent invoices with utility and garbage line items',
      'Separate status tracking for paid, partial, due soon, and overdue units',
      'One-click branded PDF receipts and full exportable CSV ledger',
    ],
    phone: 5,
    desktop: 4,
  },
  {
    id: 'overview',
    step: '02',
    label: 'Portfolio overview',
    headline: 'Collections, occupancy, and repairs across every building.',
    description:
      'Whether you manage 2 units or multiple landlord portfolios as an agency, see collected rent, vacancies, and open repair requests in one place.',
    points: [
      'Monthly collection progress against expected rent across units',
      'Expense logging alongside rent income to see real net earnings',
      'Multi-landlord agency switching and owner statements on Enterprise',
    ],
    phone: 6,
    desktop: 2,
  },
  {
    id: 'properties',
    step: '03',
    label: 'Units, tenants & caretakers',
    headline: 'Organize buildings, invite tenants, and assign caretakers.',
    description:
      'Add units with templates and camera photos, publish verified vacancies to house hunters, and let caretakers log repairs and meter readings without seeing owner payouts.',
    points: [
      '7-day secure setup links for tenants and property caretakers',
      'Scoped caretaker permissions for repairs, inspections, and meters',
      'Built-in listing verification checks before vacant units go public',
    ],
    phone: 1,
    desktop: 3,
  },
] as const;

export function LandlordFeatures({ onStartLandlord }: { onStartLandlord?: () => void }) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [device, setDevice] = useState<'phone' | 'desktop'>(() =>
    typeof window !== 'undefined' && window.matchMedia('(max-width: 639px)').matches ? 'phone' : 'desktop',
  );
  const manualDeviceRef = useRef(false);

  const selectDevice = (next: 'phone' | 'desktop') => {
    manualDeviceRef.current = true;
    setDevice(next);
  };

  useEffect(() => {
    const size = window.matchMedia('(max-width: 639px)');
    const update = () => {
      if (!manualDeviceRef.current) {
        setDevice(size.matches ? 'phone' : 'desktop');
      }
    };
    size.addEventListener('change', update);
    return () => size.removeEventListener('change', update);
  }, []);

  const current = WORKSPACE_TABS[activeIndex];

  return (
    <section
      id="workspace-demo"
      aria-label="Inside the MY-BOMA CLOUD workspace"
      className="scroll-mt-20 border-y border-slate-200/80 bg-[#F2F5FA] px-4 py-14 sm:px-6 sm:py-24"
    >
      <span id="landlords" className="sr-only scroll-mt-20" aria-hidden />
      <div className="mx-auto max-w-7xl">
        <Reveal className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="max-w-2xl">
            <h2 className="text-2xl font-extrabold tracking-tight text-slate-950 sm:text-4xl">
              Built for daily property operations, not decorative charts.
            </h2>
          </div>

          <div
            role="group"
            aria-label="Switch preview device"
            className="inline-flex w-fit rounded-xl border border-slate-200/90 bg-white p-1 shadow-2xs"
          >
            <button
              type="button"
              onClick={() => selectDevice('desktop')}
              aria-pressed={device === 'desktop'}
              className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition ${
                device === 'desktop' ? 'bg-[#173663] text-white' : 'text-slate-600 hover:text-slate-950'
              }`}
            >
              <Monitor className="h-3.5 w-3.5" aria-hidden />
              Desktop
            </button>
            <button
              type="button"
              onClick={() => selectDevice('phone')}
              aria-pressed={device === 'phone'}
              className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition ${
                device === 'phone' ? 'bg-[#173663] text-white' : 'text-slate-600 hover:text-slate-950'
              }`}
            >
              <Smartphone className="h-3.5 w-3.5" aria-hidden />
              Mobile
            </button>
          </div>
        </Reveal>

        <div className="mt-8 grid gap-6 lg:grid-cols-12 lg:items-start lg:gap-8">
          {/* Left: Structured Workflow Selector */}
          <Reveal variant="left" delay={60} className="space-y-3 lg:col-span-5">
            <div role="tablist" aria-label="Workspace features" className="space-y-2.5">
              {WORKSPACE_TABS.map((tab, idx) => {
                const selected = idx === activeIndex;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setActiveIndex(idx)}
                    className={`w-full rounded-2xl border p-4 text-left transition sm:p-5 ${
                      selected
                        ? 'border-[#173663] bg-white shadow-sm ring-1 ring-[#173663]/15'
                        : 'border-slate-200/80 bg-white/75 hover:border-[#173663]/40 hover:bg-white'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <span
                        className={`rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold ${
                          selected
                            ? 'bg-[#E6EFFC] text-[#173663]'
                            : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        {tab.step}
                      </span>
                      <span className="text-sm font-bold text-slate-950">{tab.label}</span>
                    </div>
                    <p className="mt-1.5 text-xs leading-5 text-slate-600 sm:text-sm sm:leading-6">
                      {tab.headline}
                    </p>
                    {selected && (
                      <div className="mt-4 border-t border-slate-100 pt-3.5">
                        <p className="text-xs leading-5 text-slate-600">{tab.description}</p>
                        <ul className="mt-3 space-y-2">
                          {tab.points.map((pt) => (
                            <li key={pt} className="flex items-start gap-2 text-xs leading-5 text-slate-800">
                              <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#173663]" aria-hidden />
                              <span>{pt}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </button>
                );
              })}
            </div>

            {onStartLandlord && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={onStartLandlord}
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-[#173663] px-5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#102646] active:scale-[0.98]"
                >
                  Create your free workspace
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            )}
          </Reveal>

          {/* Right: Crisp Product Screenshot Frame */}
          <Reveal variant="right" delay={120} className="lg:col-span-7">
            <div className="rounded-2xl border border-slate-200/90 bg-white p-3 shadow-sm sm:p-5">
              {device === 'desktop' ? (
                <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
                  <div className="flex items-center gap-2 border-b border-slate-200 bg-[#F7F6F3] px-3.5 py-2">
                    <span className="h-2.5 w-2.5 rounded-full bg-slate-300" aria-hidden />
                    <span className="h-2.5 w-2.5 rounded-full bg-slate-300" aria-hidden />
                    <span className="h-2.5 w-2.5 rounded-full bg-slate-300" aria-hidden />
                    <span className="ml-2 truncate font-mono text-[11px] text-slate-500">
                      myboma.org · {current.label}
                    </span>
                  </div>
                  <img
                    key={`desktop-${current.id}`}
                    src={`/screenshots/bomanew%20(${current.desktop}).png`}
                    alt={`MY-BOMA CLOUD desktop screen showing ${current.label}`}
                    loading="lazy"
                    className="block aspect-[1902/908] w-full bg-white object-contain"
                  />
                </div>
              ) : (
                <div className="flex flex-col items-center py-2">
                  <div className="w-[min(74vw,270px)] overflow-hidden rounded-[1.75rem] border-[6px] border-[#0B1A30] bg-white shadow-md">
                    <img
                      key={`phone-${current.id}`}
                      src={`/screenshots/bomanew%20(${current.phone}).png`}
                      alt={`MY-BOMA CLOUD mobile screen showing ${current.label}`}
                      loading="lazy"
                      className="block aspect-[371/820] w-full object-contain"
                    />
                  </div>
                </div>
              )}
              <div className="mt-3 flex items-center justify-between gap-2 px-1 text-xs text-slate-500">
                <span>Actual product interface ({device === 'desktop' ? 'Web dashboard' : 'Mobile view'})</span>
                <span className="font-mono font-semibold text-[#173663] tabular-nums">
                  {current.step} / 0{WORKSPACE_TABS.length}
                </span>
              </div>
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  );
}

/* 5. Compact 3-Step "How Rent Collection Works" Grid ----------------------- */

export function RentCollectionStrip() {
  const steps = [
    {
      step: '01',
      title: 'Monthly invoices generate automatically',
      body: 'Rent, water meter readings, and recurring service charges appear on each tenant account before the due date with clear line items.',
    },
    {
      step: '02',
      title: 'Tenants pay you directly',
      body: 'Tenants pay straight into your M-Pesa Paybill, Till, phone, bank account, or in cash, then submit their payment reference in one tap.',
    },
    {
      step: '03',
      title: 'Confirm, reconcile, and email receipts',
      body: 'Confirm payments in one click or import your M-Pesa/bank CSV statement. Balances update immediately and PDF receipts go out automatically.',
    },
  ];

  return (
    <section className="bg-white px-4 py-14 sm:px-6 sm:py-20">
      <div className="mx-auto max-w-7xl">
        <Reveal className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="text-2xl font-extrabold tracking-tight text-slate-950 sm:text-3xl">
              From due date to confirmed receipt in three steps.
            </h2>
          </div>
          <p className="max-w-sm text-xs leading-5 text-slate-500 sm:text-right sm:text-sm">
            Tenants always pay directly into your account. MY-BOMA CLOUD never holds your rent.
          </p>
        </Reveal>

        <div className="mt-8 grid gap-4 md:grid-cols-3">
          {steps.map((item, idx) => (
            <Reveal
              key={item.step}
              delay={idx * 90}
              className="flex flex-col rounded-2xl border border-slate-200/90 bg-[#F9F9FB] p-6 transition duration-300 hover:-translate-y-0.5 hover:border-[#173663]/40 sm:p-7"
            >
              <span className="w-fit rounded-lg border border-[#173663]/15 bg-[#EDF3FC] px-2.5 py-1 font-mono text-[11px] font-bold text-[#173663]">
                STEP {item.step}
              </span>
              <h3 className="mt-4 text-base font-bold text-slate-950">{item.title}</h3>
              <p className="mt-2 text-sm leading-6 text-slate-600">{item.body}</p>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

/* 6. Transparent Prepaid Pricing Section (Live Superadmin Sync) ------------ */

const CLEAN_PLAN_AUDIENCE: Record<string, string> = {
  free: 'Individual landlords starting with 1 to 2 units.',
  starter: 'Small residential blocks, courts, or commercial suites.',
  pro: 'Growing multi-building landlords with caretakers.',
  proplus: 'Property management agencies and multi-landlord portfolios.',
};

const CLEAN_PLAN_HIGHLIGHTS: Record<string, string[]> = {
  free: [
    'Digital tenant and rent ledger',
    'Direct payment logging and PDF receipts',
    'Expense tracking and verified vacant listings',
  ],
  starter: [
    'Automated email and push rent reminders',
    'Branded PDF rent receipts',
    'Maintenance and repair ticket hub',
  ],
  pro: [
    'Bank and M-Pesa CSV reconciliation',
    'Tenant self-service portal and arrears aging',
    'Caretaker and field staff accounts',
  ],
  proplus: [
    'Multi-landlord agency portfolios',
    'Whitelabel branding and owner statements',
    'Utility meter billing and priority support',
  ],
};

export function PricingPreviewSection({ onStartLandlord }: { onStartLandlord: () => void }) {
  const [billing, setBilling] = useState<BillingPeriod>('monthly');
  const { data: livePlans } = useSubscriptionPlans();

  const plans: DynamicSubscriptionPlan[] = (Array.isArray(livePlans) && livePlans.length ? livePlans : DEFAULT_SUBSCRIPTION_PLANS)
    .filter((p) => p.isActive !== false);

  const freePlan = plans.find((p) => p.monthlyPriceKes <= 0);
  const freeUnitLimit = freePlan?.maxListings ?? 2;
  const hasExplicitBadge = plans.some((p) => Boolean(p.badge));

  return (
    <section
      id="pricing"
      className="scroll-mt-20 border-t border-slate-200/80 bg-[#F2F5FA] px-4 py-14 sm:px-6 sm:py-24"
    >
      <div className="mx-auto max-w-7xl">
        <Reveal className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl">
            <h2 className="text-2xl font-extrabold tracking-tight text-slate-950 sm:text-4xl">
              Free up to {freeUnitLimit} units. Pay only when your portfolio grows.
            </h2>
            <p className="mt-2.5 text-sm leading-6 text-slate-600 sm:text-base">
              Tenants, caretakers, and house hunters always use MY-BOMA CLOUD free. Landlord plans are prepaid in KSh with no surprise auto-renewals.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div
              role="tablist"
              aria-label="Billing interval"
              className="inline-flex rounded-xl border border-slate-200/90 bg-white p-1 shadow-2xs"
            >
              {([
                { id: 'monthly', label: 'Monthly' },
                { id: 'quarterly', label: 'Quarterly' },
                { id: 'yearly', label: 'Yearly', tag: 'Save' },
              ] as const).map((tab) => {
                const selected = billing === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setBilling(tab.id)}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition sm:px-3.5 ${
                      selected ? 'bg-[#173663] text-white' : 'text-slate-600 hover:text-slate-950'
                    }`}
                  >
                    {tab.label}
                    {'tag' in tab && tab.tag && (
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                          selected ? 'bg-amber-300 text-[#102646]' : 'bg-amber-100 text-amber-900'
                        }`}
                      >
                        {tab.tag}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </Reveal>

        <div className="mt-8 grid grid-cols-1 gap-4 sm:mt-9 sm:grid-cols-2 lg:grid-cols-4">
          {plans.map((plan, index) => {
            const previous = index > 0 ? plans[index - 1] : null;
            const isFree = plan.monthlyPriceKes <= 0;
            const isPopular = Boolean(plan.badge) || (!hasExplicitBadge && plan.id === 'pro');
            const totalKes = getDynamicPlanAmount(plan, billing);
            const periodLabel = billing === 'yearly' ? '/ year' : billing === 'quarterly' ? '/ quarter' : '/ month';
            const monthlyEquivalentKes =
              billing === 'yearly' ? Math.round(totalKes / 12) : billing === 'quarterly' ? Math.round(totalKes / 3) : totalKes;
            const summary = formatPlanLimitSummary(plan.maxListings, plan.maxBuildings);
            const description = (plan.description || '').trim() || CLEAN_PLAN_AUDIENCE[plan.id] || '';
            const highlights =
              Array.isArray(plan.highlights) && plan.highlights.length > 0
                ? plan.highlights
                : (CLEAN_PLAN_HIGHLIGHTS[plan.id] ?? []);

            return (
              <Reveal
                key={plan.id}
                delay={index * 75}
                className={`flex min-w-0 flex-col justify-between rounded-2xl border p-5 transition duration-300 hover:-translate-y-0.5 sm:p-6 ${
                  isPopular
                    ? 'border-[#1E3A63] bg-gradient-to-br from-[#0B1A30] via-[#102646] to-[#173663] text-white shadow-lg shadow-[#0B1A30]/20'
                    : 'border-slate-200/90 bg-white text-slate-950 hover:border-[#173663]/40'
                }`}
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <h3 className="text-base font-bold">{plan.label}</h3>
                    {isPopular && (
                      <span className="rounded-full bg-amber-400/20 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-200">
                        {plan.badge || 'Most popular'}
                      </span>
                    )}
                    {isFree && !isPopular && (
                      <span className="rounded-full border border-[#173663]/15 bg-[#EDF3FC] px-2.5 py-0.5 text-[10px] font-semibold text-[#173663]">
                        Free tier
                      </span>
                    )}
                  </div>

                  {description && (
                    <p className={`mt-1.5 text-xs leading-5 ${isPopular ? 'text-slate-200/90' : 'text-slate-500'}`}>
                      {description}
                    </p>
                  )}

                  <div className="mt-4 flex flex-wrap items-baseline gap-x-1.5 sm:mt-5">
                    <span className="text-3xl font-extrabold tabular-nums tracking-tight">
                      {isFree ? 'KSh 0' : formatDisplayMoney(totalKes)}
                    </span>
                    {!isFree && (
                      <span className={`text-xs font-medium ${isPopular ? 'text-slate-200/80' : 'text-slate-500'}`}>
                        {periodLabel}
                      </span>
                    )}
                  </div>
                  <p className={`mt-1 text-[11px] leading-4 ${isPopular ? 'text-slate-200/80' : 'text-slate-500'}`}>
                    {isFree
                      ? 'No card required · Upgrade anytime'
                      : billing === 'monthly'
                        ? 'Prepaid monthly · No auto-renewal'
                        : `Approx. ${formatDisplayMoney(monthlyEquivalentKes)} / mo · Prepaid`}
                  </p>

                  <div
                    className={`mt-4 inline-flex items-start gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold leading-4 ${
                      isPopular
                        ? 'bg-white/12 text-blue-50'
                        : 'border border-[#173663]/15 bg-[#EDF3FC] text-[#173663]'
                    }`}
                  >
                    {plan.agencyAccess ? (
                      <Users className={`h-3.5 w-3.5 shrink-0 ${isPopular ? 'text-sky-300' : 'text-[#173663]'}`} />
                    ) : (
                      <Building2 className={`h-3.5 w-3.5 shrink-0 ${isPopular ? 'text-sky-300' : 'text-[#173663]'}`} />
                    )}
                    <span>
                      {summary}
                      {plan.extraUnitPriceKes && plan.extraUnitPriceKes > 0
                        ? ` (+${formatDisplayMoney(plan.extraUnitPriceKes)}/extra unit)`
                        : ''}
                    </span>
                  </div>

                  <p className={`mt-5 text-xs font-semibold ${isPopular ? 'text-white' : 'text-slate-950'}`}>
                    {previous ? `Everything in ${previous.label}, plus:` : 'Includes:'}
                  </p>
                  <ul className="mt-2.5 space-y-2">
                    {highlights.map((bullet) => (
                      <li key={bullet} className="flex items-start gap-2 text-xs leading-5">
                        <Check
                          className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                            isPopular ? 'text-sky-300' : 'text-[#173663]'
                          }`}
                        />
                        <span className={isPopular ? 'text-slate-200' : 'text-slate-600'}>{bullet}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <button
                  type="button"
                  onClick={onStartLandlord}
                  className={`mt-6 inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-sm font-semibold transition active:scale-[0.98] sm:text-xs ${
                    isPopular
                      ? 'bg-white text-[#102646] hover:bg-blue-50'
                      : 'bg-[#173663] text-white hover:bg-[#102646]'
                  }`}
                >
                  {isFree ? 'Start free' : `Choose ${plan.label}`}
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </Reveal>
            );
          })}
        </div>

        <Reveal delay={120}>
          <p className="mt-6 text-xs leading-5 text-slate-500">
            Paid plans are processed via Safaricom M-Pesa, Pesapal, or Paystack. If a prepaid period ends, your property records and receipts stay intact until you choose to renew.
          </p>
        </Reveal>
      </div>
    </section>
  );
}

/* 7. Straight-Talk FAQ Section --------------------------------------------- */

const HOME_FAQS = [
  {
    q: 'Does MY-BOMA CLOUD hold my rent money or take a commission?',
    a: 'No. Tenants pay rent directly to your own M-Pesa Paybill, Till, phone number, bank account, or in cash. MY-BOMA CLOUD charges 0% commission on rent and never holds landlord funds.',
  },
  {
    q: 'How do I know rental listings are genuine and not scams?',
    a: 'Every public listing must have at least two genuine photos and a reachable phone number for the landlord or manager, and is checked by our team before it appears publicly. Browsing and enquiring are always free. Never pay a viewing fee or deposit before inspecting a unit in person.',
  },
  {
    q: 'Can I use MY-BOMA CLOUD outside Kenya?',
    a: 'Yes. MY-BOMA CLOUD is built and operated from Nairobi, Kenya, and works for landlords, agencies, caretakers, and tenants anywhere in the world. You can record bank transfers, cash, or mobile money payments and issue digital receipts for every unit.',
  },
  {
    q: 'Do I need a Safaricom Daraja developer account to get started?',
    a: 'No. You can start immediately by entering the M-Pesa Paybill, Till, bank details, or cash instructions your tenants already use. Tenants submit their confirmation code after paying, and you confirm in one click or reconcile with CSV uploads.',
  },
  {
    q: 'How is landlord and tenant data protected?',
    a: 'All connections are encrypted in transit, passwords are stored as secure hashes, uploaded photos and documents are scanned for malware with ClamAV before storage, and database access is isolated per landlord account. Our Privacy Policy details your rights under Kenya Data Protection Act 2019.',
  },
] as const;

export function PublicFaqSection() {
  const [openIndex, setOpenIndex] = useState<number>(0);

  return (
    <section className="border-t border-slate-200/80 bg-white px-4 py-14 sm:px-6 sm:py-20">
      <div className="mx-auto grid max-w-7xl gap-8 lg:grid-cols-12 lg:gap-12">
        <Reveal variant="left" className="lg:col-span-4">
          <h2 className="text-2xl font-extrabold tracking-tight text-slate-950 sm:text-3xl">
            Straight answers before you sign up.
          </h2>
          <p className="mt-3 text-sm leading-6 text-slate-600">
            Have a specific question about your portfolio or a listing? Reach our Nairobi team Monday to Friday, 8:00 AM to 5:00 PM EAT at{' '}
            <a
              href={`mailto:${tenantConfig.supportEmail}`}
              className="font-semibold text-[#173663] underline decoration-[#173663]/35 underline-offset-4 hover:text-[#102646] hover:decoration-[#173663]"
            >
              {tenantConfig.supportEmail}
            </a>{' '}
            or use the{' '}
            <a
              href="/contact"
              className="font-semibold text-[#173663] underline decoration-[#173663]/35 underline-offset-4 hover:text-[#102646] hover:decoration-[#173663]"
            >
              contact page
            </a>
            .
          </p>
        </Reveal>

        <Reveal variant="right" delay={80} className="divide-y divide-slate-200 border-y border-slate-200 lg:col-span-8">
          {HOME_FAQS.map((item, idx) => {
            const open = openIndex === idx;
            return (
              <div key={item.q}>
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => setOpenIndex(open ? -1 : idx)}
                  className="flex w-full items-center justify-between gap-4 py-4 text-left sm:py-5"
                >
                  <span className={`text-sm font-bold sm:text-base ${open ? 'text-[#173663]' : 'text-slate-950'}`}>
                    {item.q}
                  </span>
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 transition-transform duration-200 ${
                      open ? 'rotate-180 text-[#173663]' : 'text-slate-400'
                    }`}
                    aria-hidden
                  />
                </button>
                {open && (
                  <p className="pb-5 pr-6 text-sm leading-6 text-slate-600">
                    {item.a}
                  </p>
                )}
              </div>
            );
          })}
        </Reveal>
      </div>
    </section>
  );
}

/* 8. Final Closing CTA Band ------------------------------------------------ */

export function GetStarted({ onStartLandlord, onSignIn }: { onStartLandlord: () => void; onSignIn: () => void }) {
  return (
    <section className="bg-white px-4 pb-16 pt-4 sm:px-6 sm:pb-24">
      <Reveal
        variant="scale"
        className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-6 rounded-2xl border border-[#1E3A63] bg-gradient-to-br from-[#0B1A30] via-[#102646] to-[#173663] px-6 py-9 text-white shadow-xl shadow-[#081324]/15 sm:flex-row sm:items-center sm:px-10 sm:py-12"
      >
        <div className="max-w-xl">
          <h2 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
            Add your first 2 units free and keep your properties, tenants, and receipts in one ledger.
          </h2>
        </div>
        <div className="flex w-full flex-col gap-2.5 sm:w-auto sm:flex-row sm:gap-3">
          <button
            type="button"
            onClick={onStartLandlord}
            className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-white px-6 text-sm font-semibold text-[#0B1A30] transition hover:bg-blue-50 active:scale-[0.98]"
          >
            Start free
            <ArrowRight className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onSignIn}
            className="inline-flex h-11 items-center justify-center rounded-xl border border-white/25 bg-white/10 px-6 text-sm font-semibold text-white transition hover:bg-white/15 active:scale-[0.98]"
          >
            Sign in
          </button>
        </div>
      </Reveal>
    </section>
  );
}
