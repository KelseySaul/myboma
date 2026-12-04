import { useSyncExternalStore } from 'react';

export type DisplayCurrency = 'KES' | 'USD' | 'GBP';

export const DISPLAY_CURRENCIES: readonly { code: DisplayCurrency; label: string; symbol: string }[] = [
  { code: 'KES', label: 'KES', symbol: 'KES' },
  { code: 'USD', label: 'USD', symbol: '$' },
  { code: 'GBP', label: 'GBP', symbol: '£' },
] as const;

const STORAGE_KEY = 'myboma_display_currency';

/** Indicative FX rates from base KES for public catalog & plan previews. */
const KES_PER_UNIT: Record<DisplayCurrency, number> = {
  KES: 1,
  USD: 129,
  GBP: 163,
};

let currentCurrency: DisplayCurrency = readInitialCurrency();
const listeners = new Set<() => void>();

function readInitialCurrency(): DisplayCurrency {
  if (typeof window === 'undefined') return 'KES';
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'KES' || saved === 'USD' || saved === 'GBP') return saved;
  } catch {
    // storage unavailable
  }
  return 'KES';
}

function emit() {
  for (const listener of listeners) listener();
}

export function getDisplayCurrency(): DisplayCurrency {
  return currentCurrency;
}

export function setDisplayCurrency(next: DisplayCurrency) {
  if (next === currentCurrency) return;
  currentCurrency = next;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // storage unavailable
    }
  }
  emit();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (typeof window === 'undefined') return () => { listeners.delete(listener); };
  const onStorage = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY) return;
    const val = event.newValue;
    if ((val === 'KES' || val === 'USD' || val === 'GBP') && val !== currentCurrency) {
      currentCurrency = val;
      emit();
    }
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

/** Reactive currency hook shared across Navbar, Hero, Listings, and Pricing. */
export function useDisplayCurrency(): [DisplayCurrency, (next: DisplayCurrency) => void] {
  const currency = useSyncExternalStore<DisplayCurrency>(subscribe, getDisplayCurrency, () => 'KES');
  return [currency, setDisplayCurrency];
}

/** Converts a base KES amount into the selected display currency. */
export function convertFromKes(amountKes: number, currency: DisplayCurrency): number {
  const safe = Number(amountKes);
  if (!Number.isFinite(safe) || safe <= 0) return 0;
  if (currency === 'KES') return Math.round(safe);
  const converted = safe / KES_PER_UNIT[currency];
  return converted < 10 ? Math.max(1, Math.round(converted)) : Math.round(converted);
}

/** Converts a user-entered budget in the active display currency back to KES. */
export function convertToKes(amountInDisplay: number, currency: DisplayCurrency): number {
  const safe = Number(amountInDisplay);
  if (!Number.isFinite(safe) || safe <= 0) return 0;
  return Math.round(safe * KES_PER_UNIT[currency]);
}

/** Formats a base KES amount cleanly in KES, USD, or GBP. */
export function formatDisplayMoney(
  amountKes: number,
  currency: DisplayCurrency,
  options?: { zeroLabel?: string },
): string {
  const safe = Number(amountKes);
  if (!Number.isFinite(safe) || safe <= 0) {
    if (options?.zeroLabel) return options.zeroLabel;
    if (currency === 'USD') return '$0';
    if (currency === 'GBP') return '£0';
    return 'KES 0';
  }

  const value = convertFromKes(safe, currency);
  if (currency === 'USD') return `$${value.toLocaleString('en-US')}`;
  if (currency === 'GBP') return `£${value.toLocaleString('en-GB')}`;
  return `KES ${value.toLocaleString('en-KE')}`;
}

/** Minimum threshold to exclude invalid/test listing prices (e.g. KES 0, KES 1, KES 10). */
export const MIN_PUBLIC_LISTING_PRICE_KES = 11;

export function isValidPublicListingPrice(price: unknown): boolean {
  const num = Number(price);
  return Number.isFinite(num) && num >= MIN_PUBLIC_LISTING_PRICE_KES;
}

const UPPERCASE_TOKENS = new Set([
  'CBD',
  'JKIA',
  'VIP',
  'AC',
  'SQ',
  'DSQ',
  'KES',
  'USD',
  'GBP',
  'UK',
  'US',
  'NYC',
  'WIFI',
  'BNB',
  'TV',
  'CCTV',
]);

const LOWERCASE_WORDS = new Set(['of', 'in', 'at', 'on', 'by', 'for', 'to', 'and', 'the', 'near', 'off']);

/**
 * Normalizes messy user-entered titles & locations (e.g. "parklands" -> "Parklands",
 * "sunrise apartments a5" -> "Sunrise Apartments A5", "2br apartment in kilimani" -> "2BR Apartment in Kilimani").
 */
export function normalizeDisplayText(raw: string | null | undefined): string {
  if (!raw) return '';
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  if (!cleaned) return '';

  return cleaned
    .split(' ')
    .map((word, index) => {
      const bare = word.replace(/^[^a-zA-Z0-9]+|[^a-zA-Z0-9]+$/g, '');
      const upper = bare.toUpperCase();
      // Preserve bedroom/unit tokens like 1BR, 2BR, A5, B12, or known acronyms
      if (UPPERCASE_TOKENS.has(upper) || /^\d+BR$/i.test(bare) || /^[A-Z]\d+[A-Z]?$/i.test(bare)) {
        return word.replace(bare, upper);
      }
      const lower = word.toLowerCase();
      if (index > 0 && LOWERCASE_WORDS.has(lower)) {
        return lower;
      }
      // Handle hyphenated words like "self-contained"
      return word
        .split('-')
        .map((part) => (part ? part.charAt(0).toUpperCase() + part.slice(1).toLowerCase() : part))
        .join('-');
    })
    .join(' ');
}
