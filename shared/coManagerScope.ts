/**
 * Pure co-manager invitation and default-workspace rules shared between backend and frontend.
 */

export type CoManagedAccountSummary = {
  ownerId: string;
  displayName: string | null;
  email: string;
  role: string;
  access?: 'full' | 'staff';
};

/**
 * Decides whether a pending co-manager invite can be auto-activated without the secret email
 * token. Safe in two cases:
 * 1. The user's mailbox is verified (Google sign-in or email verification link).
 * 2. The user's account already existed BEFORE the landlord invited that email (zero squatting
 *    risk, since the landlord explicitly invited an existing account).
 */
export function shouldAutoActivateCoManagerInvite(input: {
  emailVerified: boolean;
  userCreatedAt?: Date | string | null;
  inviteCreatedAt?: Date | string | null;
}): boolean {
  if (input.emailVerified) return true;
  if (!input.userCreatedAt || !input.inviteCreatedAt) return false;
  const userMs = new Date(input.userCreatedAt).getTime();
  const inviteMs = new Date(input.inviteCreatedAt).getTime();
  if (!Number.isFinite(userMs) || !Number.isFinite(inviteMs)) return false;
  return userMs <= inviteMs;
}

/**
 * Picks the main landlord's account a co-manager should land in automatically on sign-in so
 * they immediately see the main landlord's properties instead of an empty dashboard, hunter
 * screen, or plan paywall.
 *
 * Returns null if:
 * - already acting as an owner, impersonating, or no active co-managed accounts exist;
 * - the user explicitly clicked "Back to my account" during this tab session; or
 * - the user already owns properties/buildings of their own (and is not blocked by paywall).
 */
export function resolveDefaultCoManagerOwnerId(input: {
  role?: string | null;
  isPaywallPending: boolean;
  hasOwnPortfolio: boolean;
  actingAs?: string | null;
  stayedInOwnAccount: boolean;
  impersonating: boolean;
  coManagedAccounts: CoManagedAccountSummary[];
}): string | null {
  if (input.impersonating || input.actingAs || input.stayedInOwnAccount) return null;
  if (!input.coManagedAccounts.length) return null;

  const shouldAutoEnter =
    input.role === 'hunter' ||
    input.isPaywallPending ||
    !input.hasOwnPortfolio;

  if (!shouldAutoEnter) return null;

  // Prefer a full-access co-managed account when the user belongs to more than one team.
  const preferred =
    input.coManagedAccounts.find((account) => (account.access ?? 'full') === 'full') ??
    input.coManagedAccounts[0];
  return preferred.ownerId;
}
