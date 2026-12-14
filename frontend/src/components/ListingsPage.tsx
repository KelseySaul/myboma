import { useEffect, useState } from 'react';
import { BadgeCheck, ChevronDown, Flag, ShieldCheck } from 'lucide-react';
import HunterDashboard from './HunterDashboard';
import { SEARCH_EVENT } from './search/searchEvents';
import Reveal from './landing/Reveal';

/**
 * Public /listings page: every verified rental with search, filters, sorting, and transparent
 * verification rules so house hunters know how listings are checked before enquiring.
 */
export default function ListingsPage({ onLoginRequired }: { onLoginRequired: () => void }) {
  const [search, setSearch] = useState(() => new URLSearchParams(window.location.search).get('q') ?? '');
  const [filter, setFilter] = useState(() => (new URLSearchParams(window.location.search).get('saved') ? 'saved' : 'all'));

  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.has('q') || url.searchParams.has('saved')) {
      url.searchParams.delete('q');
      url.searchParams.delete('saved');
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    }
    const onSearch = (event: Event) => {
      setSearch(String((event as CustomEvent<string>).detail ?? ''));
      setFilter('all');
    };
    window.addEventListener(SEARCH_EVENT, onSearch);
    return () => {
      window.removeEventListener(SEARCH_EVENT, onSearch);
    };
  }, []);

  return (
    <div className="min-h-screen bg-white pb-20">
      {/* Cool Mist Editorial Header */}
      <div className="border-b border-slate-200/80 bg-[#F2F5FA] px-2 pb-6 pt-24 sm:px-6 sm:pb-8 sm:pt-28">
        <header className="mx-auto max-w-7xl px-2 sm:px-0">
          <Reveal className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div className="max-w-2xl">
              <h1 className="text-3xl font-extrabold tracking-tight text-slate-950 sm:text-5xl">
                Verified rentals
              </h1>
              <p className="mt-2.5 text-sm leading-6 text-slate-600 sm:text-base sm:leading-7">
                Houses, apartments, offices, and short stays published directly by landlords and property managers. Search by area, budget, or type and contact the landlord directly for free.
              </p>
            </div>

            <a
              href="/contact?topic=report"
              className="inline-flex h-10 w-fit shrink-0 items-center gap-1.5 rounded-xl border border-amber-300/80 bg-amber-50/80 px-3.5 text-xs font-semibold text-amber-950 transition hover:border-amber-400 hover:bg-amber-100/80"
            >
              <Flag className="h-3.5 w-3.5 text-amber-700" aria-hidden />
              Report a suspicious listing
            </a>
          </Reveal>

          {/* Transparent Verification & Anti-Scam Policy Strip (compact drawer on mobile, 3-col bar on desktop) */}
          <details className="group mt-5 overflow-hidden rounded-2xl border border-slate-200 bg-white sm:hidden">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-xs font-semibold text-[#173663]">
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5 text-[#173663]" aria-hidden />
                How we verify listings &amp; keep you safe
              </span>
              <ChevronDown className="h-4 w-4 text-[#173663] transition-transform group-open:rotate-180" aria-hidden />
            </summary>
            <dl className="divide-y divide-slate-200 border-t border-slate-200 bg-white">
              <div className="px-4 py-3">
                <dt className="text-xs font-bold text-slate-950">Phone &amp; photo checked</dt>
                <dd className="mt-0.5 text-xs leading-5 text-slate-600">
                  Listings need at least 2 genuine photos and a reachable phone number verified by our team before going live.
                </dd>
              </div>
              <div className="px-4 py-3">
                <dt className="text-xs font-bold text-slate-950">Zero viewing fees</dt>
                <dd className="mt-0.5 text-xs leading-5 text-slate-600">
                  Browsing and sending enquiries is free, with no account required. Walk away from anyone asking for upfront viewing money.
                </dd>
              </div>
              <div className="px-4 py-3">
                <dt className="text-xs font-bold text-slate-950">Inspect before paying</dt>
                <dd className="mt-0.5 text-xs leading-5 text-slate-600">
                  Visit the physical property, confirm the landlord or managing agent, and sign a written agreement before paying any deposit.
                </dd>
              </div>
            </dl>
          </details>

          <Reveal delay={70} className="mt-6 hidden overflow-hidden rounded-2xl border border-slate-200/90 bg-slate-200/90 sm:block">
            <dl className="grid gap-px sm:grid-cols-3">
              <div className="bg-white px-5 py-4">
                <dt className="flex items-center gap-1.5 text-xs font-bold text-slate-950">
                  <BadgeCheck className="h-3.5 w-3.5 shrink-0 text-[#173663]" aria-hidden />
                  Phone &amp; photo checked
                </dt>
                <dd className="mt-1 text-xs leading-5 text-slate-600">
                  Listings need at least 2 genuine photos and a reachable phone number verified by our team before going live.
                </dd>
              </div>
              <div className="bg-white px-5 py-4">
                <dt className="flex items-center gap-1.5 text-xs font-bold text-slate-950">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#173663]" aria-hidden />
                  Zero viewing fees
                </dt>
                <dd className="mt-1 text-xs leading-5 text-slate-600">
                  Browsing and sending enquiries is free, with no account required. Walk away from anyone asking for upfront viewing money.
                </dd>
              </div>
              <div className="bg-white px-5 py-4">
                <dt className="flex items-center gap-1.5 text-xs font-bold text-slate-950">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-amber-700" aria-hidden />
                  Inspect before paying
                </dt>
                <dd className="mt-1 text-xs leading-5 text-slate-600">
                  Visit the physical property, confirm the landlord or managing agent, and sign a written agreement before paying any deposit.
                </dd>
              </div>
            </dl>
          </Reveal>
        </header>
      </div>

      <div className="mx-auto max-w-7xl px-2 pt-6 sm:px-6 sm:pt-8">
        <Reveal delay={90}>
          <HunterDashboard
            profile={null}
            onLoginRequired={onLoginRequired}
            activeTab={filter}
            setActiveTab={setFilter}
            externalSearchTerm={search}
            onExternalSearchChange={setSearch}
            variant="embedded"
          />
        </Reveal>
      </div>
    </div>
  );
}
