export type DisplayCurrency = 'KSh';

export const DISPLAY_CURRENCIES: readonly { code: DisplayCurrency; label: string; symbol: string }[] = [
  { code: 'KSh', label: 'KSh', symbol: 'KSh' },
] as const;

export function getDisplayCurrency(): DisplayCurrency {
  return 'KSh';
}

export function setDisplayCurrency(_next: DisplayCurrency) {
  // All displayed currency is standardized to KSh for now.
}

/** Reactive currency hook locked to Kenyan Shillings (KSh). */
export function useDisplayCurrency(): [DisplayCurrency, (next: DisplayCurrency) => void] {
  return ['KSh', setDisplayCurrency];
}

/** Converts a base KES/KSh amount into whole KSh. */
export function convertFromKes(amountKes: number, _currency: DisplayCurrency = 'KSh'): number {
  const safe = Number(amountKes);
  if (!Number.isFinite(safe) || safe <= 0) return 0;
  return Math.round(safe);
}

/** Identity conversion for KSh amounts. */
export function convertToKes(amountInDisplay: number, _currency: DisplayCurrency = 'KSh'): number {
  const safe = Number(amountInDisplay);
  if (!Number.isFinite(safe) || safe <= 0) return 0;
  return Math.round(safe);
}

/** Formats a base amount cleanly in KSh. */
export function formatDisplayMoney(
  amountKes: number,
  _currency: DisplayCurrency = 'KSh',
  options?: { zeroLabel?: string },
): string {
  const safe = Number(amountKes);
  if (!Number.isFinite(safe) || safe <= 0) {
    if (options?.zeroLabel) return options.zeroLabel;
    return 'KSh 0';
  }

  const value = Math.round(safe);
  return `KSh ${value.toLocaleString('en-KE')}`;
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
