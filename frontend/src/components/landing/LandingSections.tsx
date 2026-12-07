import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import {
  ArrowRight,
  Building2,
  Check,
  FileText,
  Receipt,
  Search,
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
import { formatDisplayMoney } from '../../lib/currency';
import { useSubscriptionPlans } from '../../lib/queries';
import Reveal from './Reveal';

/** Hero backgrounds, pre-blurred and compressed by scripts/build-hero-images.mjs. */
const HERO_IMAGES = ['/hero/hero-1.webp', '/hero/hero-2.webp', '/hero/hero-3.webp', '/hero/hero-4.webp', '/hero/hero-5.webp'];
/** Advances on its own every `delay` ms; skips ticks while the tab is hidden. No manual controls. */
function useSlideshow(length: number, delay: number) {
  const [index, setIndex] = useState(0);
  const [previous, setPrevious] = useState<number | null>(null);
  useEffect(() => {
    if (length < 2) return;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      setIndex(current => {
        setPrevious(current);
        return (current + 1) % length;
      });
    }, delay);
    return () => window.clearInterval(timer);
  }, [length, delay]);
  return { index, previous };
}

/**
 * Full-bleed photo backdrop: the incoming photo fades in over the outgoing one (so it never dips to
 * black) while each photo slowly zooms out. Only the current and next photos are mounted.
 */
export function HeroBackdrop({ images, delay = 7000 }: { images: readonly string[]; delay?: number }) {
  const { index, previous } = useSlideshow(images.length, delay);
  const [mounted, setMounted] = useState(1);
  useEffect(() => {
    const t = window.setTimeout(() => setMounted(n => Math.min(images.length, Math.max(n, index + 2))), 1500);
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
    <section className="relative isolate flex min-h-[100svh] flex-col overflow-hidden bg-zinc-950 pt-20 sm:min-h-[82svh] sm:pt-28">
      <HeroBackdrop images={HERO_IMAGES} />

      {/* Dark scrim: heavier at the bottom on phones, where the text sits */}
      <div
        aria-hidden
        className="absolute inset-0 -z-10 bg-gradient-to-b from-zinc-950/60 via-zinc-950/35 to-zinc-950/95 sm:from-zinc-950/82 sm:via-zinc-950/55 sm:to-zinc-950/90"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_center,transparent_25%,rgba(9,9,11,0.58)_100%)]"
      />

      {/* Focused Centered Hero Composition */}
      <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col items-start justify-end px-5 pb-10 pt-8 text-left sm:items-center sm:justify-center sm:px-8 sm:py-16 sm:text-center">
        {/* Interactive Audience Toggle Pill */}
        <div
          role="tablist"
          aria-label="Choose your MyBoma view"
          className="mb-6 inline-flex rounded-full border border-white/20 bg-black/45 p-1 backdrop-blur-xl"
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
          <div className="max-w-3xl animate-in fade-in duration-300 sm:mx-auto">
            <h1 className="text-[2.3rem] font-extrabold leading-[1.08] tracking-[-0.03em] text-white sm:text-6xl lg:text-[4.25rem]">
              Manage your rentals.
              <span className="mt-2.5 hidden font-semibold text-zinc-300 sm:block">
                Track every unit calmly.
              </span>
            </h1>
            <p className="mt-4 max-w-xl text-sm leading-6 text-zinc-300 sm:mx-auto sm:mt-5 sm:text-base sm:leading-7">
              Invoice tenants, track repairs, and receive rent directly by M-Pesa or bank transfer.
            </p>

            <div className="mt-7 flex flex-col gap-3 sm:mt-10 sm:flex-row sm:justify-center sm:gap-4">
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
                View workspace preview
              </button>
            </div>
          </div>
        ) : (
          <div className="w-full max-w-3xl animate-in fade-in duration-300 sm:mx-auto">
            <h1 className="text-[2.3rem] font-extrabold leading-[1.08] tracking-[-0.03em] text-white sm:text-6xl lg:text-[4.25rem]">
              Find verified rentals.
              <span className="mt-2.5 hidden font-semibold text-zinc-300 sm:block">
                Direct from owners &amp; managers.
              </span>
            </h1>

            <form
              onSubmit={handleHeroSearchSubmit}
              className="mt-6 flex w-full max-w-2xl gap-2 sm:mx-auto rounded-2xl border border-white/20 bg-white/10 p-2 backdrop-blur-xl sm:flex-row"
            >
              <div className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl bg-white px-3.5 py-2.5 text-zinc-950">
                <Search className="h-4 w-4 shrink-0 text-zinc-400" aria-hidden />
                <input
                  type="search"
                  value={heroQuery}
                  onChange={(event) => setHeroQuery(event.target.value)}
                  placeholder="Area, bedrooms, or building"
                  aria-label="Search rental listings"
                  className="min-w-0 w-full bg-transparent text-base font-medium text-zinc-950 placeholder:text-zinc-400 focus:outline-none"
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

            <div className="mt-5 hidden flex-wrap items-center justify-center gap-2 sm:flex">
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
          <h2 className="mt-2 text-2xl font-extrabold tracking-tight text-zinc-950 sm:text-4xl">
            Find a rental
          </h2>
          <p className="mt-2.5 text-sm leading-6 text-zinc-600 sm:text-base sm:leading-7">
            Homes, offices, and short stays listed directly by landlords and managers.
          </p>
        </Reveal>
        <Reveal delay={60} className="mt-6 sm:mt-8">
          {children}
        </Reveal>
      </div>
    </section>
  );
}

