import { useEffect, useState } from 'react';
import { BadgeCheck } from 'lucide-react';
import HunterDashboard from './HunterDashboard';
import { SEARCH_EVENT } from './search/searchEvents';

/**
 * The public /listings page: every verified rental with search and filters. The homepage
 * only shows a featured selection that links here.
 */
export default function ListingsPage({ onLoginRequired }: { onLoginRequired: () => void }) {
  const [search, setSearch] = useState(() => new URLSearchParams(window.location.search).get('q') ?? '');
  const [filter, setFilter] = useState(() => (new URLSearchParams(window.location.search).get('saved') ? 'saved' : 'all'));

  useEffect(() => {
    // ?q= and ?saved= are one-shot hand-offs from other pages; keep the address clean.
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
    <div className="min-h-screen bg-white px-2 pb-16 pt-24 sm:px-6 sm:pt-28">
      <div className="mx-auto max-w-7xl">
        <header className="max-w-3xl px-2 sm:px-0">
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
            <BadgeCheck className="h-3.5 w-3.5" /> Every listing is verified by the MyBoma team
          </p>
          <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-zinc-950 sm:text-5xl">Listings</h1>
          <p className="mt-2.5 text-sm leading-6 text-zinc-600 sm:text-base sm:leading-7">
            All verified houses, apartments, offices and short stays in Kenya, listed directly by landlords and property
            managers. Search by area, budget or type and contact the landlord directly.
          </p>
        </header>
        <div className="mt-6 sm:mt-8">
          <HunterDashboard
            profile={null}
            onLoginRequired={onLoginRequired}
            activeTab={filter}
            setActiveTab={setFilter}
            externalSearchTerm={search}
            onExternalSearchChange={setSearch}
            variant="embedded"
          />
        </div>
      </div>
    </div>
  );
}
