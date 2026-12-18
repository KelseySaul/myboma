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

/** An account creation date is not proof of mailbox ownership. */
export function shouldAutoActivateCoManagerInvite(input: {
  emailVerified: boolean;
  userCreatedAt?: Date | string | null;
  inviteCreatedAt?: Date | string | null;
}): boolean {
  return input.emailVerified === true;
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

/** Keep portfolio scope and permissions intact while presenting the person using the app. */
export function workspaceDisplayProfile<T extends {displayName: string; email: string; avatarUrl?: string; phone?: string; address?: string}>(
  portfolio: T,
  member?: {displayName?: string | null; email: string; avatarUrl?: string | null; phone?: string | null; address?: string | null} | null,
): T {
  if (!member) return portfolio;
  return {
    ...portfolio,
    displayName: member.displayName?.trim() || member.email.split('@')[0] || 'User',
    email: member.email,
    avatarUrl: member.avatarUrl || undefined,
    phone: member.phone ?? undefined,
    address: member.address ?? undefined,
  };
}

/** A title alone makes a poor greeting, e.g. "Good morning, Dr.". */
export function greetingName(name?: string | null): string {
  const parts = name?.trim().split(/\s+/) ?? [];
  if (parts.length > 1 && /^(dr|prof|mr|mrs|ms|miss|rev)\.?$/i.test(parts[0])) {
    return parts.slice(0, 2).join(' ');
  }
  return parts[0] || 'there';
}

/** Only personal operations omit the shared portfolio header. Leave financial writes scoped. */
export function isPersonalRequest(path: string, method: string, body?: unknown): boolean {
  if (method === 'POST') return path === '/co-managers/accept' || path === '/me/password-reset-complete';
  if (path !== '/me' || method !== 'PATCH' || !body || typeof body !== 'object') return false;
  const keys = Object.keys(body);
  return keys.length > 0 && keys.every(key => ['displayName', 'avatarUrl', 'phone', 'address', 'onboardingTourVersion'].includes(key));
}
