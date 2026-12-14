import { startTransition, useEffect, useState } from 'react';
import { PUBLIC_PAGES } from '../../../shared/seoPages';

/**
 * In-app navigation between the public pages. A plain link reload throws the page away and
 * paints a blank document until the app boots again (the white flash between pages); here the
 * current page stays on screen until the next one has rendered.
 */
const SPA_PATHS = new Set(['/', '/listings', '/about', '/contact', '/terms', '/privacy']);
const URL_CHANGE_EVENT = 'urlchange';

const normalize = (path: string) => (path.length > 1 ? path.replace(/\/+$/, '') : path) || '/';

const applyPageMeta = (path: string) => {
  const page = PUBLIC_PAGES[path];
  if (!page) return;
  document.title = page.title;
  document.querySelector('meta[name="description"]')?.setAttribute('content', page.description);
};

const scrollAfterNavigation = (hash: string) => {
  requestAnimationFrame(() => {
    const target = hash ? document.getElementById(decodeURIComponent(hash.slice(1))) : null;
    if (target) target.scrollIntoView({ behavior: 'smooth' });
    else window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  });
};

export const isSpaPath = (path: string) => SPA_PATHS.has(normalize(path));

/** Navigates to a public page without reloading. Falls back to a normal load for anything else. */
export function navigate(to: string) {
  const url = new URL(to, window.location.href);
  if (url.origin !== window.location.origin || !isSpaPath(url.pathname)) {
    window.location.assign(url.href);
    return;
  }
  const samePage = normalize(url.pathname) === normalize(window.location.pathname) && url.search === window.location.search;
  if (!samePage) window.history.pushState({}, '', `${url.pathname}${url.search}${url.hash}`);
  else if (url.hash) window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
  applyPageMeta(normalize(url.pathname));
  window.dispatchEvent(new Event(URL_CHANGE_EVENT));
  // The next page renders inside a transition, so wait a frame or two before scrolling.
  setTimeout(() => scrollAfterNavigation(url.hash), samePage ? 0 : 50);
}

/** The current path, kept in sync with in-app navigation and the browser's back/forward buttons. */
export function usePathname() {
  const [pathname, setPathname] = useState(() => window.location.pathname);
  useEffect(() => {
    const sync = () => {
      applyPageMeta(normalize(window.location.pathname));
      // A transition keeps the current page painted until the next one (and any lazy chunk) is ready.
      startTransition(() => setPathname(window.location.pathname));
    };
    window.addEventListener('popstate', sync);
    window.addEventListener(URL_CHANGE_EVENT, sync);
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener(URL_CHANGE_EVENT, sync);
    };
  }, []);
  return pathname;
}

/** Routes ordinary clicks on same-site links to public pages through navigate(). */
export function useInAppLinks(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as Element | null)?.closest?.('a');
      if (!anchor || !anchor.href || anchor.target === '_blank' || anchor.hasAttribute('download')) return;
      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin || !isSpaPath(url.pathname)) return;
      // A hash link on the same page is left to the browser.
      if (url.hash && normalize(url.pathname) === normalize(window.location.pathname) && url.search === window.location.search) return;
      event.preventDefault();
      navigate(url.href);
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, [enabled]);
}
