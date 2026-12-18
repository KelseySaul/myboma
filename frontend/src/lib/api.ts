import {isPersonalRequest} from '../../../shared/coManagerScope';
import {Capacitor} from '@capacitor/core';
import {getStoredToken, setStoredToken} from '../lib/auth-client';
import {resolveMediaUrl} from './fileUrl';
import {stripImageMetadata} from './imageSanitize';
import type {DynamicSubscriptionPlan, PlanAudienceType} from '../../../shared/landlordSubscription';
import type {AccountLifecycleState} from '../../../shared/accountLifecycle';
import type {ChargeKind, RecurringCharge} from '../../../shared/billing';
import type {StatementRow} from '../../../shared/ownerStatement';

type ApiOptions = Omit<RequestInit, 'body'> & {
  body?: unknown;
};

const clientPrefix = () => (Capacitor.isNativePlatform() ? '/api/mobile' : '/api/web');

const DEFAULT_NATIVE_API_BASE = 'https://myboma.org';

/** In dev, use same-origin `/api` (Vite proxies to the gateway on :3001). Native APK always defaults to myboma.org. */
export const apiBaseUrl = () => {
  const configured = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/$/, '');
  if (configured) return configured;
  return Capacitor.isNativePlatform() ? DEFAULT_NATIVE_API_BASE : '';
};

/** For routes mounted directly on the Express app (not under /api/web|mobile), i.e. ones
 * that don't require auth — no bearer/cookie handling needed. */
const publicRequest = async <T>(path: string): Promise<T> => {
  const response = await fetch(`${apiBaseUrl()}${path}`);
  if (!response.ok) throw new Error(`Request failed with status ${response.status}`);
  return response.json() as Promise<T>;
};

/** Super-admin support view: when set, GET requests are served as this user (read-only). */
let impersonatedUserId: string | null = null;
let impersonatedActAsUid: string | null = null;
export const setImpersonatedUser = (uid: string | null) => {
  impersonatedUserId = uid;
  impersonatedActAsUid = null;
};
/** The user GET requests are currently served as (null when not impersonating). */
export const getImpersonatedUser = () => impersonatedUserId;
/** Read-only co-manager workspace preview while impersonating (in-memory only). */
export const setImpersonatedActAs = (ownerUid: string | null) => {
  impersonatedActAsUid = ownerUid;
};
export const getImpersonatedActAs = () => impersonatedActAsUid;

/** Co-manager mode: requests run in this owner's account (server checks the grant). */
const ACT_AS_KEY = 'myboma_act_as';
const STAY_OWN_ACCOUNT_KEY = 'myboma_stay_own_account';
let actingAsUid: string | null = (() => {
  try {
    return window.localStorage.getItem(ACT_AS_KEY);
  } catch {
    return null;
  }
})();
export const getActingAs = () => actingAsUid;
export const setActingAs = (uid: string | null) => {
  actingAsUid = uid;
  try {
    if (uid) {
      window.localStorage.setItem(ACT_AS_KEY, uid);
      window.sessionStorage.removeItem(STAY_OWN_ACCOUNT_KEY);
    } else {
      window.localStorage.removeItem(ACT_AS_KEY);
    }
  } catch {
    // Storage unavailable: the choice lasts for this page only.
  }
};
export const getStayOwnAccount = (): boolean => {
  try {
    return window.sessionStorage.getItem(STAY_OWN_ACCOUNT_KEY) === '1';
  } catch {
    return false;
  }
};
export const setStayOwnAccount = (stay: boolean) => {
  try {
    if (stay) window.sessionStorage.setItem(STAY_OWN_ACCOUNT_KEY, '1');
    else window.sessionStorage.removeItem(STAY_OWN_ACCOUNT_KEY);
  } catch {
    // Storage unavailable.
  }
};
const actAsHeaders = (): Record<string, string> => {
  if (impersonatedUserId) {
    return impersonatedActAsUid ? {'X-Act-As': impersonatedActAsUid} : {};
  }
  return actingAsUid ? {'X-Act-As': actingAsUid} : {};
};

export const bffRequest = async <T>(path: string, options: ApiOptions = {}): Promise<T> => {
  const isNative = Capacitor.isNativePlatform();
  const token = isNative ? getStoredToken() : null;

  if (isNative && !token) {
    throw new Error('You must be signed in to continue.');
  }

  const method = (options.method || 'GET').toUpperCase();
  const isImpersonationControl = path === '/session' || path.startsWith('/admin/impersonation/');
  if (impersonatedUserId && !isImpersonationControl && method !== 'GET' && method !== 'HEAD') {
    throw new Error('Impersonation is read-only. Exit impersonation to make changes.');
  }

  const response = await fetch(`${apiBaseUrl()}${clientPrefix()}${path}`, {
    ...options,
    // Web sends the Better-Auth session cookie automatically; native has no
    // reliable cross-origin cookie jar, so it authenticates with a bearer token.
    credentials: isNative ? undefined : 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? {Authorization: `Bearer ${token}`} : {}),
      // Always attach X-Impersonate-User on non-control calls so the server enforces read-only too.
      ...(impersonatedUserId && !isImpersonationControl ? {'X-Impersonate-User': impersonatedUserId} : {}),
      ...(isPersonalRequest(path, method, options.body) ? {} : actAsHeaders()),
      ...(options.headers || {}),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });

  const contentType = response.headers.get('content-type') || '';
  const payload = contentType.includes('application/json') ? await response.json() : await response.text();

  if (!response.ok) {
    let message = `Request failed with status ${response.status}`;
    if (typeof payload === 'object' && payload) {
      // The owner removed this co-manager: drop back to the person's own account.
      if ((payload as {code?: string}).code === 'co_manager_revoked' && actingAsUid) {
        setActingAs(null);
        window.location.reload();
      }
      if ('error' in payload) message = String(payload.error);
      if ('details' in payload && Array.isArray(payload.details)) {
        const details = payload.details.map((d: any) => `${d.path}: ${d.message}`).join(', ');
        message = `${message} (${details})`;
      }
    }
    throw new ApiError(message, response.status, typeof payload === 'object' && payload ? payload : {});
  }

  return payload as T;
};

/** A failed BFF call, keeping the status and the server's machine-readable `code`. */
export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly payload: Record<string, unknown>;

  constructor(message: string, status: number, payload: Record<string, unknown>) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.payload = payload;
    this.code = typeof payload.code === 'string' ? payload.code : undefined;
  }
}

/** Archives the signed-in account; it is deleted for good after the grace period. */
export const requestAccountDeletion = () =>
  bffRequest<{deletionScheduledFor: string}>('/me/account/delete', {method: 'POST', body: {confirm: 'DELETE'}});

/** Cancels a pending deletion while the account is still archived. */
export const restoreAccount = () => bffRequest<{restored: boolean}>('/me/account/restore', {method: 'POST'});

/** Uploads a file to Cloudflare R2 via the server (replaces supabase.storage). `subpath`
 * mirrors the old bucket's optional `${uid}/platforms/${platformId}/...` nesting. */
