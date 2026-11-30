import { getBrandFontOption, HEX_COLOR_RE, type PlatformBranding } from '../../../shared/whitelabel';

const LINK_ID = 'myboma-whitelabel-font';

const BRAND_CSS_VARS = [
  '--brand-primary',
  '--brand-secondary',
  '--font-sans',
  '--font-heading',
  '--color-violet-600',
  '--color-violet-700',
  '--color-violet-800',
  '--color-violet-500',
  '--color-violet-50',
  '--color-violet-100',
  '--color-violet-200',
] as const;

/** Resets document styling back to default MyBoma theme (called on sign-out or non-whitelabeled account). */
export function resetWhitelabelTheme() {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  for (const key of BRAND_CSS_VARS) {
    root.style.removeProperty(key);
  }
  root.removeAttribute('data-whitelabel');
  const existing = document.getElementById(LINK_ID);
  if (existing) existing.remove();
}

/**
 * Applies a client's Super-Admin-configured whitelabel branding (primary/secondary colors
 * and custom font) live across their workspace.
 */
export function applyWhitelabelTheme(branding: PlatformBranding | null | undefined) {
  if (typeof document === 'undefined') return;
  if (!branding) {
    resetWhitelabelTheme();
    return;
  }

  const root = document.documentElement;
  const primary = branding.brandPrimaryColor?.trim() || '';
  const secondary = branding.brandSecondaryColor?.trim() || '';
  const font = getBrandFontOption(branding.brandFont);

  let hasCustomTheme = false;

  if (HEX_COLOR_RE.test(primary)) {
    hasCustomTheme = true;
    root.style.setProperty('--brand-primary', primary);
    root.style.setProperty('--color-violet-700', primary);
    root.style.setProperty('--color-violet-600', primary);
    root.style.setProperty('--color-violet-800', `color-mix(in srgb, ${primary} 82%, black)`);
    root.style.setProperty('--color-violet-500', `color-mix(in srgb, ${primary} 85%, white)`);
    root.style.setProperty('--color-violet-50', `color-mix(in srgb, ${primary} 9%, white)`);
    root.style.setProperty('--color-violet-100', `color-mix(in srgb, ${primary} 17%, white)`);
    root.style.setProperty('--color-violet-200', `color-mix(in srgb, ${primary} 30%, white)`);
  } else {
    root.style.removeProperty('--brand-primary');
    root.style.removeProperty('--color-violet-700');
    root.style.removeProperty('--color-violet-600');
    root.style.removeProperty('--color-violet-800');
    root.style.removeProperty('--color-violet-500');
    root.style.removeProperty('--color-violet-50');
    root.style.removeProperty('--color-violet-100');
    root.style.removeProperty('--color-violet-200');
  }

  if (HEX_COLOR_RE.test(secondary)) {
    hasCustomTheme = true;
    root.style.setProperty('--brand-secondary', secondary);
  } else {
    root.style.removeProperty('--brand-secondary');
  }

  if (font.id !== 'geist') {
    hasCustomTheme = true;
    root.style.setProperty('--font-sans', font.bodyFamily);
    root.style.setProperty('--font-heading', font.headingFamily);
    if (font.googleFontsUrl) {
      let link = document.getElementById(LINK_ID) as HTMLLinkElement | null;
      if (!link) {
        link = document.createElement('link');
        link.id = LINK_ID;
        link.rel = 'stylesheet';
        document.head.appendChild(link);
      }
      if (link.href !== font.googleFontsUrl) {
        link.href = font.googleFontsUrl;
      }
    }
  } else {
    root.style.removeProperty('--font-sans');
    root.style.removeProperty('--font-heading');
    document.getElementById(LINK_ID)?.remove();
  }

  if (hasCustomTheme || branding.brandLogoUrl || branding.name) {
    root.setAttribute('data-whitelabel', 'true');
  } else {
    root.removeAttribute('data-whitelabel');
  }
}
