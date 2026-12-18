import { useMemo, useState, useEffect, useRef, useCallback, lazy, Suspense } from 'react';
import { Capacitor } from '@capacitor/core';
import { authClient, clearStoredToken } from './lib/auth-client';
import { ApiError, getSession, completePasswordReset, bffRequest, setImpersonatedUser, setImpersonatedActAs, getPlatformBranding, updateMyProfile, acceptCoManagerInvite, getActingAs, getStayOwnAccount, setActingAs, setStayOwnAccount, restoreAccount, type CoManagedAccount } from './lib/api';
import { resolveDefaultCoManagerOwnerId, workspaceDisplayProfile } from '../../shared/coManagerScope';
import LandingPage from './components/LandingPage';
import AccountMenu from './components/AccountMenu';
import PublicNavbar from './components/PublicNavbar';
import Sidebar from './components/Sidebar';
import CommandPaletteLauncher from './components/CommandPaletteLauncher';
import Footer from './components/Footer';
import ImpersonationBanner from './components/ImpersonationBanner';
import AccountModeBanner from './components/AccountModeBanner';
import DemoGuard from './components/DemoGuard';
import AuthDialog from './components/auth/LazyAuthDialog';
import AppSignInScreen from './components/auth/AppSignInScreen';
import { appAuthUrl, hostRole } from './lib/siteHosts';

/** Which host this page is on: the website, the app, or both (localhost, native, white-label). */
const HOST_ROLE = hostRole();
import type { AuthIntent } from './components/auth/AuthDialog';
import { tenantConfig } from './config/tenant';

// Role dashboards and secondary routes are code-split so initial load stays fast and lean.
const LandlordDashboard = lazy(() => import('./components/LandlordDashboard'));
const TenantDashboard = lazy(() => import('./components/TenantDashboard'));
const CaretakerDashboard = lazy(() => import('./components/CaretakerDashboard'));
const HunterDashboard = lazy(() => import('./components/HunterDashboard'));
const AdminDashboard = lazy(() => import('./components/AdminDashboard'));
const SettingsPage = lazy(() => import('./components/SettingsPage'));
const AboutPage = lazy(() => import('./components/AboutPage'));
const ListingsPage = lazy(() => import('./components/ListingsPage'));
const ContactPage = lazy(() => import('./components/ContactPage'));
const PublicLegalPage = lazy(() => import('./components/PublicLegalPage'));
const InvitePage = lazy(() => import('./components/InvitePage'));
const ResetPasswordPage = lazy(() => import('./components/ResetPasswordPage'));
const OnboardingTour = lazy(() => import('./components/OnboardingTour'));
const LandlordSubscriptionGate = lazy(() => import('./components/LandlordSubscriptionGate'));

const DashboardFallback = () => (
  <div className="space-y-6 p-6 md:p-8" role="status" aria-live="polite" aria-label="Loading workspace">
    <div className="h-8 w-56 animate-pulse rounded-lg bg-[#1C2B33]/[0.07] dark:bg-white/[0.07]" />
    <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="h-28 animate-pulse rounded-xl bg-white shadow-2xs dark:bg-[#1A1D21]" />
      ))}
    </div>
    <div className="grid gap-4 lg:grid-cols-[1.6fr_1fr]">
      <div className="h-64 animate-pulse rounded-xl bg-white shadow-2xs dark:bg-[#1A1D21]" />
      <div className="h-64 animate-pulse rounded-xl bg-white shadow-2xs dark:bg-[#1A1D21]" />
    </div>
  </div>
);

