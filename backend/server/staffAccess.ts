/**
 * What a team member with "staff" access may do in the account they work in (an agency
 * employee, say). Staff do the day-to-day work: add and edit properties and buildings, assign
 * and invite tenants, record and match payments, log expenses and meter readings, handle
 * repairs and send reminders. They cannot delete anything, change money rules or lease terms,
 * pay out owners, or manage people beyond tenants. Reads are never restricted here.
 *
 * Checked in requireAuth for every request made while acting as the owner (X-Act-As), on top
 * of the owner-only account routes that no team member can use. Pure, so it is unit tested
 * (backend/tests/staff-access.test.ts). Paths are router-relative, e.g. "/landlord/expenses".
 */

export type CoManagerAccess = 'full' | 'staff';

export const isCoManagerAccess = (value: unknown): value is CoManagerAccess => value === 'full' || value === 'staff';

export function canEditRentDestination(grant: {access: unknown; canEditRentDestination?: boolean}) {
  return grant.access === 'full' && grant.canEditRentDestination === true;
}

// Express matches static paths case-insensitively and accepts a trailing slash.
export const policyPath = (path: string) => path.toLowerCase().replace(/\/$/, '');

export function staffChangesLease(
  current: {price: unknown; tenantId: string | null; status: string | null},
  patch: {price?: number; tenantId?: string | null; status?: string},
) {
  return (patch.price !== undefined && patch.price !== Number(current.price))
    || (patch.tenantId !== undefined && patch.tenantId !== current.tenantId)
    || (patch.status !== undefined && patch.status !== current.status);
}

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const STAFF_BLOCKED: Array<{pattern: RegExp; reason: string}> = [
  {pattern: /^\/landlord\/billing-settings$/, reason: 'billing setup'},
  {pattern: /^\/landlord\/(buildings|properties)\/[^/]+\/billing$/, reason: 'billing setup'},
  {pattern: /\/management-fee$/, reason: 'management fees'},
  {pattern: /^\/landlord\/owner-payouts(\/|$)/, reason: 'owner payouts'},
  {pattern: /^\/landlord\/paybill-matching\/enable$/, reason: 'payment settings'},
  {pattern: /^\/landlord\/statement-import$/, reason: 'statement imports'},
  {pattern: /^\/landlord\/leases\/[^/]+\/terms$/, reason: 'lease terms and rent'},
  {pattern: /^\/landlord\/leases\/[^/]+\/deposit-refund$/, reason: 'deposit refunds'},
  {pattern: /^\/landlord\/rent-payments\/[^/]+\/charges$/, reason: 'invoice charges'},
  {pattern: /^\/landlord\/tenants\/[^/]+\/(move-out|unassign)$/, reason: 'moving tenants out'},
  {pattern: /^\/landlord\/caretakers\//, reason: 'managing caretakers'},
  {pattern: /^\/landlord\/properties\/[^/]+\/managers$/, reason: 'managing caretakers'},
  {pattern: /^\/users\/[^/]+(\/status)?$/, reason: 'managing user accounts'},
  {pattern: /^\/admin\//, reason: 'agency settings'},
];

const STAFF_MESSAGE = (what: string) => `Your staff access doesn't include ${what}. Ask the account owner to do this.`;

/**
 * Why `access` may not make this request, or null when it may. Only "staff" is ever limited;
 * `body` is the parsed JSON body (to tell a tenant invite from other account invites).
 */
export const staffRestriction = (access: CoManagerAccess, method: string, path: string, body?: unknown): string | null => {
  path = policyPath(path);
  if (access === 'full' || READ_METHODS.has(method.toUpperCase())) return null;
  if (method.toUpperCase() === 'DELETE') return STAFF_MESSAGE('deleting or removing records');
  if (path === '/users/provision') {
    const role = (body as {role?: unknown} | undefined)?.role;
    return role === 'tenant' ? null : STAFF_MESSAGE('inviting landlords, caretakers or admins');
  }
  const hit = STAFF_BLOCKED.find((rule) => rule.pattern.test(path));
  return hit ? STAFF_MESSAGE(hit.reason) : null;
};
