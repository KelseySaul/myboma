import { navigate } from '../../lib/navigation';

/** Ask the homepage or /listings page to filter its listings (both listen for this event). */
export const SEARCH_EVENT = 'myboma:search';

export function showAllResults(query: string) {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  if (path === '/' || path === '/listings') {
    window.dispatchEvent(new CustomEvent(SEARCH_EVENT, { detail: query }));
  } else {
    navigate(`/listings?q=${encodeURIComponent(query)}`);
  }
}