export const uploadFile = async (file: File | Blob, fileName: string, subpath?: string): Promise<{url: string}> => {
  if (impersonatedUserId) {
    throw new Error('Impersonation is read-only. Exit impersonation to upload files.');
  }
  const isNative = Capacitor.isNativePlatform();
  const token = isNative ? getStoredToken() : null;

  if (isNative && !token) {
    throw new Error('You must be signed in to continue.');
  }

  // Strip EXIF (GPS location etc.) client-side before the photo ever leaves the device.
  const sanitized = await stripImageMetadata(file);
  const formData = new FormData();
  formData.append('file', sanitized, fileName);
  if (subpath) formData.append('subpath', subpath);

  const response = await fetch(`${apiBaseUrl()}${clientPrefix()}/uploads`, {
    method: 'POST',
    credentials: isNative ? undefined : 'include',
    headers: {...(token ? {Authorization: `Bearer ${token}`} : {}), ...(subpath === 'avatar' ? {} : actAsHeaders())},
    body: formData,
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.error || `Upload failed with status ${response.status}`);
  }
  return {url: resolveMediaUrl(payload.url)};
};

/** Signs in to the shared read-only demo landlord account. */
export const startDemoSession = async () => {
  const isNative = Capacitor.isNativePlatform();
  const response = await fetch(`${apiBaseUrl()}/api/auth/demo`, {
    method: 'POST',
    credentials: isNative ? undefined : 'include',
    headers: {'Content-Type': 'application/json'},
    body: '{}',
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload?.error || 'The demo could not be opened. Please try again.');
  const token = response.headers.get('set-auth-token') || payload?.token;
  if (isNative && token) setStoredToken(String(token));
  setActingAs(null);
};

/** 'staff' = day-to-day work only (backend/server/staffAccess.ts); 'full' = everything. */
export type CoManagerAccess = 'full' | 'staff';
export type CoManager = {
  id: string;
  email: string;
  displayName: string | null;
  memberName: string | null;
  status: 'pending' | 'active';
  access: CoManagerAccess;
  canEditRentDestination: boolean;
  createdAt: string;
  acceptedAt: string | null;
};
export type CoManagedAccount = {
  ownerId: string;
  displayName: string | null;
  email: string;
  role: string;
  access?: CoManagerAccess;
};
export type PendingCoManagerInvite = {
  ownerName: string;
  access: CoManagerAccess;
};

export const listCoManagers = () => bffRequest<CoManager[]>('/landlord/co-managers');
export const inviteCoManager = (body: {email: string; displayName?: string; access: CoManagerAccess}) =>
  bffRequest<{id: string; email: string; status: string; access: CoManagerAccess}>('/landlord/co-managers', {method: 'POST', body});
export const updateCoManagerAccess = (id: string, access: CoManagerAccess, canEditRentDestination = false) =>
  bffRequest<{id: string; access: CoManagerAccess}>(`/landlord/co-managers/${id}`, {method: 'PATCH', body: {access, canEditRentDestination}});
export const removeCoManager = (id: string) =>
  bffRequest<{ok: true}>(`/landlord/co-managers/${id}`, {method: 'DELETE'});
export const acceptCoManagerInvite = (token: string) =>
  bffRequest<{ownerId: string; ownerName: string; access?: CoManagerAccess}>('/co-managers/accept', {method: 'POST', body: {token}});
export const listCoManagedAccounts = () => bffRequest<CoManagedAccount[]>('/co-managers/accounts');

/** Super admin: plan, payment and limits for an existing landlord / property manager. */
export const setUserPlan = (
  uid: string,
  body: {
    tier: string;
    billing: 'monthly' | 'quarterly' | 'yearly';
    complimentary: boolean;
    /** With `complimentary`: a free trial of this many months from today instead of forever. */
    trialMonths?: number;
    expiresAt?: string;
    customUnitLimit: number | null;
    customBuildingLimit: number | null;
  },
) => bffRequest<Record<string, unknown>>(`/admin/users/${uid}/plan`, {method: 'PATCH', body});

/** Exchanges a verified Firebase Phone OTP ID token for a MyBoma Better-Auth session. */
export const exchangeFirebasePhoneToken = async (body: {
  idToken: string;
  mode?: 'signin' | 'signup' | 'auto';
  displayName?: string;
  email?: string;
  intendedRole?: 'hunter' | 'landlord' | 'tenant';
  rememberMe?: boolean;
}) => {
  const isNative = Capacitor.isNativePlatform();
  const response = await fetch(`${apiBaseUrl()}/api/auth/firebase-phone`, {
    method: 'POST',
    credentials: isNative ? undefined : 'include',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(typeof payload.error === 'string' ? payload.error : 'Phone sign-in failed. Please try again.');
  }
  const token = response.headers.get('set-auth-token') || payload.token;
  if (isNative && token) {
    setStoredToken(String(token));
  }
  return payload as {ok: true; isNewUser: boolean; token?: string; user: {id: string; email: string; phone: string}};
};

export const getUnreadNotificationCount = () => bffRequest<{count: number}>('/notifications/unread-count');

export const getSession = () =>
  bffRequest<{
    client: 'web' | 'mobile';
    user: {id?: string; email?: string};
    profile: Record<string, any>;
    coManager?: {uid: string; displayName?: string | null; email: string; avatarUrl?: string | null; phone?: string | null; address?: string | null; access?: CoManagerAccess; canEditRentDestination?: boolean} | null;
    coManagedAccounts?: CoManagedAccount[];
    pendingCoManagerInvites?: PendingCoManagerInvite[];
    hasOwnPortfolio?: boolean;
  }>('/session');

export const completePasswordReset = (newPassword: string) =>
  bffRequest<{updated: boolean}>('/me/password-reset-complete', {
    method: 'POST',
    body: {newPassword},
  });

export const updateMyProfile = (body: Record<string, unknown>) =>
  bffRequest<{updated: boolean}>('/me', {method: 'PATCH', body});

export interface MpesaStkStatus {
  configured: boolean;
  shortcode?: string;
  consumerKeyHint?: string;
  verifiedAt?: string | null;
  /** When automatic Paybill/Till matching (Safaricom C2B) was switched on. */
  paybillMatchingSince?: string | null;
  environment?: 'sandbox' | 'production';
}

export const getMyMpesaStk = () => bffRequest<MpesaStkStatus>('/me/mpesa-stk');

export const saveMyMpesaStk = (body: { shortcode: string; consumerKey: string; consumerSecret: string; passkey: string }) =>
  bffRequest<MpesaStkStatus>('/me/mpesa-stk', { method: 'PUT', body });

export const removeMyMpesaStk = () => bffRequest<MpesaStkStatus>('/me/mpesa-stk', { method: 'DELETE' });

export const markNotificationRead = (id: string) =>
  bffRequest<{updated: boolean}>(`/notifications/${id}/read`, {method: 'PATCH'});

export const getTenantDashboard = () =>
  bffRequest<{
    property: Record<string, any> | null;
    landlord: Record<string, any> | null;
    requests: Record<string, any>[];
    payments: Record<string, any>[];
    notifications: Record<string, any>[];
  }>('/tenant/dashboard');

export const createMaintenanceRequest = (body: {
  propertyId: string;
  landlordId: string;
  title: string;
  description: string;
  priority: 'low' | 'medium' | 'high' | 'urgent';
}) => bffRequest<Record<string, any>>('/tenant/maintenance-requests', {method: 'POST', body});

export const markAllNotificationsRead = (type?: string) =>
  bffRequest<{updated: boolean}>('/notifications/mark-all-read', {method: 'POST', ...(type ? {body: {type}} : {})});

export const deleteNotification = (id: string) => bffRequest<{deleted: boolean}>(`/notifications/${id}`, {method: 'DELETE'});

export const getLandlordDashboard = (accountIds?: string[]) => {
  const qs = accountIds !== undefined ? `?accountIds=${encodeURIComponent(accountIds.join(','))}` : '';
  return bffRequest<{
    buildings: Record<string, any>[];
    properties: Record<string, any>[];
    requests: Record<string, any>[];
    payments: Record<string, any>[];
    bookings: Record<string, any>[];
    expenses: Record<string, any>[];
    invitations: Record<string, any>[];
    notifications: Record<string, any>[];
    leases?: Record<string, any>[];
    endedLeases?: Record<string, any>[];
    registeredEmails?: string[];
    caretakers?: Record<string, any>[];
    caretakerReports?: Record<string, any>[];
  }>(`/landlord/dashboard${qs}`);
};

/** Emails a fresh 7-day setup link for a pending tenant invitation created by this landlord. */
export const resendLandlordInvitation = (email: string) =>
  bffRequest<{ok: true; expiresAt: string}>('/landlord/invitations/resend', {method: 'POST', body: {email}});

/** Cancels a pending invitation created by this landlord. */
export const cancelLandlordInvitation = (email: string) =>
  bffRequest<{deleted: boolean}>(`/landlord/invitations/${encodeURIComponent(email)}`, {method: 'DELETE'});

export const syncRentInvoices = () => bffRequest<{created: number; overdueUpdated: number}>('/landlord/rent-invoices/sync', {method: 'POST'});

export const createBuilding = (body: {
  name: string;
  address?: string;
  latitude?: number | null;
  longitude?: number | null;
  landlordId?: string;
  platformId?: string | null;
}) =>
  bffRequest<Record<string, any>>('/landlord/buildings', {method: 'POST', body});

export const updateBuilding = (id: string, body: {
  name?: string;
  address?: string;
  latitude?: number | null;
  longitude?: number | null;
}) =>
  bffRequest<Record<string, any>>(`/landlord/buildings/${id}`, {method: 'PATCH', body});

export const deleteBuilding = (id: string) => bffRequest<{deleted: boolean}>(`/landlord/buildings/${id}`, {method: 'DELETE'});

/** Admin-only cascading delete: also deletes every property in the building and the
 * accounts of any tenants assigned to them. */
export const adminDeleteBuildingCascade = (id: string) =>
  bffRequest<{deleted: boolean}>(`/admin/buildings/${id}`, {method: 'DELETE'});

export const createProperties = (properties: Record<string, any>[], landlordId?: string, platformId?: string | null) =>
  bffRequest<Record<string, any>[]>('/landlord/properties', {method: 'POST', body: {properties, landlordId, platformId}});

export const updateProperty = (id: string, body: Record<string, any>) =>
  bffRequest<Record<string, any>>(`/landlord/properties/${id}`, {method: 'PATCH', body});

export const deleteProperty = (id: string) => bffRequest<{deleted: boolean}>(`/landlord/properties/${id}`, {method: 'DELETE'});

export const addPropertyManager = (propertyId: string, email: string, role: 'manager' | 'co-owner' = 'manager') =>
  bffRequest<{added: boolean}>(`/landlord/properties/${propertyId}/managers`, {method: 'POST', body: {email, role}});

export interface AssignTenantOptions {
  depositPaid?: boolean;
  requireDeposit?: boolean;
  billDepositWithFirstRent?: boolean;
  depositAmount?: number;
  prepaidMonths?: number;
  paymentMethod?: 'mpesa' | 'cash' | 'bank';
  paymentReference?: string;
}

export const assignTenant = (propertyId: string, email: string, options: AssignTenantOptions = {}) =>
  bffRequest<{assigned: boolean; property: Record<string, any>; paidRecorded?: number; nextDueDate?: string | null}>(
    '/landlord/tenants/assign',
    {
      method: 'POST',
      body: {
        propertyId,
        email,
        ...(options.depositPaid !== undefined ? {depositPaid: options.depositPaid} : {}),
        ...(options.requireDeposit !== undefined ? {requireDeposit: options.requireDeposit} : {}),
        ...(options.billDepositWithFirstRent !== undefined ? {billDepositWithFirstRent: options.billDepositWithFirstRent} : {}),
        ...(options.depositAmount !== undefined ? {depositAmount: options.depositAmount} : {}),
        ...(options.prepaidMonths !== undefined ? {prepaidMonths: options.prepaidMonths} : {}),
        ...(options.paymentMethod ? {paymentMethod: options.paymentMethod} : {}),
        ...(options.paymentReference?.trim() ? {paymentReference: options.paymentReference.trim()} : {}),
      },
    },
  );

export const unassignTenant = (email: string) =>
  bffRequest<{unassigned: boolean}>(`/landlord/tenants/${encodeURIComponent(email)}/unassign`, {method: 'POST'});

export interface MoveOutSettlementPayload {
  propertyId?: string;
  deductions: Array<{
    id?: string;
    category: 'damages' | 'repairs' | 'cleaning' | 'utilities' | 'unpaid_rent' | 'other';
    description: string;
    amount: number;
  }>;
  refundStatus: 'pending' | 'refunded';
  refundMethod?: 'mpesa' | 'bank' | 'cash' | null;
  refundReference?: string | null;
  moveOutNotes?: string | null;
}

export const settleTenantMoveOut = (email: string, body: MoveOutSettlementPayload) =>
  bffRequest<{
    movedOut: boolean;
    lease: Record<string, any> | null;
    summary: {
      depositHeld: number;
      totalDeductions: number;
      refundDue: number;
      tenantOwes: number;
      resultingDepositStatus: string;
    } | null;
    refundStatus: string;
  }>(`/landlord/tenants/${encodeURIComponent(email)}/move-out`, {
    method: 'POST',
    body,
  });

export const completeLeaseDepositRefund = (
  leaseId: string,
  body: {refundMethod: 'mpesa' | 'bank' | 'cash'; refundReference?: string | null},
) =>
  bffRequest<{refunded: boolean; lease: Record<string, any>}>(`/landlord/leases/${leaseId}/deposit-refund`, {
    method: 'PATCH',
    body,
  });

export const deleteTenant = (email: string) =>
  bffRequest<{deleted: boolean}>(`/landlord/tenants/${encodeURIComponent(email)}`, {method: 'DELETE'});

export const updateMaintenanceRequestStatus = (
  id: string,
  status: 'pending' | 'in-progress' | 'resolved',
  resolutionNotes?: string | null,
) =>
  bffRequest<Record<string, any>>(`/landlord/maintenance-requests/${id}`, {
    method: 'PATCH',
    body: resolutionNotes !== undefined ? {status, resolutionNotes} : {status},
  });

export const updateCaretakerReport = (
  id: string,
  body: {status: 'open' | 'acknowledged' | 'resolved'; landlordNotes?: string | null},
) => bffRequest<Record<string, any>>(`/landlord/caretaker-reports/${id}`, {method: 'PATCH', body});

export const updateCaretakerAssignments = (uid: string, propertyIds: string[]) =>
  bffRequest<{assignedPropertyIds: string[]}>(`/landlord/caretakers/${uid}/assignments`, {method: 'PUT', body: {propertyIds}});

export const removeCaretaker = (uid: string) =>
  bffRequest<{removed: boolean}>(`/landlord/caretakers/${uid}`, {method: 'DELETE'});

export const getCaretakerDashboard = () =>
  bffRequest<{
    landlord: {uid: string; displayName: string; email: string; phone?: string | null; avatarUrl?: string | null} | null;
    buildings: Record<string, any>[];
    properties: Record<string, any>[];
    requests: Record<string, any>[];
    reports: Record<string, any>[];
    notifications: Record<string, any>[];
  }>('/caretaker/dashboard');

export const respondCaretakerMaintenance = (
  id: string,
  body: {status: 'pending' | 'in-progress' | 'resolved'; resolutionNotes?: string | null},
) => bffRequest<Record<string, any>>(`/caretaker/maintenance-requests/${id}`, {method: 'PATCH', body});

export const createCaretakerReport = (body: {
  propertyId?: string | null;
  buildingId?: string | null;
  category: 'maintenance' | 'security' | 'cleanliness' | 'utility' | 'tenant_issue' | 'inspection' | 'other';
  priority: 'low' | 'medium' | 'high' | 'urgent';
  title: string;
  description: string;
  images?: string[];
}) => bffRequest<Record<string, any>>('/caretaker/reports', {method: 'POST', body});

export const getAvailableProperties = () => publicRequest<Record<string, any>[]>('/api/public/properties/available');

/** Guest enquiry about a listing (no account needed). Emails the visitor and the landlord. */
export const submitEnquiry = async (body: {
  propertyId: string;
  name: string;
  email: string;
  phone: string;
  message?: string;
  checkIn?: string;
  checkOut?: string;
}): Promise<{ok: true}> => {
  const response = await fetch(`${apiBaseUrl()}/api/public/enquiries`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(typeof payload.error === 'string' ? payload.error : 'Could not send your enquiry. Please try again.');
  }
  return payload as {ok: true};
};

export const getLandlordPublicContact = (uid: string) =>
  bffRequest<{uid: string; displayName: string; phone?: string; email: string}>(`/landlords/${uid}/public-contact`);

export const createBooking = (body: {
  propertyId: string;
  landlordId: string;
  platformId?: string | null;
  startDate: string;
  endDate: string;
  totalPrice: number;
}) => bffRequest<Record<string, any>>('/hunter/bookings', {method: 'POST', body});

export const createExpense = (body: {
  propertyId?: string | null;
  category: string;
  description: string;
  amount: number;
  expenseDate: string;
  receiptUrl?: string | null;
}) => bffRequest<Record<string, any>>('/landlord/expenses', {method: 'POST', body});

export const createStripeRentCheckout = (body: {rentPaymentId: string; successUrl?: string; cancelUrl?: string}) =>
  bffRequest<{checkoutUrl: string | null; checkoutSessionId: string}>('/payments/stripe/checkout-session', {
    method: 'POST',
    body,
  });

export const createPesapalRentCheckout = (body: {rentPaymentId: string; successUrl?: string; cancelUrl?: string}) =>
  bffRequest<{status: string; checkoutUrl: string | null; orderTrackingId?: string}>('/payments/pesapal/rent', {
    method: 'POST',
    body,
  });

export const initiateMpesaRentPayment = (body: {rentPaymentId: string; phone?: string}) =>
  bffRequest<{status: string; checkoutRequestId?: string; customerMessage?: string}>('/payments/mpesa/rent', {
    method: 'POST',
    body,
  });

export const provisionUser = (body: {
  email: string;
  /** Ignored by the server: invitees choose their own password from the emailed link. */
  password?: string;
  displayName: string;
  phone?: string;
  role: 'tenant' | 'landlord' | 'hunter' | 'admin' | 'caretaker';
  platformId?: string | null;
  landlordId?: string;
  mustChangePassword?: boolean;
  rentRouting?: 'admin' | 'direct';
  rentPayoutMethod?: 'cash' | 'mpesa' | 'bank';
  mpesaSettlementPhone?: string;
  mpesaSettlementShortCode?: string;
  bankName?: string;
  bankAccountNumber?: string;
  bankAccountName?: string;
  subscriptionTier?: string;
  subscriptionBilling?: 'monthly' | 'quarterly' | 'yearly';
  /** Super admin: create a property manager (agency) account. */
  propertyManager?: boolean;
  /** Super admin: never pays; plan never expires. */
  complimentary?: boolean;
  /** Super admin, with `complimentary`: a free trial of this many months instead of forever. */
  trialMonths?: number;
  /** Super admin: limits instead of the plan's (null = plan default, 0 = unlimited). */
  customUnitLimit?: number | null;
  customBuildingLimit?: number | null;
  propertyIds?: string[];
}) =>
  bffRequest<{uid: string | null; email: string; invitation: any; existing?: boolean; invited?: boolean}>('/users/provision', {
    method: 'POST',
    body,
  });

export const updateUserStatus = (uid: string, status: 'active' | 'suspended') =>
  bffRequest<{uid: string; status: string}>(`/users/${uid}/status`, {
    method: 'PATCH',
    body: {status},
  });

export const deleteUserAccount = (uid: string) =>
  bffRequest<{deleted: boolean}>(`/users/${uid}`, {
    method: 'DELETE',
  });

export const markRentPaymentManual = (
  paymentId: string,
  note?: string,
  options?: {amount?: number; method?: 'mpesa' | 'bank' | 'cash'},
) =>
  bffRequest<{status: string; paymentId: string; submittedAmount?: number}>(`/rent-payments/${paymentId}/mark-manual`, {
    method: 'POST',
    body: {
      ...(note !== undefined ? {note} : {}),
      ...(options?.amount !== undefined ? {amount: options.amount} : {}),
      ...(options?.method !== undefined ? {method: options.method} : {}),
    },
  });

export const rejectRentPaymentManual = (paymentId: string, reason?: string) =>
  bffRequest<{status: string; paymentId: string}>(`/rent-payments/${paymentId}/reject-manual`, {
    method: 'POST',
    body: reason ? {reason} : {},
  });

export const sendRentReminder = (rentPaymentId: string) =>
  bffRequest<{status?: string; success?: boolean; message?: string}>('/notifications/remind-rent', {
    method: 'POST',
    body: {rentPaymentId},
  });

export const sendBulkRentReminders = (rentPaymentIds: string[]) =>
  bffRequest<{success: boolean; sent: number; skipped: number; failed: number; message: string}>('/notifications/remind-rent/bulk', {
    method: 'POST',
    body: {rentPaymentIds},
  });

export const initPlatform = () => bffRequest<{status: string}>('/admin/init-platform', {method: 'POST'});

export const updatePlatformBranding = (
  platformId: string,
  body: {
    name?: string;
    brandLogoUrl?: string | null;
    brandPrimaryColor?: string | null;
    brandSecondaryColor?: string | null;
    brandFont?: string | null;
  },
) =>
  bffRequest<{
    updated: boolean;
    platform: {
      id: string;
      name: string;
      slug: string;
      ownerEmail: string | null;
      brandLogoUrl: string | null;
      brandPrimaryColor: string | null;
      brandSecondaryColor: string | null;
      brandFont: string | null;
      status: 'active' | 'suspended';
    };
  }>(`/platforms/${platformId}/branding`, {
    method: 'PUT',
    body,
  });

export const whitelabelClientUser = (
  uid: string,
  body: {
    name?: string;
    brandLogoUrl?: string | null;
    brandPrimaryColor?: string | null;
    brandSecondaryColor?: string | null;
    brandFont?: string | null;
  },
) =>
  bffRequest<{
    updated: boolean;
    platform: {
      id: string;
      name: string;
      slug: string;
      ownerEmail: string | null;
      brandLogoUrl: string | null;
      brandPrimaryColor: string | null;
      brandSecondaryColor: string | null;
      brandFont: string | null;
      status: 'active' | 'suspended';
    };
  }>(`/admin/users/${uid}/whitelabel`, {
    method: 'PUT',
    body,
  });

/** Online checkouts the server has switched on (Paystack only when its keys are set). */
export const getPaymentOptions = () => publicRequest<{pesapal: boolean; paystack: boolean}>('/api/public/payment-options');

/** Pay for extra units on top of the current plan (charged for the rest of this period). */
export const startExtraUnitsCheckout = (body: {
  units: number;
  paymentMethod: 'stripe' | 'mpesa' | 'pesapal' | 'paystack';
  phone?: string;
  successUrl?: string;
  cancelUrl?: string;
}) =>
  bffRequest<{
    status: string;
    checkoutUrl?: string | null;
    subscriptionPaymentId?: string;
    checkoutRequestId?: string;
    customerMessage?: string;
  }>('/landlord/subscription/extra-units/checkout', {
    method: 'POST',
    body,
  });

export const startLandlordSubscriptionCheckout = (body: {
  tier: string;
  billing: 'monthly' | 'quarterly' | 'yearly';
  /** Extra units to keep for the new period (defaults to the account's current extra units). */
  extraUnits?: number;
  paymentMethod: 'stripe' | 'mpesa' | 'pesapal' | 'paystack';
  phone?: string;
  successUrl?: string;
  cancelUrl?: string;
  preserveExistingDetails?: boolean;
  rentPayoutMethod?: 'cash' | 'mpesa' | 'bank';
  mpesaSettlementPhone?: string;
  bankName?: string;
  bankAccountNumber?: string;
  bankAccountName?: string;
  cashPayoutNotes?: string;
}) =>
  bffRequest<{
    status: string;
    checkoutUrl?: string | null;
    subscriptionPaymentId?: string;
    checkoutRequestId?: string;
    customerMessage?: string;
  }>('/landlord/subscription/checkout', {
    method: 'POST',
    body,
  });

/** Activates the free landlord plan (no payment). Leaves an active paid plan untouched. */
export const activateFreeLandlordPlan = (body: {
  rentPayoutMethod: 'cash' | 'mpesa' | 'bank';
  mpesaSettlementPhone?: string;
  bankName?: string;
  bankAccountNumber?: string;
  bankAccountName?: string;
  cashPayoutNotes?: string;
}) =>
  bffRequest<{activated: boolean; reason?: 'paid_plan_active' | 'tenant_account'}>('/landlord/subscription/free', {
    method: 'POST',
    body,
  });

export type AdminOverview = {
  users: Record<string, number>;
  pendingInvites: number;
  properties: {type: 'residential' | 'commercial' | 'bnb'; status: 'available' | 'rented' | 'booked'; count: number}[];
  rent: {collectedThisMonth: number; collectedLastMonth: number; overdueCount: number; overdueAmount: number; dueSoonAmount: number};
  maintenance: Record<string, number>;
  trend: {month: string; collected: number; signups: number}[];
  activity: {id: string; action: string; userEmail: string | null; resource: string | null; createdAt: string}[];
};

export type SuperAdminAccountOption = {
  uid: string;
  displayName: string;
  email: string;
  role: 'landlord' | 'tenant' | 'hunter' | 'admin' | 'caretaker';
  platformId: string | null;
  avatarUrl: string | null;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  status: 'active' | 'suspended';
};

export const getSuperAdminAccounts = () => bffRequest<SuperAdminAccountOption[]>('/admin/accounts');

export const getAdminPendingInvites = (params: {platformId?: string; accountIds?: string[]} = {}) => {
  const qs = new URLSearchParams();
  if (params.platformId && params.platformId !== 'all') qs.set('platformId', params.platformId);
  if (params.accountIds !== undefined) qs.set('accountIds', params.accountIds.join(','));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return bffRequest<Record<string, any>[]>(`/admin/pending-invites${suffix}`);
};

/** Emails a fresh 7-day setup link to someone who hasn't accepted their invitation. */
export const resendInvitation = (email: string) =>
  bffRequest<{ok: true; expiresAt: string}>('/admin/invitations/resend', {method: 'POST', body: {email}});

/** Real counts and trends for the admin overview (see GET /admin/overview). */
export const getAdminOverview = (platformId?: string, accountIds?: string[]) => {
  const qs = new URLSearchParams();
  if (platformId && platformId !== 'all') qs.set('platformId', platformId);
  if (accountIds !== undefined) qs.set('accountIds', accountIds.join(','));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return bffRequest<AdminOverview>(`/admin/overview${suffix}`);
};

export const getAdminDashboard = (platformId?: string) =>
  bffRequest<{
    users: Record<string, any>[];
    properties: Record<string, any>[];
    invitations: Record<string, any>[];
    payments: Record<string, any>[];
    buildings: Record<string, any>[];
    platforms: Record<string, any>[];
  }>(`/admin/dashboard${platformId ? `?platformId=${encodeURIComponent(platformId)}` : ''}`);

export const getAuditLogs = (userId?: string) =>
  bffRequest<Record<string, any>[]>(`/admin/audit-logs${userId && userId !== 'all' ? `?userId=${encodeURIComponent(userId)}` : ''}`);

export const updateUserRole = (uid: string, role: 'landlord' | 'tenant' | 'hunter' | 'caretaker' | 'admin' | 'superadmin') =>
  bffRequest<Record<string, any>>(`/admin/users/${uid}/role`, {method: 'PATCH', body: {role}});

export const createPlatform = (body: {name: string; slug: string; ownerEmail: string}) =>
  bffRequest<Record<string, any>>('/admin/platforms', {method: 'POST', body});

export const togglePlatformStatus = (id: string, status: 'active' | 'suspended') =>
  bffRequest<Record<string, any>>(`/admin/platforms/${id}/status`, {method: 'PATCH', body: {status}});

export const insertAuditLog = (body: {
  action: string;
  resource?: string | null;
  resourceId?: string | null;
  metadata?: Record<string, unknown> | null;
}) => bffRequest<{logged: boolean}>('/audit-logs', {method: 'POST', body});

export const getPlatformBranding = (platformId: string) =>
  bffRequest<{
    name: string;
    brandLogoUrl: string | null;
    brandPrimaryColor: string | null;
    brandSecondaryColor: string | null;
    brandFont: string | null;
  }>(`/platforms/${platformId}/branding`);

/** Public details of an invitation link (masked email, role, who sent it). */
export const getInvite = async (token: string) => {
  const response = await fetch(`${apiBaseUrl()}/api/public/invites/${encodeURIComponent(token)}`, {credentials: 'include'});
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(typeof payload.error === 'string' ? payload.error : 'This invitation link is not valid.');
    (error as Error & {status?: number}).status = response.status;
    throw error;
  }
  return payload as {email: string; role: 'tenant' | 'landlord' | 'hunter' | 'admin' | 'caretaker'; invitedByName: string; displayName: string | null};
};

/** Creates the invited account and signs it in (the server sets the session cookie). */
export const acceptInvite = async (body: {token: string; name: string; phone?: string; password: string}) => {
  const response = await fetch(`${apiBaseUrl()}/api/public/invites/accept`, {
    method: 'POST',
    credentials: 'include',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(typeof payload.error === 'string' ? payload.error : 'Could not set up your account. Please try again.');
    (error as Error & {status?: number}).status = response.status;
    throw error;
  }
  return payload as {ok: true; role: string};
};

/** Exchanges a Firebase Google signInWithPopup ID token for a MyBoma session cookie + bearer token. */
export const exchangeFirebaseGoogleToken = async (body: {
  idToken: string;
  mode?: 'signin' | 'signup' | 'auto';
  intendedRole?: 'hunter' | 'landlord' | 'tenant';
  rememberMe?: boolean;
}) => {
  const response = await fetch(`${apiBaseUrl()}/api/auth/google`, {
    method: 'POST',
    credentials: 'include',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(typeof payload.error === 'string' ? payload.error : 'Google sign-in failed.');
  }
  const bearer = response.headers.get('set-auth-token') || (typeof payload.token === 'string' ? payload.token : null);
  if (bearer) setStoredToken(bearer);
  return payload as {ok: true; isNewUser: boolean; token?: string; user: {id: string; email: string; name?: string}};
};

export interface SuperAdminRevenueUser {
  uid: string;
  displayName: string;
  email: string;
  phone: string | null;
  role: string;
  accountType: 'superadmin' | 'property_manager' | 'landlord' | 'tenant' | 'caretaker' | 'hunter';
  source: 'self_registered' | 'created_by_me' | 'invited_by_other';
  createdByName: string | null;
  status: string;
  emailVerified: boolean;
  lifecycleState: AccountLifecycleState;
  lifecycleLabel: string;
  stoppedStepLabel: string | null;
  subscriptionPlan: string | null;
  subscriptionPlanLabel: string;
  subscriptionStatus: string;
  subscriptionExpiresAt: string | null;
  daysUntilExpiry: number | null;
  totalPaidKes: number;
  paymentCount: number;
  createdAt: string;
}

export interface SuperAdminStoppedSignup {
  id: string;
  userId: string | null;
  displayName: string;
  email: string;
  phone: string | null;
  role: string;
  accountType: 'superadmin' | 'property_manager' | 'landlord' | 'tenant' | 'caretaker' | 'hunter';
  source: 'self_registered' | 'created_by_me' | 'invited_by_other';
  createdByName: string | null;
  lifecycleState: AccountLifecycleState;
  lifecycleLabel: string;
  stoppedStepLabel: string;
  intendedPlanLabel: string | null;
  emailVerified: boolean;
  createdAt: string;
}

export interface SuperAdminSubscriptionPayment {
  id: string;
  landlordId: string;
  userName: string;
  userEmail: string;
  accountType: 'property_manager' | 'landlord';
  plan: string;
  planLabel: string;
  amount: number;
  paymentChannel: string;
  paymentReference: string;
  status: 'pending' | 'confirmed' | 'rejected';
  receiptNumber: string;
  receiptText: string | null;
  periodStart: string;
  periodEnd: string;
  createdAt: string;
}

export interface SuperAdminRevenueResponse {
  summary: {
    totalRevenueKes: number;
    landlordRevenueKes: number;
    propertyManagerRevenueKes: number;
    thisMonthKes: number;
    lastMonthKes: number;
    totalConfirmedPayments: number;
    activePaidLandlords: number;
    activePaidPropertyManagers: number;
    expiringSoonCount: number;
    expiredCount: number;
    totalUsers: number;
    selfRegisteredCount: number;
    createdByMeCount: number;
    invitedByOtherCount: number;
    stoppedAtSignupCount: number;
    stoppedAtPlanGateCount: number;
    stoppedAtCheckoutCount: number;
    unverifiedSignupCount: number;
    pendingInvitesCount: number;
    roleCounts: {
      landlord: number;
      property_manager: number;
      tenant: number;
      caretaker: number;
      hunter: number;
      superadmin: number;
    };
  };
  users: SuperAdminRevenueUser[];
  stoppedSignups: SuperAdminStoppedSignup[];
  payments: SuperAdminSubscriptionPayment[];
  dueAccounts: SuperAdminRevenueUser[];
}

export interface MySubscriptionReceipt {
  id: string;
  plan: string;
  planLabel: string;
  amount: number;
  paymentChannel: string;
  paymentReference: string;
  status: string;
  receiptNumber: string;
  receiptText: string | null;
  periodStart: string;
  periodEnd: string;
  createdAt: string;
}

export const getSuperAdminRevenue = () => bffRequest<SuperAdminRevenueResponse>('/admin/superadmin/revenue');

export const sendSubscriptionReminder = (userId: string) =>
  bffRequest<{ok: true; email: string; message: string}>('/admin/subscriptions/remind', {
    method: 'POST',
    body: {userId},
  });

export const sendStoppedSignupReminder = (body: {
  email: string;
  displayName?: string;
  lifecycleState:
    | 'invited_pending'
    | 'stopped_at_profile'
    | 'stopped_email_unverified'
    | 'stopped_at_plan_gate'
    | 'stopped_at_checkout';
  userId?: string | null;
}) =>
  bffRequest<{ok: true; email: string; message: string}>('/admin/signups/remind', {
    method: 'POST',
    body,
  });

export const resendSubscriptionReceipt = (paymentId: string) =>
  bffRequest<{ok: true; email: string; receiptNumber: string; message: string}>(
    `/admin/subscriptions/${paymentId}/resend-receipt`,
    {method: 'POST'},
  );

export const getMySubscriptionReceipts = () =>
  bffRequest<MySubscriptionReceipt[]>('/landlord/subscription/receipts');

/** Public active prepaid subscription plans (live DB pricing, unit limits, building limits). */
export const getPublicSubscriptionPlans = () => publicRequest<DynamicSubscriptionPlan[]>('/api/public/plans');

export interface SubscriptionPlanWritePayload {
  id?: string;
  label: string;
  badge?: string | null;
  audienceType: PlanAudienceType;
  description?: string;
  monthlyPriceKes: number;
  quarterlyPriceKes?: number | null;
  yearlyPriceKes?: number | null;
  maxListings: number | null;
  maxBuildings: number | null;
  extraUnitPriceKes?: number | null;
  maintenanceHub: boolean;
  caretakerAccess: boolean;
  agencyAccess: boolean;
  highlights: string[];
  sortOrder?: number;
  isActive: boolean;
}

export interface ListingForVerification {
  id: string;
  landlordId: string;
  title: string;
  unitNumber: string | null;
  location: string;
  type: 'residential' | 'commercial' | 'bnb';
  price: number;
  images: string[];
  contactPhone: string | null;
  listingVerifiedAt: string | null;
  createdAt: string;
  landlordName: string | null;
  landlordEmail: string | null;
  landlordPhone: string | null;
  description: string | null;
  amenities: string[];
  recurringCharges: {kind: string; description?: string; amount: number}[];
  building: {id: string; name: string; address: string | null; latitude: string | null; longitude: string | null} | null;
  meetsPhotoRule: boolean;
}

export const getListingsForVerification = (status: 'pending' | 'verified') =>
  bffRequest<ListingForVerification[]>(`/admin/listings/verification?status=${status}`);

export const setListingVerified = (id: string, verified: boolean) =>
  bffRequest<{id: string; listingVerifiedAt: string | null}>(`/admin/listings/${encodeURIComponent(id)}/verification`, {
    method: 'POST',
    body: {verified},
  });

export const getAdminSubscriptionPlans = () => bffRequest<DynamicSubscriptionPlan[]>('/admin/plans');

export const createAdminSubscriptionPlan = (body: SubscriptionPlanWritePayload) =>
  bffRequest<DynamicSubscriptionPlan>('/admin/plans', {method: 'POST', body});

export const updateAdminSubscriptionPlan = (id: string, body: Partial<Omit<SubscriptionPlanWritePayload, 'id'>>) =>
  bffRequest<DynamicSubscriptionPlan>(`/admin/plans/${encodeURIComponent(id)}`, {method: 'PATCH', body});

export const deleteAdminSubscriptionPlan = (id: string) =>
  bffRequest<{deleted: true}>(`/admin/plans/${encodeURIComponent(id)}`, {method: 'DELETE'});

export interface PublicContactPayload {
  role: string;
  topic: string;
  detail: string;
  urgency: string;
  preferredContact: 'Email' | 'Email & Phone call';
  name: string;
  email: string;
  phone?: string;
  note?: string;
}

export const submitPublicContact = async (body: PublicContactPayload) => {
  const response = await fetch(`${apiBaseUrl()}/api/public/contact`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(typeof payload.error === 'string' ? payload.error : 'Could not send your message. Please try again.');
  }
  return payload as {ok: true; ticketRef: string; supportEmail: string};
};

/* Billing engine ---------------------------------------------------------- */

export interface PaybillTransaction {
  id: string;
  landlordId: string;
  transId: string;
  transTime?: string | null;
  amount: number;
  billRefNumber?: string | null;
  msisdn?: string | null;
  payerName?: string | null;
  status: 'matched' | 'unmatched' | 'ignored';
  propertyId?: string | null;
  tenantRef?: string | null;
  allocations: Array<{invoiceId: string; applied: number}>;
  creditAmount: number;
  createdAt: string;
}

export interface MeterReading {
  id: string;
  propertyId: string;
  utility: 'water' | 'electricity';
  readingDate: string;
  previousReading: number;
  currentReading: number;
  units: number;
  ratePerUnit: number;
  amount: number;
  rentPaymentId?: string | null;
  createdAt: string;
}

export interface ReportsSummary {
  period: {from: string; to: string};
  totals: {billed: number; collected: number; collectionRate: number; arrears: number; expenses: number; net: number; units: number; occupancy: number};
  aging: Record<'current' | '1-30' | '31-60' | '61-90' | '90+', number>;
  arrears: Array<{invoiceId: string; propertyId: string; unit: string; tenant: string; dueDate: string; billed: number; paid: number; balance: number; daysOverdue: number; bucket: string}>;
  collections: Array<{month: string; billed: number; collected: number; outstanding: number; rate: number; invoices: number}>;
  statement: {rows: Array<{propertyId: string; owner: string; unit: string; billed: number; collected: number; expenses: number; net: number}>; unallocatedExpenses: number};
}

const accountQs = (accountIds?: string[], extra: Record<string, string> = {}) => {
  const params = new URLSearchParams(extra);
  if (accountIds !== undefined) params.set('accountIds', accountIds.join(','));
  const qs = params.toString();
  return qs ? `?${qs}` : '';
};

export const recordRentPayment = (invoiceId: string, body: {amount: number; method: 'cash' | 'bank' | 'mpesa'; reference?: string}) =>
  bffRequest<{allocations: Array<{invoiceId: string; applied: number; settles: boolean}>; credit: number}>(`/landlord/rent-payments/${invoiceId}/record-payment`, {method: 'POST', body});

export const addInvoiceCharge = (invoiceId: string, body: {kind: ChargeKind; description?: string; amount: number}) =>
  bffRequest<Record<string, unknown>>(`/landlord/rent-payments/${invoiceId}/charges`, {method: 'POST', body});

export const listMeterReadings = (accountIds?: string[]) => bffRequest<MeterReading[]>(`/landlord/meter-readings${accountQs(accountIds)}`);

export const submitMeterReadings = (
  readings: Array<{propertyId: string; utility: 'water' | 'electricity'; currentReading: number; previousReading?: number; ratePerUnit?: number; readingDate?: string}>,
) =>
  bffRequest<{results: Array<{propertyId: string; ok: boolean; error?: string; amount?: number; units?: number; invoiceId?: string | null}>}>('/landlord/meter-readings', {
    method: 'POST',
    body: {readings},
  });

export const listPaybillTransactions = (status?: 'matched' | 'unmatched' | 'ignored', accountIds?: string[]) =>
  bffRequest<PaybillTransaction[]>(`/landlord/paybill-transactions${accountQs(accountIds, status ? {status} : {})}`);

export const assignPaybillTransaction = (id: string, propertyId: string) =>
  bffRequest<{status: string}>(`/landlord/paybill-transactions/${id}/assign`, {method: 'POST', body: {propertyId}});

export const ignorePaybillTransaction = (id: string) => bffRequest<{status: string}>(`/landlord/paybill-transactions/${id}/ignore`, {method: 'POST'});

export const enablePaybillMatching = () => bffRequest<{enabled: boolean; shortcode: string}>('/landlord/paybill-matching/enable', {method: 'POST'});

export const updatePropertyBilling = (propertyId: string, body: {recurringCharges?: RecurringCharge[]; accountRef?: string | null}) =>
  bffRequest<Record<string, unknown>>(`/landlord/properties/${propertyId}/billing`, {method: 'PATCH', body});

export const updateBuildingBilling = (buildingId: string, waterRatePerUnit: number | null) =>
  bffRequest<Record<string, unknown>>(`/landlord/buildings/${buildingId}/billing`, {method: 'PATCH', body: {waterRatePerUnit}});

export const updateBillingSettings = (body: {lateFeeType?: 'none' | 'flat' | 'percent'; lateFeeValue?: number; lateFeeGraceDays?: number; smsNotificationsEnabled?: boolean}) =>
  bffRequest<{lateFeeType: 'none' | 'flat' | 'percent'; lateFeeValue: number; lateFeeGraceDays: number; smsNotificationsEnabled: boolean}>('/landlord/billing-settings', {method: 'PATCH', body});

export const getReportsSummary = (from: string, to: string, accountIds?: string[]) =>
  bffRequest<ReportsSummary>(`/landlord/reports/summary${accountQs(accountIds, {from, to})}`);

/** Downloads a CSV report through the authenticated BFF (works on web and in the apps). */
export const downloadReportCsv = async (kind: 'arrears' | 'collections' | 'statement' | 'rent-roll', from: string, to: string, accountIds?: string[]) => {
  const csv = await bffRequest<string>(`/landlord/reports/${kind}.csv${accountQs(accountIds, {from, to})}`);
  const url = URL.createObjectURL(new Blob([csv], {type: 'text/csv;charset=utf-8'}));
  const a = document.createElement('a');
  a.href = url;
  a.download = `myboma-${kind}-${from}-to-${to}.csv`;
  a.click();
  URL.revokeObjectURL(url);
};

/* Agencies, lease terms and statement import ------------------------------------ */

export interface OwnerStatementRow {
  landlordId: string;
  name: string;
  email: string;
  managementFeePercent: number;
  units: number;
  opening: number;
  billed: number;
  collected: number;
  commission: number;
  expenses: number;
  net: number;
  payouts: number;
  closing: number;
}

export interface OwnerPayout {
  id: string;
  landlordId: string;
  amount: number;
  paidOn: string;
  method: 'bank' | 'mpesa' | 'cash' | 'cheque';
  reference?: string | null;
  notes?: string | null;
  createdAt: string;
}

export const getOwnerStatements = (from: string, to: string, accountIds?: string[]) =>
  bffRequest<{from: string; to: string; rows: OwnerStatementRow[]; canRecordPayouts: boolean}>(`/landlord/owner-statements${accountQs(accountIds, {from, to})}`);

export const downloadOwnerStatementsCsv = async (from: string, to: string, accountIds?: string[]) => {
  const csv = await bffRequest<string>(`/landlord/owner-statements.csv${accountQs(accountIds, {from, to})}`);
  const url = URL.createObjectURL(new Blob([csv], {type: 'text/csv;charset=utf-8'}));
  const a = document.createElement('a');
  a.href = url;
  a.download = `myboma-owner-statements-${from}-to-${to}.csv`;
  a.click();
  URL.revokeObjectURL(url);
};

export const setManagementFee = (landlordId: string, percent: number) =>
  bffRequest<{landlordId: string; managementFeePercent: number}>(`/landlord/managed-landlords/${landlordId}/management-fee`, {method: 'PATCH', body: {percent}});

export const listOwnerPayouts = (landlordId?: string, accountIds?: string[]) =>
  bffRequest<OwnerPayout[]>(`/landlord/owner-payouts${accountQs(accountIds, landlordId ? {landlordId} : {})}`);

export const recordOwnerPayout = (body: {landlordId: string; amount: number; paidOn: string; method: OwnerPayout['method']; reference?: string; notes?: string}) =>
  bffRequest<OwnerPayout>('/landlord/owner-payouts', {method: 'POST', body});

export const deleteOwnerPayout = (id: string) => bffRequest<{deleted: boolean}>(`/landlord/owner-payouts/${id}`, {method: 'DELETE'});

export const updateLeaseTerms = (leaseId: string, body: {dueDay?: number; escalationPercent?: number; escalationIntervalMonths?: number; nextEscalationDate?: string | null}) =>
  bffRequest<Record<string, unknown>>(`/landlord/leases/${leaseId}/terms`, {method: 'PATCH', body});

export const importStatement = (source: 'mpesa_statement' | 'bank', rows: StatementRow[]) =>
  bffRequest<{imported: number; duplicates: number; matched: number; unmatched: number; amountApplied: number}>('/landlord/statement-import', {
    method: 'POST',
    body: {source, rows},
  });

/* Plan perks: arrears aging report (Pro and up) ---------------------------- */

export type ArrearsAgingBucket = 'current' | '1-30' | '31-60' | '61-90' | '90+';

export interface ArrearsAgingRow {
  propertyId: string;
  unit: string;
  tenant: string;
  buckets: Record<ArrearsAgingBucket, number>;
  total: number;
  invoices: number;
  oldestDaysOverdue: number;
}

export interface ArrearsAgingReport {
  asOf: string;
  buckets: ArrearsAgingBucket[];
  totals: Record<ArrearsAgingBucket, number> & {total: number};
  rows: ArrearsAgingRow[];
}

export const getArrearsAgingReport = (accountIds?: string[]) =>
  bffRequest<ArrearsAgingReport>(`/landlord/reports/arrears-aging${accountQs(accountIds, {})}`);

/* Agency portfolio and self-serve branding (agency accounts only) ----------------- */

export interface AgencyBrand {
  name: string;
  brandLogoUrl: string | null;
  brandPrimaryColor: string | null;
}

export interface AgencyPortfolioLandlord {
  uid: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  phone: string | null;
  /** The agency's own units, shown as their own card. */
  isAgency: boolean;
  managementFeePercent: number;
  units: number;
  occupied: number;
  tenants: number;
  billed: number;
  collected: number;
  commission: number;
  expenses: number;
  net: number;
  /** Still owed to the owner at the end of the month. */
  payable: number;
  arrears: number;
  openRepairs: number;
}

export interface AgencyPortfolio {
  month: string;
  from: string;
  to: string;
  agency: {uid: string; name: string; brand: AgencyBrand | null};
  totals: {
    landlords: number;
    units: number;
    occupied: number;
    occupancyPercent: number;
    collected: number;
    commission: number;
    arrears: number;
    openRepairs: number;
  };
  landlords: AgencyPortfolioLandlord[];
  /** Buildings (units grouped) and standalone units the agency manages, biggest first. */
  places?: AgencyPortfolioPlace[];
  /** Units per property type. */
  unitTypes?: Array<{type: string; units: number}>;
  /** Rent billed vs collected for the six months ending with `month`, oldest first. */
  trend?: Array<{month: string; billed: number; collected: number}>;
}

export interface AgencyPortfolioPlace {
  id: string;
  kind: 'building' | 'unit';
  name: string;
  location: string;
  landlordId: string;
  landlordName: string;
  isAgency: boolean;
  units: number;
  occupied: number;
  monthlyRent: number;
  arrears: number;
}

export interface AgencyLandlordDetail {
  month: string;
  from: string;
  to: string;
  landlord: {uid: string; name: string; email: string; phone: string | null; avatarUrl: string | null; isAgency: boolean; managementFeePercent: number};
  properties: Array<{id: string; unit: string; building: string | null; status: string; rent: number; tenant: string | null; arrears: number}>;
  tenants: Array<{leaseId: string; name: string; email: string; phone: string | null; unit: string; rent: number; startDate: string; arrears: number}>;
  statement: {
    opening: number;
    billed: number;
    collected: number;
    commission: number;
    expenses: number;
    net: number;
    payouts: number;
    closing: number;
    lines: Array<{propertyId: string; unit: string; billed: number; collected: number; feePercent: number; fee: number}>;
    expenseLines: Array<{id: string; date: string; description: string; category: string; unit: string | null; amount: number}>;
  };
}

export const getAgencyPortfolio = (month?: string) =>
  bffRequest<AgencyPortfolio>(`/admin/agency/portfolio${month ? `?month=${encodeURIComponent(month)}` : ''}`);

export const getAgencyLandlord = (landlordId: string, month?: string) =>
  bffRequest<AgencyLandlordDetail>(`/admin/agency/landlords/${landlordId}${month ? `?month=${encodeURIComponent(month)}` : ''}`);

export const getAgencyBranding = () =>
  bffRequest<{access: 'create' | 'update' | 'forbidden'; defaultName: string; brand: AgencyBrand | null}>('/admin/agency/branding');

export const updateAgencyBranding = (body: {name: string; brandLogoUrl: string | null; brandPrimaryColor: string | null}) =>
  bffRequest<{updated: boolean; platformId: string; brand: AgencyBrand}>('/admin/agency/branding', {method: 'PUT', body});