import { logAudit } from './lib/audit';
import { RefreshCw, Settings, TriangleAlert } from 'lucide-react';
import { MobileTabBar } from './components/MobileNav';
import MobileMenuPage, { type MobileMenuSection } from './components/MobileMenuPage';
import MobileBackBar, { goBack } from './components/MobileBackBar';
import { Toaster, toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { initializeOneSignal, promptForPush, showBrowserPushNotification, syncOneSignalIdentity } from './lib/oneSignal';
import { resolveMediaUrl } from './lib/fileUrl';
import { applyWhitelabelTheme, resetWhitelabelTheme } from './lib/whitelabel';
import { shouldShowOnboarding } from './components/onboardingVersion';
import type { PlatformBranding } from '../../shared/whitelabel';
import { isLandlordSubscriptionActive } from '../../shared/landlordSubscription';
import { resolveAppScreen } from '../../shared/accountLifecycle';
import { useInAppLinks, usePathname } from './lib/navigation';
import { queryClient, clearQueryCache } from './lib/queryClient';
import { queryKeys, useSessionProfile, useUnreadCount } from './lib/queries';
export type UserRole = 'landlord' | 'tenant' | 'hunter' | 'admin' | 'caretaker';

export { promptForPush } from './lib/oneSignal';

export interface UserProfile {
  uid: string;
  platformId?: string;
  email: string;
  displayName: string;
  role: UserRole;
  isAdmin?: boolean;
  isSuperAdmin?: boolean;
  phone?: string;
  address?: string;
  avatarUrl?: string;
  bankName?: string;
  bankAccountNumber?: string;
  bankAccountName?: string;
  rentPayoutMethod?: 'cash' | 'mpesa' | 'bank';
  cashPayoutNotes?: string;
  mpesaSettlementPhone?: string | null;
  mpesaAccountType?: 'phone' | 'paybill' | 'till' | null;
  mpesaPaybillNumber?: string | null;
  mpesaPaybillAccount?: string | null;
  mpesaTillNumber?: string | null;
  rentOnlineCheckoutEnabled?: boolean;
  subscriptionPlan?: 'monthly' | 'quarterly' | 'yearly';
  subscriptionStatus?: string;
  subscriptionExpiresAt?: string;
  /** Units bought on top of the plan limit. */
  extraUnits?: number;
  /** Super Admin: never pays; custom limits (null = plan default, 0 = unlimited). */
  complimentary?: boolean;
  /** Super admin free trial: the plan is free until this moment, then the account pauses. */
  trialEndsAt?: string | null;
  customUnitLimit?: number | null;
  customBuildingLimit?: number | null;
  /** The shared read-only demo account. */
  isDemo?: boolean;
  createdAt: string;
  mustChangePassword?: boolean;
  status?: string;
  termsAcceptedAt?: string;
  termsVersion?: string;
  privacyVersion?: string;
  onboardingTourVersion?: string | null;
  lateFeeType?: 'none' | 'flat' | 'percent';
  lateFeeValue?: number | string;
  lateFeeGraceDays?: number;
  smsNotificationsEnabled?: boolean;
}

const VALID_ROLES: UserRole[] = ['landlord', 'tenant', 'hunter', 'admin', 'caretaker'];

const normalizeRole = (role?: string | null): UserRole => (
  VALID_ROLES.includes(role as UserRole) ? role as UserRole : 'hunter'
);

const normalizeProfile = (data: any): UserProfile => {
  const email = (data.email || '').toLowerCase();
  const isSuperAdmin = Boolean(data.isSuperAdmin);

  return {
    ...data,
    email,
    displayName: data.displayName || (isSuperAdmin ? 'Super Admin' : 'User'),
    role: isSuperAdmin ? 'admin' : normalizeRole(data.role),
    isAdmin: Boolean(data.isAdmin) || isSuperAdmin,
    isSuperAdmin,
    createdAt: data.createdAt || new Date().toISOString(),
    mustChangePassword: Boolean(data.mustChangePassword),
  } as UserProfile;
};

const SESSION_HINT_KEY = 'myboma_signed_in';

export default function App() {
  const sessionState = authClient.useSession() as {
    data: {user: {id: string; email: string; name?: string}} | null;
    isPending: boolean;
  };
  const user = sessionState.data?.user ?? null;
  const sessionPending = sessionState.isPending;
  const pathname = usePathname();
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  // Logged-out visitors see the landing page immediately; only a browser that was signed in
  // last time waits for the session check before rendering.
  const [hadSession] = useState(() => {
    try { return localStorage.getItem(SESSION_HINT_KEY) === '1'; } catch { return false; }
  });
  const [isAuthOpen, setIsAuthOpen] = useState(false);
  const [publicAuthIntent, setPublicAuthIntent] = useState<AuthIntent>({ mode: 'signin' });
  const [activeView, setActiveView] = useState<UserRole | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Set when the signed-in account was deleted by its owner and is waiting out its archive window. */
  const [pendingDeletionAt, setPendingDeletionAt] = useState<string | null>(null);
  const [restoringAccount, setRestoringAccount] = useState(false);
  const [impersonatedProfile, setImpersonatedProfile] = useState<UserProfile | null>(null);
  const [impersonatedCoManagedAccounts, setImpersonatedCoManagedAccounts] = useState<
    Array<CoManagedAccount & { ownerProfile?: Record<string, any> | null }>
  >([]);
  const [impersonatedActAsOwnerId, setImpersonatedActAsOwnerId] = useState<string | null>(null);
  const [showOnboarding, setShowOnboarding] = useState(false);
  // Lifted tab state — shared between Sidebar and the active dashboard
  const [activeTab, setActiveTab] = useState<string>('');
  // Super-admin multi-account filter shared across gated AdminDashboard + LandlordDashboard pages
  const [superAdminAccountIds, setSuperAdminAccountIds] = useState<string[]>([]);
  // Active whitelabel branding (Super Admin configured per client platform)
  const [activeBrand, setActiveBrand] = useState<PlatformBranding | null>(null);
  // Strict account-link guard: when an email opens `/?account=<email>` while another account is
  // signed in, block any dashboard render until the mismatched session is cleanly signed out.
  const [switchingAccountEmail, setSwitchingAccountEmail] = useState<string | null>(null);

  useEffect(() => {
    setSuperAdminAccountIds([]);
  }, [user?.id]);

  // Strict account-scoped email link handler (`/?account=<email>&tab=<tab>`)
  useEffect(() => {
    if (sessionPending) return;
    const params = new URLSearchParams(window.location.search);
    const requestedAccount = params.get('account')?.trim().toLowerCase() || '';
    const requestedTab = params.get('tab')?.trim() || '';
    if (!requestedAccount) return;

    const cleanAccountParams = () => {
      const url = new URL(window.location.href);
      url.searchParams.delete('account');
      url.searchParams.delete('tab');
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    };

    const currentEmail = (user?.email || '').trim().toLowerCase();

    if (user && currentEmail && currentEmail !== requestedAccount) {
      // Different user currently logged in — NEVER show their dashboard or data.
      setSwitchingAccountEmail(requestedAccount);
      try {
        if (requestedTab) sessionStorage.setItem(`myboma_target_tab_${requestedAccount}`, requestedTab);
      } catch {
        /* ignore */
      }
      cleanAccountParams();
      clearQueryCache();
      clearStoredToken();
      resetWhitelabelTheme();
      setActiveBrand(null);
      setProfile(null);
      setImpersonatedUser(null);
      setImpersonatedProfile(null);
      void authClient
        .signOut({})
        .catch(() => undefined)
        .finally(() => {
          setSwitchingAccountEmail(null);
          setPublicAuthIntent({
            mode: 'signin',
            emailHint: requestedAccount,
            notice: `You opened a link for ${requestedAccount}. Sign in with that account to continue.`,
          });
          setIsAuthOpen(true);
        });
      return;
    }

    if (!user) {
      try {
        if (requestedTab) sessionStorage.setItem(`myboma_target_tab_${requestedAccount}`, requestedTab);
      } catch {
        /* ignore */
      }
      cleanAccountParams();
      setPublicAuthIntent({
        mode: 'signin',
        emailHint: requestedAccount,
        notice: `Sign in as ${requestedAccount} to open your account.`,
      });
      setIsAuthOpen(true);
      return;
    }

    // Matching signed-in account: jump straight to the requested tab and strip URL params.
    if (requestedTab) setActiveTab(requestedTab);
    cleanAccountParams();
  }, [sessionPending, user?.id, user?.email]);

  useEffect(() => {
    // Patch history.replaceState to dispatch a custom event
    const originalReplaceState = history.replaceState;
    history.replaceState = function(...args) {
      originalReplaceState.apply(this, args as any);
      window.dispatchEvent(new Event('urlchange'));
    };
  }, []);

  const brandPlatformId = (impersonatedProfile ?? profile)?.platformId ?? null;
  // Bumped when an agency saves its branding, so the sidebar logo and name refresh at once.
  const [brandVersion, setBrandVersion] = useState(0);
  useEffect(() => {
    const onBrandingUpdated = () => setBrandVersion((v) => v + 1);
    window.addEventListener('myboma:branding-updated', onBrandingUpdated);
    return () => window.removeEventListener('myboma:branding-updated', onBrandingUpdated);
  }, []);
  useEffect(() => {
    if (!user || !brandPlatformId) {
      setActiveBrand(null);
      resetWhitelabelTheme();
      return;
    }
    let cancelled = false;
    getPlatformBranding(brandPlatformId)
      .then((data) => {
        if (cancelled) return;
        setActiveBrand(data);
        applyWhitelabelTheme(data);
      })
      .catch(() => {
        if (!cancelled) {
          setActiveBrand(null);
          resetWhitelabelTheme();
        }
      });
    return () => {
      cancelled = true;
    };
  }, [user?.id, brandPlatformId, brandVersion]);

  // Forced password reset state
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [resetLoading, setResetLoading] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  const handlePasswordReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setResetError(null);

    if (newPassword.length < 8) {
      setResetError("Password must be at least 8 characters long.");
      return;
    }

    if (newPassword !== confirmPassword) {
      setResetError("Passwords do not match.");
      return;
    }

    if (!profile) return;

    setResetLoading(true);
    try {
      // Sets the new password and clears mustChangePassword server-side, atomically.
      await completePasswordReset(newPassword);

      logAudit('PROFILE_UPDATE', 'user', user?.id ?? profile.uid, { action: 'forced_password_reset' });

      setProfile(prev => prev ? { ...prev, mustChangePassword: false } : null);
      
      // Clean up inputs
      setNewPassword('');
      setConfirmPassword('');
    } catch (err: any) {
      console.error("Forced password reset failed:", err);
      setResetError(err.message || "An unexpected error occurred. Please try again.");
    } finally {
      setResetLoading(false);
    }
  };

  const handleImpersonate = (target: UserProfile) => {
    if (!profile?.isSuperAdmin) {
      console.warn("Unauthorized impersonation attempt");
      return;
    }
    // Dashboards now really load the target's data (server honours X-Impersonate-User for
    // super admins, read-only); clear cached Superadmin queries first and audit server-side.
    clearQueryCache();
    setImpersonatedUser(target.uid);
    setImpersonatedActAs(null);
    setImpersonatedProfile(target);
    setImpersonatedCoManagedAccounts([]);
    setImpersonatedActAsOwnerId(null);
    void bffRequest<{
      ok: boolean;
      hasOwnPortfolio?: boolean;
      coManagedAccounts?: Array<CoManagedAccount & { ownerProfile?: Record<string, any> | null }>;
    }>(`/admin/impersonation/${target.uid}`, { method: 'POST' })
      .then((res) => {
        const accounts = res?.coManagedAccounts ?? [];
        setImpersonatedCoManagedAccounts(accounts);
        const targetPaywallPending = Boolean(
          !target.isSuperAdmin &&
            !target.isAdmin &&
            (target.role === 'landlord' || target.role === 'admin') &&
            !isLandlordSubscriptionActive(target),
        );
        const defaultOwnerId = resolveDefaultCoManagerOwnerId({
          role: target.role,
          isPaywallPending: targetPaywallPending,
          hasOwnPortfolio: Boolean(res?.hasOwnPortfolio),
          actingAs: null,
          stayedInOwnAccount: false,
          impersonating: false,
          coManagedAccounts: accounts,
        });
        if (defaultOwnerId) {
          setImpersonatedActAs(defaultOwnerId);
          setImpersonatedActAsOwnerId(defaultOwnerId);
          clearQueryCache();
          setActiveTab('dashboard');
        }
      })
      .catch(() => undefined);
  };

  const handleSwitchImpersonatedWorkspace = (ownerId: string | null) => {
    setImpersonatedActAs(ownerId);
    setImpersonatedActAsOwnerId(ownerId);
    clearQueryCache();
    setActiveTab('dashboard');
  };

  const handleExitImpersonation = () => {
    if (impersonatedProfile) {
      logAudit('ADMIN_IMPERSONATE_END', 'user', impersonatedProfile.uid, { targetEmail: impersonatedProfile.email });
    }
    clearQueryCache();
    setImpersonatedUser(null);
    setImpersonatedActAs(null);
    setImpersonatedProfile(null);
    setImpersonatedCoManagedAccounts([]);
    setImpersonatedActAsOwnerId(null);
  };

  const userRef = useRef(user);
  const profileRef = useRef(profile);

  useEffect(() => {
    userRef.current = user;
    profileRef.current = profile;
  }, [user, profile]);

  // Loads (or reloads) the app profile for the current session via the BFF's
  // /session endpoint, which returns req.profile (see app.ts requireAuth).
  useEffect(() => {
    let isMounted = true;

    // Safety timeout: if auth doesn't resolve in 8 seconds, stop loading
    const safetyTimeout = setTimeout(() => {
      if (isMounted && loading) {
        console.warn('App: Auth check timed out (8s)');
        setLoading(false);
      }
    }, 8000);

    const loadProfile = async (retryCount = 0): Promise<void> => {
      try {
        // Seeds the shared session query, so the polling query below doesn't refetch it.
        const { profile: profileData } = await queryClient.fetchQuery({
          queryKey: queryKeys.session(user!.id, getActingAs()),
          queryFn: getSession,
        });
        if (!isMounted) return;
        const p = normalizeProfile(profileData);
        setProfile(p);
        if (!activeView) setActiveView(p.role);
        try {
          const emailKey = `myboma_target_tab_${p.email.toLowerCase()}`;
          const targetTab = sessionStorage.getItem(emailKey);
          if (targetTab) {
            sessionStorage.removeItem(emailKey);
            setActiveTab(targetTab);
          }
        } catch {
          /* ignore */
        }
        if (
          !getActingAs() && shouldShowOnboarding(p.role, {
            uid: p.uid,
            isSuperAdmin: p.isSuperAdmin,
            isAdmin: p.isAdmin,
            onboardingTourVersion: p.onboardingTourVersion,
          })
        ) {
          setShowOnboarding(true);
        }
        setError(null);
      } catch (err: any) {
        console.error('App: Profile handling error:', err);
        if (!isMounted) return;
        if (err instanceof ApiError && err.code === 'account_pending_deletion') {
          setPendingDeletionAt(String(err.payload.deletionScheduledFor ?? ''));
          setError(err.message);
          return;
        }
        if (retryCount < 1) {
          await loadProfile(retryCount + 1);
          return;
        }
        setError(err.message || 'Failed to load profile');
      }
    };

    if (sessionPending) return () => { isMounted = false; };

    try {
      if (user) localStorage.setItem(SESSION_HINT_KEY, '1');
      else localStorage.removeItem(SESSION_HINT_KEY);
    } catch { /* storage unavailable */ }

    if (user) {
      // A reload returns to the page you were on; a fresh launch opens your chosen start page.
      let lastTab: string | null = null;
      try { lastTab = sessionStorage.getItem(`myboma_last_tab_${user.id}`); } catch { /* storage unavailable */ }
      const pref = lastTab ?? localStorage.getItem(`myboma_default_page_${user.id}`);
      if (pref) setActiveTab(pref);
      initializeOneSignal().then(async () => {
        await syncOneSignalIdentity(user.id);
        await promptForPush();
      }).catch(() => undefined);
      loadProfile().finally(() => {
        if (isMounted) {
          setLoading(false);
          clearTimeout(safetyTimeout);
        }
      });
    } else {
      setProfile(null);
      setActiveView(null);
      setError(null);
      setPendingDeletionAt(null);
      // Signed out (by any path): drop every cached query so nothing leaks to the next user.
      clearQueryCache();
      syncOneSignalIdentity(null).catch(() => undefined);
      setLoading(false);
      clearTimeout(safetyTimeout);
    }

    return () => {
      isMounted = false;
      clearTimeout(safetyTimeout);
    };
  }, [user?.id, sessionPending]);

  // Polls for profile changes (role/subscription updates made elsewhere, e.g. by an
  // admin) — replaces the old Supabase Realtime `profile-changes-*` channel.
  const { data: sessionData } = useSessionProfile(user?.id);
  /** Set while this person works in a landlord's account as their co-manager. */
  const coManager = sessionData?.coManager ?? null;
  const coManagedAccounts = sessionData?.coManagedAccounts ?? [];
  const pendingCoManagerInvites = sessionData?.pendingCoManagerInvites ?? [];
  const hasOwnPortfolio = Boolean(sessionData?.hasOwnPortfolio);

  // Co-manager invitation links (/?co_manager_invite=<token>): accept once signed in with the
  // invited email, then open the owner's workspace. Stored in both sessionStorage and
  // localStorage so verifying an email in a new browser tab does not lose the invite token.
  useEffect(() => {
    if (sessionPending) return;
    const INVITE_KEY = 'myboma_co_manager_invite';
    const url = new URL(window.location.href);
    const fromUrl = url.searchParams.get('co_manager_invite');
    // Set by the server when the invited email has no MyBoma login yet.
    const inviteEmail = url.searchParams.get('invite_email');
    const isNewAccount = url.searchParams.get('new_account') === '1';
    if (fromUrl) {
      for (const key of ['co_manager_invite', 'invite_email', 'new_account']) url.searchParams.delete(key);
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
      try { window.sessionStorage.setItem(INVITE_KEY, fromUrl); } catch { /* storage unavailable */ }
      try { window.localStorage.setItem(INVITE_KEY, fromUrl); } catch { /* storage unavailable */ }
    }
    let token = fromUrl;
    if (!token) {
      try { token = window.sessionStorage.getItem(INVITE_KEY) || window.localStorage.getItem(INVITE_KEY); } catch { token = null; }
    }
    if (!token) return;
    if (!user) {
      if (fromUrl) {
        // New team members create a plain login (no plan to pay for); they then work in the
        // owner's workspace. People with an account just sign in.
        setPublicAuthIntent(
          isNewAccount
            ? {
                mode: 'signup',
                role: 'hunter',
                emailHint: inviteEmail ?? undefined,
                notice: 'Create your free login to join the team. Use the email address the invitation was sent to.',
              }
            : {
                mode: 'signin',
                emailHint: inviteEmail ?? undefined,
                notice: 'Sign in with the email address the invitation was sent to, to join the team.',
              },
        );
        setIsAuthOpen(true);
      }
      return;
    }
    try { window.sessionStorage.removeItem(INVITE_KEY); } catch { /* storage unavailable */ }
    try { window.localStorage.removeItem(INVITE_KEY); } catch { /* storage unavailable */ }
    acceptCoManagerInvite(token)
      .then((result) => {
        toast.success(
          result.access === 'staff' ? `Welcome to ${result.ownerName}'s team.` : `You can now manage ${result.ownerName}'s account.`,
        );
        setStayOwnAccount(false);
        setActingAs(result.ownerId);
        window.location.assign('/');
      })
      .catch((error: Error) => toast.error(error.message));
  }, [sessionPending, user?.id]);
  useEffect(() => {
    if (!sessionData) return;
    const p = normalizeProfile(sessionData.profile);
    setProfile(p);
    setActiveView(prev => (!p.isAdmin ? p.role : prev || p.role));
  }, [sessionData]);

  // Live push bridge: whenever unread notifications increase while signed in, fire a
  // native browser push notification (when permitted) and an in-app toast alert.
  const isPaywallPending = Boolean(
    user &&
      profile &&
      !impersonatedProfile &&
      !profile.isSuperAdmin &&
      !profile.isAdmin &&
      (profile.role === 'landlord' || profile.role === 'admin') &&
      !isLandlordSubscriptionActive(profile),
  );

  // Co-managers without their own portfolio (or on hunter / paywall) automatically land in
  // the main landlord's workspace so they immediately see the shared properties.
  const autoEnteringCoManagerRef = useRef(false);
  useEffect(() => {
    if (autoEnteringCoManagerRef.current || !user || !profile || !sessionData || coManager) return;
    const targetOwnerId = resolveDefaultCoManagerOwnerId({
      role: profile.role,
      isPaywallPending,
      hasOwnPortfolio,
      actingAs: getActingAs(),
      stayedInOwnAccount: getStayOwnAccount(),
      impersonating: Boolean(impersonatedProfile),
      coManagedAccounts,
    });
    if (!targetOwnerId) return;
    autoEnteringCoManagerRef.current = true;
    setActingAs(targetOwnerId);
    window.location.assign('/');
  }, [user, profile, sessionData, coManager, isPaywallPending, hasOwnPortfolio, impersonatedProfile, coManagedAccounts]);
  const { data: liveUnreadCount } = useUnreadCount(user && profile && !isPaywallPending ? profile.email : undefined);
  const prevUnreadRef = useRef<number | null>(null);
  useEffect(() => {
    prevUnreadRef.current = null;
  }, [profile?.email]);
  useEffect(() => {
    if (typeof liveUnreadCount !== 'number') return;
    if (prevUnreadRef.current !== null && liveUnreadCount > prevUnreadRef.current) {
      const diff = liveUnreadCount - prevUnreadRef.current;
      const title = diff === 1 ? 'New MyBoma notification' : `${diff} new MyBoma notifications`;
      const body = 'Open Notifications to read your rent reminder or update.';
      showBrowserPushNotification(title, body);
      toast.info(title, { description: body });
    }
    prevUnreadRef.current = liveUnreadCount;
  }, [liveUnreadCount]);

  const refreshProfile = useCallback(async () => {
    if (!user?.id) return;
    const { profile: profileData } = await getSession();
    setProfile(normalizeProfile(profileData));
  }, [user?.id]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    let handledPaymentReturn = false;
    const subscriptionPayment = params.get('subscription_payment');
    const rentPayment = params.get('rent_payment');
    const pesapalPayment = params.get('pesapal_payment');

    const isSubscriptionPending =
      subscriptionPayment === 'success' ||
      subscriptionPayment === 'processing' ||
      pesapalPayment === 'processing';

    if (isSubscriptionPending) {
      const currentUserId = user?.id;
      if (currentUserId) {
        const baselinePlan = profileRef.current?.subscriptionPlan ?? null;
        const baselineExpiry = profileRef.current?.subscriptionExpiresAt ?? null;
        const wasAlreadyActive =
          profileRef.current?.subscriptionStatus === 'active' && Boolean(baselineExpiry);
        if (subscriptionPayment === 'success') {
          toast.success('Payment received. Activating your subscription…');
        } else {
          toast('Payment is processing. Your account will update automatically once confirmed.');
        }
        handledPaymentReturn = true;
        
        // Poll for profile update because IPN might be slightly delayed; for plan upgrades,
        // wait until plan or expiry actually advances instead of short-circuiting on poll #1.
        let attempts = 0;
        const poll = setInterval(async () => {
          attempts++;
          const { profile: data } = await getSession().catch(() => ({ profile: null as any }));

          const isActive = data?.subscriptionStatus === 'active' && Boolean(data?.subscriptionExpiresAt);
          const upgraded =
            !wasAlreadyActive
              ? isActive
              : Boolean(
                  data?.subscriptionPlan !== baselinePlan ||
                    String(data?.subscriptionExpiresAt || '') !== String(baselineExpiry || ''),
                );
          
          if (upgraded || attempts > 30) {
            clearInterval(poll);
            await refreshProfile();
            
            if (upgraded) {
              toast.success('Subscription active! Welcome back.');
            } else if (attempts > 30) {
              toast.info('Payment confirmation is taking a moment. Refresh if your plan has not updated yet.');
            }
            
            // Clear URL only after we have confirmed activation or timed out
            window.history.replaceState({}, '', window.location.pathname);
            window.dispatchEvent(new Event('urlchange'));
          }
        }, 2000);

        // Cleanup interval if component unmounts or effect re-runs
        return () => clearInterval(poll);
      }
    } else if (subscriptionPayment === 'cancelled') {
      toast.error('Subscription payment was cancelled or not completed.');
      handledPaymentReturn = true;
    }

    if (rentPayment === 'success') {
      toast.success('Rent payment received. Your receipt will appear shortly.');
      handledPaymentReturn = true;
    } else if (rentPayment === 'processing') {
      toast('Rent payment is processing. Your receipt will appear after confirmation.');
      handledPaymentReturn = true;
    } else if (rentPayment === 'cancelled') {
      toast.error('Rent payment was cancelled or not completed.');
      handledPaymentReturn = true;
    }

    // For non-polling cases, clear immediately. For polling, it's handled inside the interval.
    if (handledPaymentReturn && !isSubscriptionPending) {
      window.history.replaceState({}, '', window.location.pathname);
      window.dispatchEvent(new Event('urlchange'));
    }
  }, [user?.id, refreshProfile]);

  const isNative = Capacitor.isNativePlatform();
  const activeImpersonatedCoManaged = impersonatedProfile && impersonatedActAsOwnerId
    ? impersonatedCoManagedAccounts.find((a) => a.ownerId === impersonatedActAsOwnerId) ?? null
    : null;
  const effectiveImpersonatedProfile = impersonatedProfile
    ? activeImpersonatedCoManaged
      ? normalizeProfile(
          activeImpersonatedCoManaged.ownerProfile ?? {
            ...impersonatedProfile,
            uid: activeImpersonatedCoManaged.ownerId,
            email: activeImpersonatedCoManaged.email,
            displayName: activeImpersonatedCoManaged.displayName || activeImpersonatedCoManaged.email,
            role: activeImpersonatedCoManaged.role,
          },
        )
      : impersonatedProfile
    : null;
  const portfolio = effectiveImpersonatedProfile ?? profile;
  const member = impersonatedProfile
    ? (activeImpersonatedCoManaged ? impersonatedProfile : null)
    : coManager;
  const activeProfile = useMemo(
    () => portfolio && workspaceDisplayProfile(portfolio, member),
    [portfolio, member],
  );
  const canEditRentDestination = !impersonatedProfile && coManager?.canEditRentDestination === true;
  const currentRole: UserRole = normalizeRole(
    effectiveImpersonatedProfile
      ? effectiveImpersonatedProfile.role
      : (activeView || profile?.role || 'hunter')
  );
  const isAgencyManagerProfile = Boolean(
    activeProfile && activeProfile.role === 'admin' && !activeProfile.isAdmin && !activeProfile.isSuperAdmin,
  );
  // Each in-app page change becomes a history entry, so the browser and Android back
  // buttons return to the previous page instead of leaving the app. The first page of a
  // session replaces the current entry; `mbDepth` counts the pages pushed on top of it.
  const signedIn = Boolean(activeProfile);
  const mainScrollRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!signedIn) return;
    const state = window.history.state;
    if (typeof state?.mbTab !== 'string') {
      window.history.replaceState({ ...state, mbTab: activeTab, mbDepth: 0 }, '');
    } else if (state.mbTab !== activeTab) {
      window.history.pushState({ mbTab: activeTab, mbDepth: (state.mbDepth || 0) + 1 }, '');
    }
    mainScrollRef.current?.scrollTo({ top: 0 });
    try {
      if (user && !impersonatedProfile) sessionStorage.setItem(`myboma_last_tab_${user.id}`, activeTab);
    } catch { /* storage unavailable */ }
  }, [activeTab, signedIn, user?.id, impersonatedProfile]);
  useEffect(() => {
    if (!signedIn) return;
    const onPopState = (event: PopStateEvent) => {
      if (typeof event.state?.mbTab === 'string') setActiveTab(event.state.mbTab);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [signedIn]);

  // A super admin's free trial that has run out: the upgrade screen says so.
  const trialEndedAt =
    activeProfile?.trialEndsAt && new Date(activeProfile.trialEndsAt).getTime() <= Date.now() ? activeProfile.trialEndsAt : null;
  const landlordNeedsSubscription = Boolean(
    activeProfile &&
      !impersonatedProfile &&
      !activeProfile.isSuperAdmin &&
      !activeProfile.isAdmin &&
      (currentRole === 'landlord' || isAgencyManagerProfile) &&
      !isLandlordSubscriptionActive(activeProfile),
  );

  // Explicit top-level screen state machine (shared/accountLifecycle.ts) — replaces
  // implicit overlapping boolean branches across boot, public routes, paywall, and workspace.
  // The website host (myboma.org) is always the public site: signing in happens on the app host,
  // so a leftover session cookie there never opens a workspace (lib/siteHosts.ts).
  const isSiteHost = HOST_ROLE === 'site';
  const resolvedScreen = resolveAppScreen({
    pathname,
    loading: isSiteHost ? false : loading,
    sessionPending,
    hadSession: isSiteHost ? false : hadSession,
    hasAuthUser: isSiteHost ? false : Boolean(user),
    hasProfile: Boolean(profile),
    hasProfileError: Boolean(error),
    isImpersonating: Boolean(impersonatedProfile),
    mustChangePassword: Boolean(profile?.mustChangePassword),
    landlordNeedsSubscription,
  });
  // Logged-out visitors to the homepage see it straight away; someone who was signed in gets
  // the loading screen instead, so a reload never flashes the public homepage.
  const screen =
    resolvedScreen === 'boot_loading' && pathname === '/' && !hadSession && !user ? 'public_page' : resolvedScreen;

  // On the website every sign-in / sign-up button opens the app host instead of a dialog here.
  useEffect(() => {
    if (isSiteHost && isAuthOpen) window.location.assign(appAuthUrl(publicAuthIntent));
  }, [isSiteHost, isAuthOpen, publicAuthIntent]);
  useInAppLinks(screen === 'public_page' || screen === 'contact_page' || screen === 'invite_page');
  const onPublicScreen = screen === 'public_page' || screen === 'contact_page';
  // Fetch the other public pages' code while idle so switching between them never waits.
  useEffect(() => {
    if (!onPublicScreen) return;
    const prefetch = () => {
      void import('./components/AboutPage');
      void import('./components/ContactPage');
      void import('./components/ListingsPage');
      void import('./components/PublicLegalPage');
    };
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(prefetch, { timeout: 4000 });
      return () => window.cancelIdleCallback(id);
    }
    const timer = setTimeout(prefetch, 2500);
    return () => clearTimeout(timer);
  }, [onPublicScreen]);

  const mobileMenuSections: MobileMenuSection[] =
    currentRole === 'admin' && isAgencyManagerProfile
      ? [
          {
            title: 'Agency',
            items: [
              { id: 'statements', label: 'Owner statements', description: 'Monthly statements to send owners' },
              { id: 'branding', label: 'Branding', description: 'Your logo, name and colour' },
            ],
          },
          {
            title: 'People',
            items: [
              { id: 'tenants', label: 'Tenants', description: 'Leases and tenant records' },
              { id: 'registered', label: 'Users', description: 'Everyone in your agency' },
              { id: 'pending', label: 'Pending invites', description: 'Invitations not accepted yet' },
              { id: 'caretakers', label: 'Caretakers & reports', description: 'Site staff and their reports' },
            ],
          },
          {
            title: 'Operations',
            items: [
              { id: 'maintenance', label: 'Maintenance', description: 'Repair requests' },
              { id: 'automations', label: 'Notifications', description: 'Alerts and reminders' },
            ],
          },
        ]
      : currentRole === 'admin'
      ? [
          {
            title: 'Rent & operations',
            items: [
              { id: 'finances', label: 'Rent & payments', description: 'Invoices, receipts and collections' },
              { id: 'tenants', label: 'Tenants', description: 'Leases and tenant records' },
              { id: 'caretakers', label: 'Caretakers & reports', description: 'Site staff and their reports' },
              { id: 'maintenance', label: 'Maintenance', description: 'Repair requests' },
              { id: 'automations', label: 'Notifications', description: 'Alerts and reminders' },
            ],
          },
          ...(profile?.isSuperAdmin
            ? [
                {
                  title: 'Platform governance',
                  items: [
                    { id: 'verification', label: 'Listing verification', description: 'New listings to check' },
                    { id: 'revenue', label: 'Revenue & accounts', description: 'Subscriptions and earnings' },
                    { id: 'plans', label: 'Plans & pricing', description: 'Subscription plans' },
                    { id: 'platforms', label: 'Platforms', description: 'White-label clients' },
                    { id: 'audit', label: 'Activity log', description: 'Security and audit trail' },
                  ],
                },
              ]
            : []),
        ]
      : currentRole === 'landlord'
        ? [
            {
              title: 'People',
              items: [
                { id: 'caretakers', label: 'Caretakers & reports', description: 'Site staff and their reports' },
                { id: 'pending', label: 'Pending invites', description: 'Invitations not accepted yet' },
              ],
            },
            {
              title: 'Finance & operations',
              items: [
                { id: 'maintenance', label: 'Maintenance', description: 'Repair requests from tenants' },
                { id: 'automations', label: 'Notifications', description: 'Alerts and rent reminders' },
              ],
            },
          ]
        : currentRole === 'caretaker'
          ? [{ title: 'Updates', items: [{ id: 'automations', label: 'Alerts', description: 'Notices and reminders' }] }]
          : currentRole === 'hunter'
            ? [
                {
                  title: 'Your homes',
                  items: [
                    { id: 'saved', label: 'Saved homes', description: 'Homes you saved for later' },
                    { id: 'liked', label: 'Liked homes', description: 'Homes you liked' },
                  ],
                },
              ]
            : [];

  // Phone bottom tabs per role. Any other page is opened from the Menu (or a dashboard
  // shortcut) and gets a back bar on phones.
  const mobileTabs: { id: string; label: string }[] =
    currentRole === 'admin' && isAgencyManagerProfile
      ? [
          { id: 'dashboard', label: 'Home' },
          { id: 'landlords', label: 'Landlords' },
          { id: 'finances', label: 'Payments' },
          { id: 'properties', label: 'Properties' },
        ]
      : currentRole === 'admin'
      ? [
          { id: 'dashboard', label: 'Home' },
          { id: 'registered', label: 'Users' },
          { id: 'pending', label: 'Pending' },
          { id: 'properties', label: 'Properties' },
        ]
      : currentRole === 'landlord'
        ? [
            { id: 'dashboard', label: 'Home' },
            { id: 'properties', label: 'Properties' },
            { id: 'finances', label: 'Payments' },
            { id: 'tenants', label: 'Tenants' },
          ]
        : currentRole === 'tenant'
          ? [
              { id: 'dashboard', label: 'Home' },
              { id: 'finances', label: 'Payments' },
              { id: 'maintenance', label: 'Repairs' },
              { id: 'notices', label: 'Notices' },
            ]
          : currentRole === 'caretaker'
            ? [
                { id: 'dashboard', label: 'Home' },
                { id: 'repairs', label: 'Repairs' },
                { id: 'reports', label: 'Reports' },
                { id: 'meters', label: 'Meters' },
              ]
            : currentRole === 'hunter'
              ? [
                  { id: 'all', label: 'All' },
                  { id: 'residential', label: 'Homes' },
                  { id: 'commercial', label: 'Commercial' },
                  { id: 'bnb', label: 'Short stays' },
                ]
              : [];
  // Every role's phone tab bar ends with Menu: account, settings, view-as and sign out live there.
  const hasMobileMenu = mobileTabs.length > 0;
  const mobileBackTarget = hasMobileMenu ? 'menu' : 'dashboard';
  const showMobileBackBar =
    mobileTabs.length > 0 &&
    Boolean(activeTab) &&
    activeTab !== 'menu' &&
    activeTab !== 'settings' &&
    !mobileTabs.some((tab) => tab.id === activeTab);
  const mobilePageTitle =
    mobileMenuSections.flatMap((section) => section.items).find((item) => item.id === activeTab)?.label;

  if (switchingAccountEmail) {
    return (
      <div className="flex h-screen w-full flex-col items-center justify-center gap-3 bg-white dark:bg-zinc-950" role="status" aria-label="Switching account">
        <div className="h-6 w-6 animate-spin rounded-full border-2 border-zinc-200 border-t-zinc-900 dark:border-zinc-800 dark:border-t-white" />
        <p className="text-xs font-medium text-zinc-500">Switching account to {switchingAccountEmail}…</p>
      </div>
    );
  }

  if (screen === 'boot_loading') {
    return (
      <div className="flex h-screen w-full flex-col items-center justify-center gap-5 bg-[#F7F7F9] dark:bg-[#0F1016]" role="status" aria-label="Loading">
        <img src={tenantConfig.logoUrl} alt="" className="h-14 w-14 rounded-2xl bg-white object-contain p-2 shadow-sm" />
        <div className="h-5 w-5 animate-spin rounded-full border-2 border-zinc-200 border-t-[#5B21B6] dark:border-zinc-800 dark:border-t-violet-400" />
      </div>
    );
  }

  if (screen === 'invite_page') {
    return (
      <div className="db app-shell app-shell-public min-h-screen bg-white">
        <PublicNavbar
          onLoginClick={() => {
            setPublicAuthIntent({ mode: 'signin' });
            setIsAuthOpen(true);
          }}
          overHero={false}
        />
        <main>
          <Suspense
            fallback={
              <div className="flex min-h-[60vh] items-center justify-center">
                <div className="h-6 w-6 animate-spin rounded-full border-2 border-violet-200 border-t-violet-700" />
              </div>
            }
          >
            <InvitePage />
          </Suspense>
        </main>
        <Footer variant="public" />
        <AuthDialog
          open={isAuthOpen}
          intent={publicAuthIntent}
          onOpenChange={(open) => {
            setIsAuthOpen(open);
            if (!open) setPublicAuthIntent({ mode: 'signin' });
          }}
        />
        {profile && !isSiteHost && (
        <div className="fixed bottom-20 right-4 z-40 sm:hidden">
          <AccountMenu profile={profile} activeView={activeView}
            setActiveView={(role) => { setActiveView(role); setActiveTab(''); }}
            setActiveTab={setActiveTab} onHelpClick={() => setShowOnboarding(true)} side="top"
            trigger={<button type="button" aria-label="Open account menu" className="flex h-11 w-11 items-center justify-center overflow-hidden rounded-2xl bg-gradient-to-br from-violet-700 via-purple-600 to-fuchsia-600 text-sm font-bold text-white shadow-lg shadow-violet-700/30">{profile.avatarUrl ? <img src={profile.avatarUrl} alt="" className="h-full w-full object-cover" /> : profile.displayName?.charAt(0).toUpperCase() || 'U'}</button>} />
        </div>
      )}
      <Toaster />
      </div>
    );
  }

  if (screen === 'contact_page') {
    return (
      <div className="db app-shell app-shell-public min-h-screen bg-white">
        <PublicNavbar
          onLoginClick={() => {
            if (user) {
              window.location.assign('/');
              return;
            }
            setPublicAuthIntent({ mode: 'signin' });
            setIsAuthOpen(true);
          }}
          overHero={false}
        />
        <main>
          <Suspense
            fallback={
              <div className="flex min-h-[60vh] items-center justify-center">
                <div className="h-6 w-6 animate-spin rounded-full border-2 border-violet-200 border-t-violet-700" />
              </div>
            }
          >
            <ContactPage />
          </Suspense>
        </main>
        <Footer variant="public" />
        {!user && (
          <AuthDialog
            open={isAuthOpen}
            intent={publicAuthIntent}
            onOpenChange={(open) => {
              setIsAuthOpen(open);
              if (!open) setPublicAuthIntent({ mode: 'signin' });
            }}
          />
        )}
        <Toaster />
      </div>
    );
  }

  if (screen === 'public_page') {
    const legalPageType =
      pathname === '/terms'
        ? 'terms'
        : pathname === '/privacy'
          ? 'privacy'
          : null;
    const isAboutPage = pathname === '/about';
    const isResetPage = pathname === '/reset-password';
    const isListingsPage = pathname.replace(/\/+$/, '') === '/listings';
    // The app host's signed-out screen is a focused sign-in page, not the marketing site.
    if (HOST_ROLE === 'app' && !isResetPage) {
      return (
        <>
          <AppSignInScreen intent={isAuthOpen ? publicAuthIntent : null} />
          <Toaster />
        </>
      );
    }
    // The landing page renders its own sign-in dialog; every other public page uses this one.
    const isLanding = !legalPageType && !isAboutPage && !isResetPage && !isListingsPage;
    const openAuth = (intent: AuthIntent) => {
      setPublicAuthIntent(intent);
      setIsAuthOpen(true);
    };

    return (
      <div className="db app-shell app-shell-public min-h-screen bg-white">
        <PublicNavbar
          onLoginClick={() => openAuth({ mode: 'signin' })}
          overHero={(isLanding || isAboutPage) && !isNative}
        />
        <main>
          <Suspense
            fallback={
              <div className="flex min-h-[60vh] items-center justify-center">
                <div className="h-6 w-6 animate-spin rounded-full border-2 border-violet-200 border-t-violet-700" />
              </div>
            }
          >
            {legalPageType ? (
              <PublicLegalPage type={legalPageType} />
            ) : isAboutPage ? (
              <AboutPage onSignUp={() => openAuth({ mode: 'signup', role: 'landlord' })} />
            ) : isResetPage ? (
              <ResetPasswordPage onSignIn={() => openAuth({ mode: 'signin' })} />
            ) : isListingsPage ? (
              <ListingsPage onLoginRequired={() => openAuth({ mode: 'signin' })} />
            ) : (
              <LandingPage
                isAuthOpen={isAuthOpen}
                setIsAuthOpen={setIsAuthOpen}
                externalAuthIntent={publicAuthIntent}
              />
            )}
          </Suspense>
        </main>
        <Footer variant="public" />
        {!isLanding && (
          <AuthDialog
            open={isAuthOpen}
            intent={publicAuthIntent}
            onOpenChange={(open) => {
              setIsAuthOpen(open);
              if (!open) setPublicAuthIntent({ mode: 'signin' });
            }}
          />
        )}
        {profile && !isSiteHost && (
        <div className="fixed bottom-20 right-4 z-40 sm:hidden">
          <AccountMenu profile={profile} activeView={activeView}
            setActiveView={(role) => { setActiveView(role); setActiveTab(''); }}
            setActiveTab={setActiveTab} onHelpClick={() => setShowOnboarding(true)} side="top"
            trigger={<button type="button" aria-label="Open account menu" className="flex h-11 w-11 items-center justify-center overflow-hidden rounded-2xl bg-gradient-to-br from-violet-700 via-purple-600 to-fuchsia-600 text-sm font-bold text-white shadow-lg shadow-violet-700/30">{profile.avatarUrl ? <img src={profile.avatarUrl} alt="" className="h-full w-full object-cover" /> : profile.displayName?.charAt(0).toUpperCase() || 'U'}</button>} />
        </div>
      )}
      <Toaster />
      </div>
    );
  }

  if (screen === 'profile_loading') {
    return (
      <div className="flex min-h-screen w-full flex-col items-center justify-center bg-[#F4F3F8] dark:bg-[#0F1016] text-center gap-4">
        <div className="relative flex items-center justify-center">
          <div className="absolute inset-0 rounded-2xl bg-slate-200/60 blur-lg animate-pulse scale-125" />
          <img
            src={tenantConfig.logoUrl}
            alt={tenantConfig.appName}
            className="relative h-12 w-12 object-contain rounded-xl bg-white p-1 shadow-xs border border-slate-200/80"
          />
        </div>
        <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Authenticating Session...</p>
        <Toaster />
      </div>
    );
  }

  if (screen === 'profile_error' && pendingDeletionAt) {
    const deletionDate = new Date(pendingDeletionAt);
    const when = Number.isNaN(deletionDate.getTime())
      ? 'in a few days'
      : `on ${deletionDate.toLocaleDateString('en-KE', { day: 'numeric', month: 'long', year: 'numeric' })}`;
    return (
      <div className="flex min-h-screen w-full flex-col items-center justify-center bg-[#F4F3F8] p-6 text-center dark:bg-[#0F1016]">
        <div className="w-full max-w-sm space-y-4 rounded-2xl border border-zinc-200/80 bg-white p-6 shadow-sm dark:border-white/10 dark:bg-[#181922]">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-200/80 bg-amber-50 text-amber-600">
            <TriangleAlert className="h-6 w-6" />
          </div>
          <div>
            <h3 className="text-lg font-bold text-slate-900 dark:text-white">Your account is scheduled for deletion</h3>
            <p className="mt-1 text-sm text-slate-500">
              You asked us to delete this account. It is archived and will be permanently deleted {when}. Restore it to keep using MyBoma with everything as you left it.
            </p>
          </div>
          <Button
            className="w-full"
            disabled={restoringAccount}
            onClick={async () => {
              setRestoringAccount(true);
              try {
                await restoreAccount();
                toast.success('Your account has been restored.');
                window.location.reload();
              } catch (err: any) {
                toast.error(err?.message || 'Could not restore your account. Try again.');
                setRestoringAccount(false);
              }
            }}
          >
            {restoringAccount ? 'Restoring…' : 'Restore my account'}
          </Button>
          <Button
            variant="outline"
            className="w-full"
            disabled={restoringAccount}
            onClick={async () => {
              await authClient.signOut({}).catch(() => undefined);
              clearQueryCache();
              window.location.assign('/');
            }}
          >
            Sign out
          </Button>
        </div>
        <Toaster />
      </div>
    );
  }

  if (screen === 'profile_error') {
    return (
      <div className="flex min-h-screen w-full flex-col items-center justify-center bg-[#F4F3F8] dark:bg-[#0F1016] p-6 text-center space-y-4">
        <div className="h-14 w-14 rounded-2xl bg-rose-50 text-rose-600 border border-rose-200/80 flex items-center justify-center">
          <TriangleAlert className="h-6 w-6" />
        </div>
        <div>
          <h3 className="text-lg font-bold text-slate-900 dark:text-white">Profile Loading Error</h3>
          <p className="text-xs text-slate-500 max-w-xs mx-auto mt-1">{error}</p>
        </div>
        <Button onClick={() => window.location.reload()} size="sm" className="gap-2">
          <RefreshCw className="h-3.5 w-3.5" />
          Reload Page
        </Button>
        <Toaster />
      </div>
    );
  }

  if (screen === 'force_password_reset') {
    return (
      <div className="flex min-h-screen w-full items-center justify-center bg-slate-50/70 dark:bg-slate-950 p-4 relative overflow-hidden">
        <div className="absolute top-[-10%] left-[-10%] w-[50%] h-[50%] rounded-full bg-slate-200/40 dark:bg-slate-800/20 blur-[120px] pointer-events-none" />
        <div className="absolute bottom-[-10%] right-[-10%] w-[50%] h-[50%] rounded-full bg-indigo-100/40 dark:bg-indigo-950/20 blur-[120px] pointer-events-none" />
        
        <div className="relative w-full max-w-[440px] bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 shadow-2xl rounded-2xl p-8 transition-all animate-in fade-in zoom-in-95 duration-200 flex flex-col gap-6">
          <div className="flex flex-col items-center gap-4 text-center">
            <div className="h-14 w-14 rounded-2xl bg-slate-900 dark:bg-slate-50 text-white dark:text-slate-900 flex items-center justify-center shadow-md">
              <Settings className="h-5 w-5" />
            </div>
            
            <div className="space-y-1.5">
              <h2 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">Secure Your Account</h2>
              <p className="text-xs font-normal text-slate-500 dark:text-slate-400 leading-relaxed max-w-sm">
                To complete your onboarding, please update your temporary credentials with a permanent secure password.
              </p>
            </div>
          </div>
          
          <form onSubmit={handlePasswordReset} className="flex flex-col gap-5">
            <div className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">New Password</label>
                <Input 
                  type="password" 
                  required 
                  placeholder="Minimum 8 characters" 
                  value={newPassword}
                  onChange={e => setNewPassword(e.target.value)}
                  className="h-10"
                />
              </div>
              
              <div className="space-y-1.5">
                <label className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">Confirm Password</label>
                <Input 
                  type="password" 
                  required 
                  placeholder="Re-enter your new password" 
                  value={confirmPassword}
                  onChange={e => setConfirmPassword(e.target.value)}
                  className="h-10"
                />
              </div>
            </div>
            
            {resetError && (
              <div className="flex items-center gap-2 p-3 rounded-xl bg-rose-50 border border-rose-200/80 text-rose-700 text-xs font-semibold animate-in fade-in duration-200">
                <TriangleAlert className="h-3.5 w-3.5 shrink-0" />
                <span>{resetError}</span>
              </div>
            )}
            
            <Button 
              type="submit" 
              disabled={resetLoading}
              className="w-full h-10 font-bold text-xs"
            >
              {resetLoading ? 'Updating Credentials...' : 'Activate Account & Continue'}
            </Button>
          </form>
        </div>
      </div>
    );
  }

  // Strict pre-app paywall: self-registered landlords & property managers (both Free and
  // Paid tiers) must confirm their plan or complete payment BEFORE seeing any part of the
  // app shell (no sidebar, settings bypass, mobile nav, or dashboard preview).
  if (screen === 'landlord_plan_gate' && activeProfile) {
    return (
      <div className="db app-shell min-h-screen w-full bg-[#F4F3F8] dark:bg-[#0F1016]">
        {!impersonatedProfile && (coManagedAccounts.length > 0 || pendingCoManagerInvites.length > 0) && (
          <AccountModeBanner
            isDemo={false}
            activeOwnerId={coManager ? activeProfile.uid : null}
            coManager={coManager}
            coManagedAccounts={coManagedAccounts}
            pendingCoManagerInvites={pendingCoManagerInvites}
          />
        )}
        <Suspense
          fallback={
            <div className="flex min-h-screen items-center justify-center">
              <div className="h-6 w-6 animate-spin rounded-full border-2 border-violet-200 border-t-violet-700" />
            </div>
          }
        >
          {coManager ? (
            <div className="mx-auto max-w-md px-6 py-16 text-center">
              <h1 className="text-xl font-semibold">Portfolio plan inactive</h1>
              <p className="mt-2 text-sm">Ask the landlord to activate the plan for this portfolio. You can still switch to your personal account.</p>
            </div>
          ) : <LandlordSubscriptionGate
            email={activeProfile.email}
            phone={activeProfile.phone}
            trialEndedAt={trialEndedAt}
            onActivated={refreshProfile}
          />}
        </Suspense>
        <Toaster />
      </div>
    );
  }

  return (
    <div 
      className={`db app-shell app-shell-viewport w-screen overflow-hidden bg-[#F4F3F8] dark:bg-[#0F1016] transition-colors duration-200 flex ${impersonatedProfile ? 'app-shell-impersonating' : ''}`}
    >
      {/* Desktop Fixed Sidebar — only when logged in */}
      {activeProfile && (
        <Sidebar
          profile={activeProfile}
          sharedPortfolio={Boolean(member)}
          portfolioEmail={portfolio!.email}
          sharedAccounts={!impersonatedProfile && coManager ? coManagedAccounts : undefined}
          activeTab={activeTab}
          setActiveTab={setActiveTab}
          currentRole={currentRole as UserRole}
          activeView={currentRole}
          setActiveView={(role) => { setActiveView(role); setActiveTab(''); }}
          onHelpClick={() => setShowOnboarding(true)}
          isImpersonating={Boolean(impersonatedProfile)}
          brand={activeBrand}
        />
      )}
      {activeProfile && (
        <CommandPaletteLauncher
          profile={activeProfile}
          currentRole={currentRole as UserRole}
          onNavigate={setActiveTab}
          onHelpClick={() => setShowOnboarding(true)}
        />
      )}

      {/* Right Column Container (Next to the Sidebar) */}
      <div className="flex-1 flex flex-col min-w-0 w-full overflow-x-hidden h-full relative">
        {impersonatedProfile && (
          <div className="shrink-0 z-50 w-full">
            <ImpersonationBanner
              target={impersonatedProfile}
              coManagedAccounts={impersonatedCoManagedAccounts}
              activeOwnerId={impersonatedActAsOwnerId}
              onSwitchWorkspace={handleSwitchImpersonatedWorkspace}
              onExit={handleExitImpersonation}
            />
          </div>
        )}
        {!impersonatedProfile && profile && (
          <AccountModeBanner
            hideSharedBanner
            isDemo={Boolean(profile.isDemo)}
            activeOwnerId={coManager ? profile.uid : null}
            coManager={coManager}
            coManagedAccounts={coManagedAccounts}
            pendingCoManagerInvites={pendingCoManagerInvites}
          />
        )}
        {!impersonatedProfile && profile?.isDemo && <DemoGuard />}

        {/* Clear View-As Preview Strip when an Admin/Superadmin previews another role */}
        {!impersonatedProfile && profile?.isAdmin && activeView && activeView !== profile.role && (
          <div className="shrink-0 z-40 flex items-center justify-between gap-3 border-b border-zinc-200 bg-zinc-950 px-4 py-2 text-xs text-white dark:border-zinc-800">
            <span className="truncate font-medium">
              Previewing workspace as <strong className="capitalize">{activeView === 'hunter' ? 'House hunter' : activeView}</strong>
            </span>
            <button
              type="button"
              onClick={() => {
                setActiveView('admin');
                setActiveTab('dashboard');
              }}
              className="shrink-0 rounded-lg bg-white/15 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-white/25 cursor-pointer"
            >
              Back to Admin
            </button>
          </div>
        )}

        {/* Independent Scrollable Content Area */}
        <main ref={mainScrollRef} className="app-scroll flex-1 overflow-y-auto overflow-x-hidden min-w-0 w-full flex flex-col justify-between">
          {/* On phones the last content must stop above the fixed tab bar (60px + gesture-bar inset). */}
          <div className={`flex-1 min-w-0 w-full ${hasMobileMenu ? 'pb-[calc(60px+var(--sab))] sm:pb-0' : ''}`}>
            {profile && showMobileBackBar && (
              <MobileBackBar
                className="sm:hidden"
                label={hasMobileMenu ? 'Menu' : 'Home'}
                title={mobilePageTitle}
                onBack={() => goBack(() => setActiveTab(mobileBackTarget))}
              />
            )}
            {error ? (
              <div className="flex flex-col items-center justify-center py-20 text-center space-y-4">
                <div className="h-14 w-14 rounded-2xl bg-rose-50 text-rose-600 border border-rose-200/80 flex items-center justify-center">
                  <TriangleAlert className="h-6 w-6" />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-slate-900 dark:text-white">Profile Loading Error</h3>
                  <p className="text-xs text-slate-500 max-w-xs mx-auto mt-1">{error}</p>
                </div>
                <Button onClick={() => window.location.reload()} size="sm" className="gap-2">
                  <RefreshCw className="h-3.5 w-3.5" />
                  Reload Page
                </Button>
              </div>
            ) : !profile ? (
               <div className="flex flex-col items-center justify-center py-24 text-center gap-4">
                 <div className="relative flex items-center justify-center">
                   <div className="absolute inset-0 rounded-2xl bg-slate-200/60 blur-lg animate-pulse scale-125" />
                   <img
                     src={tenantConfig.logoUrl}
                     alt={tenantConfig.appName}
                     className="relative h-12 w-12 object-contain rounded-xl bg-white p-1 shadow-xs border border-slate-200/80"
                   />
                 </div>
                 <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Authenticating Session...</p>
               </div>
            ) : (
              <Suspense fallback={<DashboardFallback />}>
                {/* Settings page — rendered for all roles when activeTab === 'settings' */}
                {activeTab === 'settings' && (
                  <SettingsPage
                    canEditRentDestination={canEditRentDestination}
                    memberId={member?.uid}
                    sharedPortfolio={Boolean(member)}
                    readOnlyPreview={Boolean(impersonatedProfile)}
                    profile={activeProfile!}
                    onBack={hasMobileMenu ? () => goBack(() => setActiveTab('menu')) : undefined}
                  />
                )}

                {activeTab === 'menu' && (
                  <MobileMenuPage
                    profile={activeProfile!}
                    roleLabel={
                      activeProfile!.isSuperAdmin
                        ? 'Super admin'
                        : activeProfile!.isAdmin
                          ? 'Platform admin'
                          : currentRole === 'admin'
                            ? 'Property manager'
                            : currentRole === 'tenant'
                              ? 'Tenant'
                              : currentRole === 'caretaker'
                                ? 'Caretaker'
                                : currentRole === 'hunter'
                                  ? 'House hunter'
                                  : 'Landlord'
                    }
                    viewAs={
                      profile?.isAdmin && !impersonatedProfile
                        ? {
                            current: currentRole,
                            onSelect: (role) => {
                              setActiveView(role);
                              setActiveTab('');
                            },
                          }
                        : undefined
                    }
                    sections={mobileMenuSections}
                    unreadCount={typeof liveUnreadCount === 'number' ? liveUnreadCount : 0}
                    workspaces={
                      !impersonatedProfile && !activeProfile!.isDemo && (coManager || coManagedAccounts.length > 0)
                        ? {
                            activeOwnerId: coManager ? activeProfile!.uid : null,
                            ownLabel: coManager?.displayName || coManager?.email || activeProfile!.displayName || 'My account',
                            accounts: coManagedAccounts,
                            onSwitch: (ownerId) => {
                              if (ownerId) {
                                setStayOwnAccount(false);
                                setActingAs(ownerId);
                              } else {
                                setStayOwnAccount(true);
                                setActingAs(null);
                              }
                              window.location.assign('/');
                            },
                          }
                        : undefined
                    }
                    onOpen={setActiveTab}
                    onTour={() => {
                      setActiveTab('dashboard');
                      setShowOnboarding(true);
                    }}
                    onSignOut={async () => {
                      setStayOwnAccount(false);
                      setActingAs(null);
                      await authClient.signOut({});
                      clearQueryCache();
                      toast.success('Signed out');
                    }}
                  />
                )}

                {activeTab !== 'settings' && activeTab !== 'menu' && (
                  <>
                    {landlordNeedsSubscription && activeTab !== 'settings' && (
                      <LandlordSubscriptionGate
                        email={activeProfile!.email}
                        phone={activeProfile!.phone}
                        trialEndedAt={trialEndedAt}
                        onActivated={refreshProfile}
                      />
                    )}
                    {!landlordNeedsSubscription &&
                      (currentRole === 'landlord' ||
                        (currentRole === 'admin' &&
                          ['maintenance', 'finances', 'tenants', 'caretakers', 'automations'].includes(activeTab))) && (
                        <LandlordDashboard
                          sharedPortfolio={Boolean(member)}
                          portfolioPhone={portfolio?.phone}
                          showRentSetup={!member || canEditRentDestination}
                          profile={activeProfile!}
                          activeTab={activeTab || 'dashboard'}
                          setActiveTab={setActiveTab}
                          superAdminAccountIds={
                            currentRole === 'admin' && profile?.isSuperAdmin && !impersonatedProfile
                              ? superAdminAccountIds
                              : undefined
                          }
                          onChangeSuperAdminAccountIds={
                            currentRole === 'admin' && profile?.isSuperAdmin && !impersonatedProfile
                              ? setSuperAdminAccountIds
                              : undefined
                          }
                        />
                      )}
                    {currentRole === 'tenant' && (
                      <TenantDashboard
                        profile={activeProfile!}
                        activeTab={activeTab || 'dashboard'}
                        setActiveTab={setActiveTab}
                      />
                    )}
                    {currentRole === 'caretaker' && (
                      <CaretakerDashboard
                        profile={activeProfile!}
                        activeTab={activeTab || 'dashboard'}
                        setActiveTab={setActiveTab}
                      />
                    )}
                    {currentRole === 'hunter' && (
                      <HunterDashboard
                        profile={activeProfile!}
                        activeTab={activeTab || 'dashboard'}
                        setActiveTab={setActiveTab}
                      />
                    )}
                    {currentRole === 'admin' && !['maintenance', 'finances', 'tenants', 'caretakers', 'automations'].includes(activeTab) && !impersonatedProfile && (
                      <AdminDashboard
                        sharedPortfolio={Boolean(member)}
                        profile={activeProfile!}
                        onImpersonate={handleImpersonate}
                        activeTab={activeTab || 'dashboard'}
                        setActiveTab={setActiveTab}
                        superAdminAccountIds={profile?.isSuperAdmin ? superAdminAccountIds : undefined}
                        onChangeSuperAdminAccountIds={profile?.isSuperAdmin ? setSuperAdminAccountIds : undefined}
                      />
                    )}
                    {currentRole === 'admin' && !['maintenance', 'finances', 'tenants', 'caretakers', 'automations'].includes(activeTab) && impersonatedProfile && (
                      <AdminDashboard
                        sharedPortfolio={Boolean(member)}
                        profile={activeProfile!}
                        onImpersonate={handleImpersonate}
                        activeTab={activeTab || 'dashboard'}
                        setActiveTab={setActiveTab}
                      />
                    )}
                  </>
                )}
              </Suspense>
            )}
          </div>
          <Footer />
        </main>
      </div>

      {mobileTabs.length > 0 && (
        <MobileTabBar
          role={currentRole}
          activeId={currentRole === 'hunter' && (!activeTab || activeTab === 'dashboard') ? 'all' : activeTab || 'dashboard'}
          onSelect={setActiveTab}
          dotIds={currentRole === 'tenant' && typeof liveUnreadCount === 'number' && liveUnreadCount > 0 ? ['notices'] : []}
          tabs={mobileTabs}
          menu={{
            // Anything that is not a bottom tab is reached from the Menu page.
            active: ['menu', 'settings', ...mobileMenuSections.flatMap((s) => s.items.map((i) => i.id))].includes(activeTab),
            onOpen: () => setActiveTab('menu'),
            dot: currentRole !== 'tenant' && currentRole !== 'hunter' && typeof liveUnreadCount === 'number' && liveUnreadCount > 0,
          }}
        />
      )}

      <Toaster />
      {showOnboarding && !impersonatedProfile && profile && (
        <Suspense fallback={null}>
          <OnboardingTour
            uid={profile.uid}
            role={currentRole}
            isSuperAdmin={Boolean(profile.isSuperAdmin)}
            isAdmin={Boolean(profile.isAdmin)}
            activeTab={activeTab || 'dashboard'}
            onNavigateTab={(tab) => setActiveTab(tab)}
            onComplete={(seenVersion) => {
              setShowOnboarding(false);
              setProfile((prev) => (prev ? { ...prev, onboardingTourVersion: seenVersion } : prev));
              if (!coManager) void updateMyProfile({ onboardingTourVersion: seenVersion }).catch(() => undefined);
            }}
          />
        </Suspense>
      )}

    </div>
  );
}