const PREVIEW_SLIDES = [
  { phone: 6, desktop: 2, label: 'Portfolio overview' },
  { phone: 1, desktop: 3, label: 'Rent and payments' },
  { phone: 7, desktop: 5, label: 'Property workspace' },
] as const;

export function LandlordFeatures(_props?: { onStartLandlord?: () => void }) {
  const show = useSlideshow(PREVIEW_SLIDES.length, 4500);
  const [device, setDevice] = useState<'phone' | 'desktop'>(() =>
    window.matchMedia('(max-width: 639px)').matches ? 'phone' : 'desktop'
  );
  useEffect(() => {
    const size = window.matchMedia('(max-width: 639px)');
    const update = () => setDevice(size.matches ? 'phone' : 'desktop');
    size.addEventListener('change', update);
    return () => size.removeEventListener('change', update);
  }, []);

  return (
    <section id="workspace-demo" aria-label="Workspace preview" className="scroll-mt-20 bg-zinc-50 px-4 py-9 sm:px-6 sm:py-16">
      <span id="landlords" className="sr-only scroll-mt-20" aria-hidden />
      <div className="mx-auto max-w-4xl">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xl font-bold tracking-tight text-zinc-950 sm:text-3xl">Workspace preview</h2>
          <select aria-label="Preview device" value={device} onChange={event => setDevice(event.target.value as typeof device)}
            className="h-11 rounded-xl border border-zinc-200 bg-white px-3 text-sm text-zinc-800">
            <option value="phone">Phone</option>
            <option value="desktop">Desktop</option>
          </select>
        </div>
        <div className={`mx-auto overflow-hidden border-[5px] border-zinc-800 bg-white shadow-lg ${device === 'phone'
          ? 'w-[min(66vw,25svh,252px)] rounded-[1.5rem]' : 'w-full rounded-xl'}`}>
          <div className="flex transition-transform duration-700 ease-[cubic-bezier(0.45,0,0.2,1)]"
            style={{ transform: `translateX(-${show.index * 100}%)` }}>
            {PREVIEW_SLIDES.map((item, i) => (
              <img key={item.label} src={`/screenshots/myboma%20(${item[device]}).png`}
                alt={item.label} aria-hidden={i !== show.index} loading="lazy"
                className={`block w-full min-w-0 shrink-0 object-contain ${device === 'phone' ? 'aspect-[375/823]' : 'aspect-[1919/908]'}`} />
            ))}
          </div>
        </div>
        <div className="mx-auto mt-4 flex max-w-md items-center justify-between gap-3 text-zinc-800">
          <p className="text-sm font-medium">{PREVIEW_SLIDES[show.index].label}</p>
          <div aria-hidden className="flex gap-1.5">
            {PREVIEW_SLIDES.map((item, i) => (
              <span key={item.label} className={`h-1.5 rounded-full transition-all duration-500 ${i === show.index ? 'w-6 bg-zinc-900' : 'w-1.5 bg-zinc-300'}`} />
            ))}
          </div>
        </div>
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

          {/* Billing Period Controls */}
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
          </div>
        </Reveal>

        {/* 4 Clean Black-and-White Plan Cards */}
        <Reveal delay={70} className="mt-8 grid grid-cols-2 gap-2.5 sm:mt-9 sm:gap-4 lg:grid-cols-4">
          {plans.map((plan, index) => {
            const previous = index > 0 ? plans[index - 1] : null;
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
                className={`flex min-w-0 flex-col justify-between rounded-2xl border p-3.5 transition sm:p-6 ${
                  isPopular
                    ? 'border-zinc-950 bg-zinc-950 text-white shadow-xl shadow-zinc-950/15'
                    : 'border-zinc-200 bg-white text-zinc-950 hover:border-zinc-300'
                }`}
              >
                <div>
                  {/* Tier meter: each plan fills one more step than the last */}
                  <div aria-label={`Tier ${index + 1} of ${plans.length}`} role="img" className="mb-3 flex gap-1">
                    {plans.map((p, step) => (
                      <span
                        key={p.id}
                        className={`h-1 flex-1 rounded-full ${
                          step <= index
                            ? isPopular ? 'bg-emerald-400' : 'bg-zinc-950'
                            : isPopular ? 'bg-white/15' : 'bg-zinc-200'
                        }`}
                      />
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <h3 className="text-sm font-bold sm:text-base">{plan.label}</h3>
                    {isPopular && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-semibold text-white sm:px-2.5">
                        <Sparkles className="h-3 w-3" />
                        Popular
                      </span>
                    )}
                    {isFree && !isPopular && (
                      <span className="hidden rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-0.5 text-[10px] font-semibold text-zinc-700 sm:inline">
                        Forever free
                      </span>
                    )}
                  </div>

                  <p className={`mt-1.5 hidden text-xs leading-5 sm:block ${isPopular ? 'text-zinc-300' : 'text-zinc-500'}`}>
                    {description}
                  </p>

                  <div className="mt-3 flex flex-wrap items-baseline gap-x-1.5 sm:mt-5">
                    <span className="text-xl font-extrabold sm:text-3xl tabular-nums tracking-tight">
                      {isFree ? 'Free' : formatDisplayMoney(monthlyEquivalentKes)}
                    </span>
                    {!isFree && (
                      <span className={`text-[11px] font-medium sm:text-xs ${isPopular ? 'text-zinc-400' : 'text-zinc-500'}`}>
                        / month
                      </span>
                    )}
                  </div>
                  <p className={`mt-1 text-[10px] leading-4 sm:text-[11px] ${isPopular ? 'text-zinc-400' : 'text-zinc-500'}`}>
                    {isFree
                      ? 'No card required · Upgrade anytime'
                      : billing === 'yearly'
                        ? `Billed ${formatDisplayMoney(totalKes)} yearly`
                        : 'Prepaid monthly · Cancel anytime'}
                  </p>

                  <div
                    className={`mt-3 inline-flex items-start gap-1.5 rounded-lg px-2 py-1.5 text-[11px] font-semibold leading-4 sm:mt-4 sm:px-2.5 sm:text-xs ${
                      isPopular ? 'bg-white/10 text-zinc-100' : 'bg-zinc-100 text-zinc-800'
                    }`}
                  >
                    {plan.agencyAccess ? <Users className="h-3.5 w-3.5 shrink-0" /> : <Building2 className="h-3.5 w-3.5 shrink-0" />}
                    {summary}
                  </div>

                  <p className={`mt-4 text-[11px] font-semibold sm:mt-5 sm:text-xs ${isPopular ? 'text-white' : 'text-zinc-950'}`}>
                    {previous ? `Everything in ${previous.label}, plus:` : 'Includes:'}
                  </p>
                  <ul className="mt-2 space-y-2 sm:space-y-2.5">
                    {highlights.map((bullet) => (
                      <li key={bullet} className="flex items-start gap-1.5 text-[11px] leading-4 sm:gap-2 sm:text-xs sm:leading-5">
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
                  className={`mt-5 inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-[11px] font-semibold transition sm:mt-6 sm:text-xs active:scale-[0.98] ${
                    isPopular
                      ? 'bg-white text-zinc-950 hover:bg-zinc-100'
                      : 'bg-zinc-950 text-white hover:bg-zinc-800'
                  }`}
                >
                  {isFree ? 'Start free' : `Choose ${plan.label}`}
                  <ArrowRight className="hidden h-3.5 w-3.5 sm:block" />
                </button>
              </div>
            );
          })}
        </Reveal>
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
