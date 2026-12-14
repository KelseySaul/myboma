/** Ask the /listings page to show the full filtered list (it listens for this event). */
export const SEARCH_EVENT = 'myboma:search';

export function showAllResults(query: string) {
  if (window.location.pathname.replace(/\/+$/, '') === '/listings') {
    window.dispatchEvent(new CustomEvent(SEARCH_EVENT, { detail: query }));
  } else {
    window.location.href = `/listings?q=${encodeURIComponent(query)}`;
  }
}
