/**
 * Shared whitelabeling catalog & validation rules (Super Admin only).
 * Supports custom client brand name, logo, primary/secondary colors, and curated custom fonts.
 */

export type BrandFontId =
  | 'geist'
  | 'inter'
  | 'plus-jakarta'
  | 'dm-sans'
  | 'outfit'
  | 'poppins'
  | 'montserrat'
  | 'space-grotesk'
  | 'playfair'
  | 'lora';

export interface BrandFontOption {
  id: BrandFontId;
  label: string;
  category: 'Sans-serif' | 'Geometric' | 'Editorial serif';
  sampleText: string;
  bodyFamily: string;
  headingFamily: string;
  googleFontsUrl: string | null;
}

const FALLBACK_SANS = "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";

export const BRAND_FONTS: readonly BrandFontOption[] = [
  {
    id: 'geist',
    label: 'Geist (MyBoma Default)',
    category: 'Sans-serif',
    sampleText: 'Clean architectural precision for modern rentals',
    bodyFamily: `'Geist Variable', 'Inter', ${FALLBACK_SANS}`,
    headingFamily: `'Geist Variable', 'Inter', ${FALLBACK_SANS}`,
    googleFontsUrl: null,
  },
  {
    id: 'inter',
    label: 'Inter',
    category: 'Sans-serif',
    sampleText: 'Crisp, neutral legibility for dense financial tables',
    bodyFamily: `'Inter', ${FALLBACK_SANS}`,
    headingFamily: `'Inter', ${FALLBACK_SANS}`,
    googleFontsUrl: 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap',
  },
  {
    id: 'plus-jakarta',
    label: 'Plus Jakarta Sans',
    category: 'Geometric',
    sampleText: 'Warm, contemporary estate & hospitality presence',
    bodyFamily: `'Plus Jakarta Sans', ${FALLBACK_SANS}`,
    headingFamily: `'Plus Jakarta Sans', ${FALLBACK_SANS}`,
    googleFontsUrl: 'https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap',
  },
  {
    id: 'dm-sans',
    label: 'DM Sans',
    category: 'Geometric',
    sampleText: 'Balanced, approachable agency workspace aesthetic',
    bodyFamily: `'DM Sans', ${FALLBACK_SANS}`,
    headingFamily: `'DM Sans', ${FALLBACK_SANS}`,
    googleFontsUrl: 'https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&display=swap',
  },
  {
    id: 'outfit',
    label: 'Outfit',
    category: 'Geometric',
    sampleText: 'Confident modern branding for growing portfolios',
    bodyFamily: `'Outfit', ${FALLBACK_SANS}`,
    headingFamily: `'Outfit', ${FALLBACK_SANS}`,
    googleFontsUrl: 'https://fonts.googleapis.com/css2?family=Outfit:wght@400;500;600;700;800&display=swap',
  },
  {
    id: 'poppins',
    label: 'Poppins',
    category: 'Geometric',
    sampleText: 'Friendly, bold identity for residential agencies',
    bodyFamily: `'Poppins', ${FALLBACK_SANS}`,
    headingFamily: `'Poppins', ${FALLBACK_SANS}`,
    googleFontsUrl: 'https://fonts.googleapis.com/css2?family=Poppins:wght@400;500;600;700&display=swap',
  },
  {
    id: 'montserrat',
    label: 'Montserrat',
    category: 'Geometric',
    sampleText: 'Strong architectural headlines & executive dashboards',
    bodyFamily: `'Montserrat', ${FALLBACK_SANS}`,
    headingFamily: `'Montserrat', ${FALLBACK_SANS}`,
    googleFontsUrl: 'https://fonts.googleapis.com/css2?family=Montserrat:wght@400;500;600;700;800&display=swap',
  },
  {
    id: 'space-grotesk',
    label: 'Space Grotesk',
    category: 'Geometric',
    sampleText: 'Sharp technical character for modern commercial spaces',
    bodyFamily: `'Space Grotesk', ${FALLBACK_SANS}`,
    headingFamily: `'Space Grotesk', ${FALLBACK_SANS}`,
    googleFontsUrl: 'https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;600;700&display=swap',
  },
  {
    id: 'playfair',
    label: 'Playfair Display + Inter',
    category: 'Editorial serif',
    sampleText: 'Luxury residential & boutique property hospitality',
    bodyFamily: `'Inter', ${FALLBACK_SANS}`,
    headingFamily: `'Playfair Display', Georgia, serif`,
    googleFontsUrl:
      'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Playfair+Display:wght@600;700;800&display=swap',
  },
  {
    id: 'lora',
    label: 'Lora + DM Sans',
    category: 'Editorial serif',
    sampleText: 'Refined editorial elegance for premium estates',
    bodyFamily: `'DM Sans', ${FALLBACK_SANS}`,
    headingFamily: `'Lora', Georgia, serif`,
    googleFontsUrl:
      'https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=Lora:wght@600;700&display=swap',
  },
] as const;

export const BRAND_FONT_IDS = BRAND_FONTS.map((f) => f.id) as [BrandFontId, ...BrandFontId[]];

export const HEX_COLOR_RE = /^#([A-Fa-f0-9]{6}|[A-Fa-f0-9]{3})$/;

export function getBrandFontOption(fontId?: string | null): BrandFontOption {
  const normalized = (fontId || '').trim().toLowerCase();
  return BRAND_FONTS.find((f) => f.id === normalized) ?? BRAND_FONTS[0];
}

export function isValidBrandFont(fontId?: string | null): fontId is BrandFontId {
  if (!fontId) return false;
  return BRAND_FONTS.some((f) => f.id === fontId.trim().toLowerCase());
}

export interface PlatformBranding {
  id?: string;
  name?: string | null;
  brandLogoUrl?: string | null;
  brandPrimaryColor?: string | null;
  brandSecondaryColor?: string | null;
  brandFont?: string | null;
}
