// Small, always-loaded half of the onboarding tour: the version check App.tsx runs on login.
// The tour UI itself (OnboardingTour.tsx) stays in its own lazy chunk.
import type { UserRole } from '../App';

export type TourPersona = 'superadmin' | 'agency' | 'landlord' | 'caretaker' | 'tenant' | 'hunter';

/**
 * Bump this version string ONLY when shipping major feature updates so existing users
 * see the walkthrough once for the new release and never again on routine logins.
 */
export const CURRENT_TOUR_VERSION = '2026-11-30';

export const USER_TOUR_STORAGE_KEY = (uid: string) => `myboma_onboarding_version_${uid}`;
export const LEGACY_PERSONA_STORAGE_KEY = (persona: TourPersona) => `myboma_onboarding_done_v3_${persona}`;

export function resolveTourPersona(role: UserRole, opts?: { isSuperAdmin?: boolean; isAdmin?: boolean }): TourPersona {
  if (opts?.isSuperAdmin) return 'superadmin';
  if (role === 'admin' || opts?.isAdmin) return 'agency';
  if (role === 'landlord') return 'landlord';
  if (role === 'caretaker') return 'caretaker';
  if (role === 'tenant') return 'tenant';
  return 'hunter';
}

/**
 * Determines whether the onboarding walkthrough should auto-open on login:
 * - Shows ONCE for brand-new accounts (never completed the current tour release).
 * - Shows ONCE again only when `CURRENT_TOUR_VERSION` is bumped for a major update.
 * - Never re-appears on subsequent logins once dismissed or completed (checked both in
 *   Postgres `profile.onboardingTourVersion` and per-user `localStorage`).
 */
export function shouldShowOnboarding(
  role: UserRole,
  opts?: {
    uid?: string;
    isSuperAdmin?: boolean;
    isAdmin?: boolean;
    onboardingTourVersion?: string | null;
  },
): boolean {
  if (opts?.onboardingTourVersion === CURRENT_TOUR_VERSION) return false;
  try {
    if (opts?.uid && localStorage.getItem(USER_TOUR_STORAGE_KEY(opts.uid)) === CURRENT_TOUR_VERSION) {
      return false;
    }
    const persona = resolveTourPersona(role, opts);
    // Respect earlier completion on this browser if the user already dismissed v3 and we
    // haven't pushed a newer tour version after their dismissal.
    if (!opts?.uid && localStorage.getItem(LEGACY_PERSONA_STORAGE_KEY(persona)) === 'true') {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}
