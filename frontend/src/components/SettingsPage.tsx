import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Capacitor } from '@capacitor/core';
import { toast } from 'sonner';
import {
  Bell,
  Building2,
  Check,
  CheckCircle2,
  ChevronRight,
  CreditCard,
  Download,
  Eye,
  EyeOff,
  Globe,
  Landmark,
  Loader2,
  UsersRound,
  Lock,
  LogOut,
  Palette,
  Receipt,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Trash2,
  User,
  Wallet,
  Minus,
  Plus,
} from 'lucide-react';
import { authClient } from '../lib/auth-client';
import {
  getActingAs,
  getMySubscriptionReceipts,
  bffRequest,
  inviteCoManager,
  listCoManagers,
  removeCoManager,
  setActingAs,
  setStayOwnAccount,
  updateCoManagerAccess,
  type CoManager,
  type CoManagerAccess,
  getMyMpesaStk,
  getPlatformBranding,
  removeMyMpesaStk,
  requestAccountDeletion,
  saveMyMpesaStk,
  updateMyProfile,
  uploadFile,
  type MpesaStkStatus,
  type MySubscriptionReceipt,
} from '../lib/api';
import { resolveMediaUrl } from '../lib/fileUrl';
import { downloadReceiptPdf } from '../lib/receiptPdf';
import { clearQueryCache } from '../lib/queryClient';
import { queryKeys } from '../lib/queries';
import { promptForPush, type UserProfile } from '../App';
import BiometricToggle from './onboarding/BiometricToggle';
import {
  BILLING_PERIODS,
  DEFAULT_SUBSCRIPTION_PLANS,
  formatPlanLimitSummary,
  getSubscriptionFeatures,
  formatPlanPrice,
  getDynamicPlanAmount,
  getExtraUnitMonthlyPrice,
  getExtraUnitsAmount,
  parseSubscriptionPlan,
  type BillingPeriod,
  type PaidSubscriptionTier,
  type RentPayoutMethod,
} from '../../../shared/landlordSubscription';
import type { MpesaAccountType } from '../../../shared/depositSettlement';
import { useSubscriptionPlans } from '../lib/queries';
import { getBrandFontOption } from '../../../shared/whitelabel';
import { Button, buttonVariants } from '@/components/ui/button';
import { IconTile, type TileTone } from '@/components/ui/icon-tile';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import LandlordSubscriptionPay from './LandlordSubscriptionPay';
import AddUnitsDialog from './AddUnitsDialog';
import MobileBackBar from './MobileBackBar';
import PhotoCaptureControl from './PhotoCaptureControl';
import AgencyBrandingSection from './agency/AgencyBrandingSection';
import { tenantConfig } from '../config/tenant';
import { ACCOUNT_DELETION_GRACE_DAYS } from '../../../shared/accountLifecycle';
import {
  PLAN_PERK_LABELS,
  PLAN_RANK_LABELS,
  getProfilePlanPerks,
  perksAddedAtRank,
  planGrantsAgency,
  type PlanRank,
} from '../../../shared/landlordSubscription';
import { PlanLockedBadge, UpgradeHint, usePlanPerks } from './PlanLockedBadge';

/** Profile columns the API returns beyond the minimal base UserProfile. */
type SettingsProfile = UserProfile & {
  mpesaSettlementPhone?: string | null;
  mpesaAccountType?: MpesaAccountType | null;
  mpesaPaybillNumber?: string | null;
  mpesaPaybillAccount?: string | null;
  mpesaTillNumber?: string | null;
  rentOnlineCheckoutEnabled?: boolean;
  subscriptionPlan?: string | null;
};

type SettingsSectionId = 'profile' | 'payouts' | 'billing' | 'team' | 'security' | 'preferences' | 'app' | 'branding';

const isValidPhone = (value: string) => {
  const cleaned = value.trim().replace(/[\s\-().]/g, '');
  return /^\+?\d{9,15}$/.test(cleaned);
};
const SHORTCODE = /^[A-Za-z0-9\-]{4,24}$/;

/* Shared UI primitives --------------------------------------------------- */

function SectionCard({
  title,
  description,
  badge,
  footer,
  children,
}: {
  title: string;
  description?: string;
  badge?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-2xl border border-zinc-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-zinc-800 dark:bg-zinc-900">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-zinc-100 px-5 py-4 dark:border-zinc-800 sm:px-6">
        <div className="min-w-0">
          <h2 className="text-base font-semibold tracking-tight text-zinc-950 dark:text-white">{title}</h2>
          {description && <p className="mt-0.5 text-sm text-zinc-500 dark:text-zinc-400">{description}</p>}
        </div>
        {badge}
      </div>
      <div className="space-y-5 p-5 sm:p-6">{children}</div>
      {footer && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-100 bg-zinc-50/70 px-5 py-3.5 dark:border-zinc-800 dark:bg-zinc-900/60 sm:px-6">
          {footer}
        </div>
      )}
    </section>
  );
}

function Field({
  label,
  htmlFor,
  error,
  hint,
  className = '',
  children,
}: {
  label: string;
  htmlFor: string;
  error?: string;
  hint?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`space-y-1.5 ${className}`}>
      <Label htmlFor={htmlFor} className="text-xs font-semibold text-zinc-700 dark:text-zinc-200">
        {label}
      </Label>
      {children}
      {error ? (
        <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>
      ) : hint ? (
        <p className="text-xs text-zinc-500 dark:text-zinc-400">{hint}</p>
      ) : null}
    </div>
  );
}

function SaveButton({
  saving,
  saved,
  disabled,
  onClick,
  children,
}: {
  saving: boolean;
  saved?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Button onClick={onClick} disabled={saving || disabled}>
      {saving ? <Loader2 className="animate-spin" /> : saved ? <Check /> : null}
      {saving ? 'Saving…' : saved ? 'Saved' : children}
    </Button>
  );
}

function useSavedFlash() {
  const [saved, setSaved] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const flash = () => {
    setSaved(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setSaved(false), 2500);
  };
  return [saved, flash] as const;
}

function PasswordInput({
  id,
  value,
  onChange,
  autoComplete,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <Input
        id={id}
        type={show ? 'text' : 'password'}
        value={value}
        autoComplete={autoComplete}
        onChange={(e) => onChange(e.target.value)}
        className="h-11 pr-11"
      />
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        onClick={() => setShow((v) => !v)}
        aria-label={show ? 'Hide password' : 'Show password'}
        className="absolute right-1.5 top-1/2 -translate-y-1/2 active:-translate-y-1/2"
      >
        {show ? <EyeOff /> : <Eye />}
      </Button>
    </div>
  );
}

/* Main Settings Workspace ------------------------------------------------ */

export default function SettingsPage({
  profile: baseProfile,
  canEditRentDestination = false,
  sharedPortfolio = false,
  memberId,
  readOnlyPreview = false,
  onBack,
}: {
  profile: UserProfile;
  canEditRentDestination?: boolean;
  sharedPortfolio?: boolean;
  memberId?: string;
  readOnlyPreview?: boolean;
  /** Phone back button above the section list (back to the Menu page). */
  onBack?: () => void;
}) {
  const queryClient = useQueryClient();
  const profile = baseProfile as SettingsProfile;
  const isLandlord = profile.role === 'landlord';
  const isPropertyManager = profile.role === 'admin' && !profile.isSuperAdmin && !profile.isAdmin;
  const actingAsCoManager = sharedPortfolio || Boolean(getActingAs());
  const hasSubscriptionPlan = isLandlord || isPropertyManager;
  const showRentCollection = hasSubscriptionPlan && (!actingAsCoManager || canEditRentDestination);
  const personalUid = memberId ?? profile.uid;
  const showReadOnlyBranding = Boolean(profile.platformId && !profile.isSuperAdmin);
  const [signingOut, setSigningOut] = useState(false);

  const requestedOnOpen = useRef(false);
  const scrollTopRef = useRef<HTMLDivElement>(null);
  const navItems: Array<{
    id: SettingsSectionId;
    label: string;
    hint: string;
    icon: typeof User;
    tone: TileTone;
  }> = [
    { id: 'profile', label: 'Profile', hint: 'Name, photo & contact', icon: User, tone: 'brand' },
    ...(hasSubscriptionPlan
      ? [
          ...(showRentCollection
            ? [{ id: 'payouts' as const, label: 'Rent collection', hint: 'M-Pesa, bank & online', icon: Wallet, tone: 'payments' as const }]
            : []),
          { id: 'billing' as const, label: actingAsCoManager ? 'Portfolio plan' : 'Plan & billing',
            hint: actingAsCoManager ? 'Unit and building limits' : 'Subscription & receipts', icon: CreditCard, tone: 'plans' as const },
          ...(!actingAsCoManager && !profile.isDemo
            ? [{ id: 'team' as const, label: 'Team', hint: 'Staff and co-managers', icon: UsersRound, tone: 'tenants' as const }]
            : []),
        ]
      : []),
    { id: 'security', label: 'Security', hint: 'Password & session', icon: Lock, tone: 'audit' },
    { id: 'preferences', label: 'Preferences', hint: 'Start page & alerts', icon: SlidersHorizontal, tone: 'settings' },
    { id: 'app', label: 'Mobile app', hint: 'Download for Android', icon: Smartphone, tone: 'brand' },
    ...((isPropertyManager && !actingAsCoManager) || showReadOnlyBranding
      ? [
          {
            id: 'branding' as const,
            label: 'Branding',
            hint: isPropertyManager && !actingAsCoManager ? 'Logo, name & colour' : 'Whitelabel theme',
            icon: Palette,
            tone: 'platforms' as const,
          },
        ]
      : []),
  ];

  const [activeSection, setActiveSection] = useState<SettingsSectionId>(() => {
    const fromHistory = window.history.state?.mbSettings as SettingsSectionId | undefined;
    if (fromHistory && navItems.some((item) => item.id === fromHistory)) return fromHistory;
    try {
      const requested = sessionStorage.getItem('myboma_settings_tab') as SettingsSectionId | null;
      if (requested) {
        sessionStorage.removeItem('myboma_settings_tab');
        if (navItems.some((item) => item.id === requested)) {
          requestedOnOpen.current = true;
          return requested;
        }
      }
    } catch {
      /* ignore */
    }
    return 'profile';
  });

  // Below lg, Settings is a list of sections (like the Menu page) and each section opens as
  // its own page with a back button. Opening one pushes a history entry, so the phone's back
  // button returns to the list too.
  const [sectionOpen, setSectionOpen] = useState(
    () => Boolean(window.history.state?.mbSettings) || requestedOnOpen.current,
  );
  useEffect(() => {
    const onPopState = (event: PopStateEvent) => {
      const section = event.state?.mbSettings as SettingsSectionId | undefined;
      setSectionOpen(Boolean(section));
      if (section) setActiveSection(section);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);
  const openSection = (id: SettingsSectionId) => {
    setActiveSection(id);
    setSectionOpen(true);
    const state = window.history.state;
    window.history.pushState({ ...state, mbSettings: id, mbDepth: (state?.mbDepth || 0) + 1 }, '');
    scrollTopRef.current?.scrollIntoView({ block: 'start' });
  };
  const closeSection = () => {
    if (window.history.state?.mbSettings) window.history.back();
    else setSectionOpen(false);
  };
  const activeItem = navItems.find((item) => item.id === activeSection);

  useEffect(() => {
    if (!navItems.some((item) => item.id === activeSection)) {
      setActiveSection('profile');
    }
  }, [hasSubscriptionPlan, showReadOnlyBranding, activeSection, actingAsCoManager, showRentCollection]);

  const refreshProfile = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.session(personalUid, getActingAs()) });
  };

  const signOut = async () => {
    setSigningOut(true);
    try {
      await authClient.signOut({});
      setStayOwnAccount(false);
      setActingAs(null);
      clearQueryCache();
      toast.success('Signed out');
    } catch (error: any) {
      toast.error(error.message || 'Could not sign out.');
      setSigningOut(false);
    }
  };

  const roleLabel = profile.isSuperAdmin
    ? 'Super Admin'
    : isPropertyManager
      ? 'Property Manager'
      : profile.role === 'admin'
        ? 'Admin'
        : profile.role === 'landlord'
          ? 'Landlord'
          : profile.role === 'caretaker'
            ? 'Caretaker'
            : profile.role === 'tenant'
              ? 'Tenant'
              : 'Member';
  const initials = (profile.displayName || profile.email).trim().slice(0, 1).toUpperCase();

  return (
    <div
      ref={scrollTopRef}
      className="db w-full min-w-0 pb-6 animate-in fade-in duration-300 sm:pb-12"
    >
      {/* Phone/tablet back bar: back to the section list, or from the list back to the Menu page */}
      {sectionOpen ? (
        <MobileBackBar className="lg:hidden" label="Settings" title={activeItem?.label} onBack={closeSection} />
      ) : (
        onBack && <MobileBackBar className="lg:hidden" label="Menu" title="Settings" onBack={onBack} />
      )}

      {/* Clean top workspace header */}
      <header
        className={`border-b border-[#221844]/[0.08] bg-white px-4 py-5 dark:border-white/[0.08] dark:bg-[#181922] sm:px-6 md:px-8 ${
          sectionOpen ? 'hidden lg:block' : ''
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-[#161426] dark:text-white sm:text-2xl">Settings</h1>
            <p className="mt-0.5 text-xs text-[#5D5A73] dark:text-slate-400 sm:text-sm">
              {actingAsCoManager
                ? 'Manage your personal details and preferences, and view the shared portfolio plan.'
                : 'Manage your account profile, rent collection methods, plan, and notification preferences.'}
            </p>
          </div>
          <div className="hidden items-center gap-2.5 rounded-full border border-zinc-200/90 bg-zinc-50 px-3 py-1.5 dark:border-zinc-800 dark:bg-zinc-900 sm:inline-flex">
            <span className="flex h-6 w-6 items-center justify-center overflow-hidden rounded-full bg-violet-100 text-xs font-bold text-violet-700 dark:bg-violet-500/20 dark:text-violet-300">
              {profile.avatarUrl ? (
                <img src={resolveMediaUrl(profile.avatarUrl)} alt="" className="h-full w-full object-cover" />
              ) : (
                initials
              )}
            </span>
            <span className="max-w-[180px] truncate text-xs font-medium text-zinc-700 dark:text-zinc-200">{profile.email}</span>
            <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-600 ring-1 ring-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:ring-zinc-700">
              {roleLabel}
            </span>
          </div>
        </div>
      </header>

      {/* Phone/tablet section list, grouped like the Menu page */}
      {!sectionOpen && (
        <div className="mx-auto w-full max-w-2xl space-y-5 px-4 pt-4 lg:hidden">
          <div className="flex items-center gap-4 rounded-2xl border border-zinc-200/80 bg-white p-4 dark:border-white/[0.08] dark:bg-[#181922]">
            <span className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full bg-zinc-900 text-lg font-bold text-white dark:bg-zinc-100 dark:text-zinc-900">
              {profile.avatarUrl ? (
                <img src={resolveMediaUrl(profile.avatarUrl)} alt="" className="h-full w-full object-cover" />
              ) : (
                initials
              )}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-base font-semibold text-zinc-950 dark:text-white">
                {profile.displayName || 'Your account'}
              </span>
              <span className="block truncate text-sm text-zinc-500">{profile.email}</span>
              <span className="block truncate text-xs text-zinc-400">{roleLabel}</span>
            </span>
          </div>

          <SettingsListGroup title="Account settings">
            {navItems.map((item) => (
              <SettingsListRow
                key={item.id}
                label={item.label}
                description={item.hint}
                icon={item.icon}
                tone={item.tone}
                onClick={() => openSection(item.id)}
              />
            ))}
          </SettingsListGroup>

          <SettingsListGroup title="Session">
            <SettingsListRow
              label={signingOut ? 'Signing out…' : 'Sign out'}
              description={profile.email}
              icon={LogOut}
              tone="danger"
              danger
              onClick={signOut}
            />
          </SettingsListGroup>
        </div>
      )}

      {/* Ordered two-pane layout (below lg: the open section only) */}
      <div
        className={`w-full flex-col gap-6 px-4 pt-4 sm:px-6 md:px-8 lg:flex lg:flex-row lg:items-start lg:gap-8 lg:pt-6 ${
          sectionOpen ? 'flex' : 'hidden'
        }`}
      >
        {/* Sticky Left Navigation Rail (Desktop) */}
        <aside className="hidden w-60 shrink-0 lg:sticky lg:top-6 lg:block">
          <nav aria-label="Settings sections" className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveSection(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-left transition ${
                    active
                      ? 'bg-white text-zinc-950 shadow-xs ring-1 ring-zinc-200/90 dark:bg-zinc-900 dark:text-white dark:ring-zinc-700'
                      : 'text-zinc-600 hover:bg-zinc-100/80 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800/60 dark:hover:text-white'
                  }`}
                >
                  <IconTile icon={Icon} tone={item.tone} />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold">{item.label}</span>
                    <span className="block truncate text-[11px] text-zinc-500 dark:text-zinc-400">{item.hint}</span>
                  </span>
                </button>
              );
            })}
          </nav>

          <div className="mt-6 border-t border-zinc-200/80 pt-4 dark:border-zinc-800">
            <Button
              variant="outline"
              onClick={signOut}
              disabled={signingOut}
              className="w-full justify-start"
            >
              {signingOut ? <Loader2 className="animate-spin" /> : <LogOut />}
              Sign out
            </Button>
          </div>
        </aside>

        {/* Active Section Content Pane (Full width, clean vertical stack) */}
        <main className="min-w-0 flex-1 space-y-5">
          <fieldset disabled={readOnlyPreview} className="min-w-0 space-y-5">
            {activeSection === 'profile' && <ProfileSection key={personalUid} profile={profile} onSaved={refreshProfile} />}
            {activeSection === 'payouts' && showRentCollection && (
              <PayoutSection profile={profile} onSaved={refreshProfile} delegated={actingAsCoManager} />
            )}
            {activeSection === 'billing' && hasSubscriptionPlan && (
              actingAsCoManager ? <PortfolioPlanSection profile={profile} /> : <PlanSection profile={profile} />
            )}
            {activeSection === 'team' && hasSubscriptionPlan && !actingAsCoManager && !profile.isDemo && <CoManagersSection />}
            {activeSection === 'security' && (
              <>
                <PasswordSection />
                <SignOutCard email={profile.email} signingOut={signingOut} onSignOut={signOut} />
                {!actingAsCoManager && !profile.isSuperAdmin && !profile.isDemo && <DeleteAccountSection email={profile.email} />}
              </>
            )}
            {activeSection === 'preferences' && <PreferencesSection profile={profile} personalUid={personalUid} />}
            {activeSection === 'app' && <MobileAppSection />}
            {activeSection === 'branding' &&
              (isPropertyManager && !actingAsCoManager ? <AgencyBrandingSection uid={profile.uid} /> : showReadOnlyBranding && <ReadOnlyBrandingSection profile={profile} />)}
          </fieldset>
        </main>
      </div>
    </div>
  );
}

/* Phone section list ------------------------------------------------------ */

function SettingsListGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-1.5 px-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">{title}</h2>
      <div className="divide-y divide-zinc-100 overflow-hidden rounded-2xl border border-zinc-200/80 bg-white dark:divide-white/[0.06] dark:border-white/[0.08] dark:bg-[#181922]">
        {children}
      </div>
    </section>
  );
}

function SettingsListRow({
  label,
  description,
  icon,
  tone,
  danger = false,
  onClick,
}: {
  label: string;
  description?: string;
  icon: typeof User;
  tone: TileTone;
  danger?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full cursor-pointer items-center gap-3 px-3.5 py-3 text-left transition-colors hover:bg-zinc-50 active:bg-zinc-100 dark:hover:bg-white/[0.04] dark:active:bg-white/[0.07]"
    >
      <IconTile icon={icon} tone={tone} size="sm" />
      <span className="min-w-0 flex-1">
        <span className={`block truncate text-sm font-medium ${danger ? 'text-rose-600' : 'text-zinc-900 dark:text-zinc-100'}`}>
          {label}
        </span>
        {description && <span className="block truncate text-xs text-zinc-500 dark:text-zinc-400">{description}</span>}
      </span>
      {!danger && <ChevronRight className="h-4 w-4 shrink-0 text-zinc-300 dark:text-zinc-600" />}
    </button>
  );
}

/* Sign Out Card ---------------------------------------------------------- */

function SignOutCard({ email, signingOut, onSignOut }: { email: string; signingOut: boolean; onSignOut: () => void }) {
  return (
    <SectionCard title="Session" description={`Currently signed in as ${email}.`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-zinc-600 dark:text-zinc-400">Sign out of MyBoma on this device.</p>
        <Button variant="outline" onClick={onSignOut} disabled={signingOut}>
          {signingOut ? <Loader2 className="animate-spin" /> : <LogOut />} Sign out
        </Button>
      </div>
    </SectionCard>
  );
}

/* Mobile app -------------------------------------------------------------- */

function MobileAppSection() {
  const onAndroidApp = Capacitor.getPlatform() === 'android';
  const version = tenantConfig.androidAppVersion;
  return (
    <SectionCard
      title="MyBoma for Android"
      description={`Version ${version}: every feature of the web app, with push alerts for rent, repairs and listings.`}
    >
      {onAndroidApp ? (
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          You are using the Android app. Download the file below to update it to version {version}.
        </p>
      ) : (
        <ol className="list-decimal space-y-1 pl-5 text-sm text-zinc-600 dark:text-zinc-400">
          <li>Open this page on your Android phone and tap Download.</li>
          <li>Open the downloaded file. If asked, allow your browser to install apps.</li>
          <li>Sign in with the same account you use here.</li>
        </ol>
      )}
      <a href={tenantConfig.appLinks.android} download rel="noopener" className={buttonVariants({ className: 'w-fit' })}>
        <Download /> Download Android app (APK)
      </a>
    </SectionCard>
  );
}

/* Delete account ---------------------------------------------------------- */

function DeleteAccountSection({ email }: { email: string }) {
  const [open, setOpen] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);
  const confirmed = confirmText.trim().toUpperCase() === 'DELETE';

  const deleteAccount = async () => {
    if (!confirmed) return;
    setDeleting(true);
    try {
      const { deletionScheduledFor } = await requestAccountDeletion();
      const when = new Date(deletionScheduledFor).toLocaleDateString('en-KE', { day: 'numeric', month: 'long', year: 'numeric' });
      toast.success(`Your account is archived and will be deleted on ${when}.`);
      // The server already ended every session; clear this device too.
      await authClient.signOut({}).catch(() => undefined);
      clearQueryCache();
      window.location.assign('/');
    } catch (error: any) {
      toast.error(error.message || 'Could not delete your account.');
      setDeleting(false);
    }
  };

  return (
    <SectionCard title="Delete account" description="Permanently remove your MyBoma account and its data.">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-md text-sm text-zinc-600 dark:text-zinc-400">
          Your account is archived for {ACCOUNT_DELETION_GRACE_DAYS} days first. Sign in during that time to restore it; after that it is
          deleted for good.
        </p>
        <Button variant="destructive" onClick={() => setOpen(true)}>
          <Trash2 /> Delete account
        </Button>
      </div>

      <Dialog open={open} onOpenChange={(next) => !deleting && setOpen(next)}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>Delete your account?</DialogTitle>
            <DialogDescription>
              {email} will be signed out everywhere and archived for {ACCOUNT_DELETION_GRACE_DAYS} days, and your listings leave the
              homepage straight away. After that, your account, properties, records and files are permanently deleted.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="delete-account-confirm">Type DELETE to confirm</Label>
            <Input
              id="delete-account-confirm"
              value={confirmText}
              onChange={(event) => setConfirmText(event.target.value)}
              autoComplete="off"
              autoCapitalize="characters"
              placeholder="DELETE"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" disabled={deleting} onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button variant="destructive" disabled={!confirmed || deleting} onClick={deleteAccount}>
              {deleting ? <Loader2 className="animate-spin" /> : <Trash2 />} Delete my account
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </SectionCard>
  );
}

/* Profile ---------------------------------------------------------------- */

function ProfileSection({ profile, onSaved }: { profile: SettingsProfile; onSaved: () => void }) {
  const [form, setForm] = useState({
    displayName: profile.displayName || '',
    phone: profile.phone || '',
    address: profile.address || '',
    avatarUrl: profile.avatarUrl || '',
  });
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, flash] = useSavedFlash();

  const nameError = form.displayName.trim().length < 2 ? 'Enter your name.' : '';
  const phoneError = form.phone.trim() && !isValidPhone(form.phone) ? 'Enter a valid phone number, e.g. +254 712 345 678 or +1 (555) 234-5678.' : '';
  const initials = (form.displayName || profile.email).trim().slice(0, 1).toUpperCase();

  const uploadAvatarFile = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast.error('Choose an image file.');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      toast.error('That image is too large. Choose one under 8 MB.');
      return;
    }
    setUploading(true);
    try {
      const { url } = await uploadFile(file, file.name, 'avatar');
      await updateMyProfile({ avatarUrl: url });
      setForm((prev) => ({ ...prev, avatarUrl: url }));
      onSaved();
      toast.success('Photo updated');
    } catch (error: any) {
      toast.error(error.message || 'Could not upload the photo.');
    } finally {
      setUploading(false);
    }
  };

  const save = async () => {
    if (nameError || phoneError) return;
    setSaving(true);
    try {
      await updateMyProfile({
        displayName: form.displayName.trim(),
        phone: form.phone.replace(/[\s\-().]/g, '') || null,
        address: form.address.trim() || null,
      });
      flash();
      onSaved();
      toast.success('Profile saved');
    } catch (error: any) {
      toast.error(error.message || 'Could not save your profile.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <SectionCard
      title="Profile details"
      description="How your name, photo, and contact details appear to landlords, tenants, and our team."
      footer={
        <>
          <span className="text-xs text-zinc-500">Changes apply across your workspace immediately.</span>
          <SaveButton saving={saving} saved={saved} disabled={Boolean(nameError || phoneError)} onClick={save}>
            Save profile
          </SaveButton>
        </>
      }
    >
      {/* Avatar row */}
      <div className="flex flex-col gap-4 rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-4 dark:border-zinc-800 dark:bg-zinc-800/40 sm:flex-row sm:items-center">
        <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-2xl bg-violet-50 ring-1 ring-violet-200/70 dark:bg-violet-500/15 dark:ring-violet-500/20">
          {form.avatarUrl ? (
            <img src={resolveMediaUrl(form.avatarUrl)} alt="" className="h-full w-full object-cover" />
          ) : (
            <span className="flex h-full w-full items-center justify-center text-xl font-bold text-violet-700 dark:text-violet-300">{initials}</span>
          )}
          {uploading && (
            <span className="absolute inset-0 flex items-center justify-center bg-black/40 text-white">
              <Loader2 className="h-5 w-5 animate-spin" />
            </span>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <PhotoCaptureControl
            defaultFacingMode="user"
            uploading={uploading}
            uploadLabel="Upload photo"
            captureLabel="Take photo"
            onFiles={uploadAvatarFile}
          />
          <p className="mt-1.5 text-xs text-zinc-500">JPG, PNG or WebP, up to 8 MB.</p>
        </div>
      </div>

      {/* Ordered 2-column form fields */}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Full name" htmlFor="settings-name" error={nameError}>
          <Input
            id="settings-name"
            value={form.displayName}
            maxLength={120}
            onChange={(e) => setForm((p) => ({ ...p, displayName: e.target.value }))}
            className="h-11"
          />
        </Field>
        <Field label="Email address" htmlFor="settings-email" hint="Contact support to change your sign-in email.">
          <Input id="settings-email" value={profile.email} disabled className="h-11 bg-zinc-50 dark:bg-zinc-800/60" />
        </Field>
        <Field label="Phone number" htmlFor="settings-phone" error={phoneError}>
          <Input
            id="settings-phone"
            inputMode="tel"
            value={form.phone}
            maxLength={20}
            placeholder="0712 345 678"
            onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))}
            className="h-11"
          />
        </Field>
        <Field label="Address / Location" htmlFor="settings-address">
          <Input
            id="settings-address"
            value={form.address}
            maxLength={280}
            placeholder="Building, street, town"
            onChange={(e) => setForm((p) => ({ ...p, address: e.target.value }))}
            className="h-11"
          />
        </Field>
      </div>
    </SectionCard>
  );
}

/* Password --------------------------------------------------------------- */

function PasswordSection() {
  const [form, setForm] = useState({ current: '', next: '', confirm: '' });
  const [saving, setSaving] = useState(false);
  const [saved, flash] = useSavedFlash();

  const tooShort = form.next.length > 0 && form.next.length < 8;
  const mismatch = form.confirm.length > 0 && form.next !== form.confirm;
  const ready = Boolean(form.current && form.next.length >= 8 && form.next === form.confirm);

  const save = async () => {
    if (!ready) return;
    setSaving(true);
    try {
      const { error } = await authClient.changePassword({ currentPassword: form.current, newPassword: form.next });
      if (error) throw new Error(error.message || 'Your current password is not correct.');
      setForm({ current: '', next: '', confirm: '' });
      flash();
      toast.success('Password changed');
    } catch (error: any) {
      toast.error(error.message || 'Could not change your password.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <SectionCard
      title="Password"
      description="Keep your account secure with a password of at least 8 characters."
      footer={
        <>
          <span className="text-xs text-zinc-500">Use a unique password you do not reuse on other sites.</span>
          <SaveButton saving={saving} saved={saved} disabled={!ready} onClick={save}>
            Change password
          </SaveButton>
        </>
      }
    >
      <div className="max-w-lg space-y-4">
        <Field label="Current password" htmlFor="pw-current">
          <PasswordInput
            id="pw-current"
            value={form.current}
            autoComplete="current-password"
            onChange={(v) => setForm((p) => ({ ...p, current: v }))}
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="New password" htmlFor="pw-new" error={tooShort ? 'At least 8 characters.' : undefined}>
            <PasswordInput
              id="pw-new"
              value={form.next}
              autoComplete="new-password"
              onChange={(v) => setForm((p) => ({ ...p, next: v }))}
            />
          </Field>
          <Field label="Confirm new password" htmlFor="pw-confirm" error={mismatch ? 'The passwords do not match.' : undefined}>
            <PasswordInput
              id="pw-confirm"
              value={form.confirm}
              autoComplete="new-password"
              onChange={(v) => setForm((p) => ({ ...p, confirm: v }))}
            />
          </Field>
        </div>
      </div>
    </SectionCard>
  );
}

/* Landlord Rent Collection & Payouts ------------------------------------- */

function PayoutSection({ profile, onSaved, delegated = false }: { delegated?: boolean; profile: SettingsProfile; onSaved: () => void }) {
  const stkLocked = !usePlanPerks(profile).has('mpesaAutoMatch');
  const [method, setMethod] = useState<RentPayoutMethod>(profile.rentPayoutMethod || 'mpesa');
  const [mpesaType, setMpesaType] = useState<MpesaAccountType>(profile.mpesaAccountType || 'phone');
  const [form, setForm] = useState({
    mpesaSettlementPhone: profile.mpesaSettlementPhone || (delegated ? '' : profile.phone || ''),
    mpesaPaybillNumber: profile.mpesaPaybillNumber || '',
    mpesaPaybillAccount: profile.mpesaPaybillAccount || '',
    mpesaTillNumber: profile.mpesaTillNumber || '',
    bankName: profile.bankName || '',
    bankAccountName: profile.bankAccountName || '',
    bankAccountNumber: profile.bankAccountNumber || '',
    cashPayoutNotes: profile.cashPayoutNotes || '',
  });
  const [saving, setSaving] = useState(false);
  const [saved, flash] = useSavedFlash();

  const error =
    method === 'mpesa' && mpesaType === 'phone' && !isValidPhone(form.mpesaSettlementPhone)
      ? 'Enter the M-Pesa phone number that receives rent (e.g. 0712 345 678).'
      : method === 'mpesa' && mpesaType === 'paybill' && (!SHORTCODE.test(form.mpesaPaybillNumber.trim()) || !form.mpesaPaybillAccount.trim())
        ? 'Enter both the M-Pesa Paybill number and the Account name / reference.'
        : method === 'mpesa' && mpesaType === 'till' && !SHORTCODE.test(form.mpesaTillNumber.trim())
          ? 'Enter your M-Pesa Buy Goods Till number.'
          : method === 'bank' && (!form.bankName.trim() || !form.bankAccountName.trim() || !form.bankAccountNumber.trim())
            ? 'Fill in the bank name, account name, and account number.'
            : '';

  const save = async () => {
    if (error) return;
    setSaving(true);
    try {
      const destination = {
        rentPayoutMethod: method,
        mpesaAccountType: method === 'mpesa' ? mpesaType : null,
        mpesaSettlementPhone: method === 'mpesa' && mpesaType === 'phone' ? form.mpesaSettlementPhone.replace(/[\s\-().]/g, '') : null,
        mpesaPaybillNumber: method === 'mpesa' && mpesaType === 'paybill' ? form.mpesaPaybillNumber.trim() : null,
        mpesaPaybillAccount: method === 'mpesa' && mpesaType === 'paybill' ? form.mpesaPaybillAccount.trim() : null,
        mpesaTillNumber: method === 'mpesa' && mpesaType === 'till' ? form.mpesaTillNumber.trim() : null,
        bankName: method === 'bank' ? form.bankName.trim() : null,
        bankAccountName: method === 'bank' ? form.bankAccountName.trim() : null,
        bankAccountNumber: method === 'bank' ? form.bankAccountNumber.trim() : null,
        cashPayoutNotes: method === 'cash' ? form.cashPayoutNotes.trim() || null : null,
      };
      if (delegated) {
        await bffRequest('/landlord/rent-destination', {method: 'PATCH', body: destination});
      } else {
        await updateMyProfile({...destination, rentOnlineCheckoutEnabled: false});
      }
      flash();
      onSaved();
      toast.success('Rent collection settings saved');
    } catch (err: any) {
      toast.error(err.message || 'Could not save rent collection settings.');
    } finally {
      setSaving(false);
    }
  };

  const methodOptions: { id: RentPayoutMethod; label: string; hint: string; icon: typeof Smartphone; tone: TileTone }[] = [
    { id: 'mpesa', label: 'M-Pesa', hint: 'Phone, Paybill or Till', icon: Smartphone, tone: 'payments' },
    { id: 'bank', label: 'Bank transfer', hint: 'Direct to bank account', icon: Landmark, tone: 'properties' },
    { id: 'cash', label: 'Cash', hint: 'Collect & record in person', icon: Wallet, tone: 'revenue' },
  ];

  const mpesaSubtypes: { id: MpesaAccountType; label: string; hint: string }[] = [
    { id: 'phone', label: 'Send Money', hint: 'Personal phone' },
    { id: 'paybill', label: 'Paybill', hint: 'Business + Account' },
    { id: 'till', label: 'Buy Goods Till', hint: 'Till number' },
  ];

  return (
    <div className="space-y-5">
      <SectionCard
        title="Direct rent collection"
        description={delegated
          ? "You are editing the landlord's payment instructions for this portfolio. Confirm the receiving details with the landlord before saving."
          : "Tenants pay rent directly into your M-Pesa, bank account, or in cash. MyBoma never holds your rent. Tenants submit their code or transfer reference for your 1-tap confirmation."}
        badge={
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200/80 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-500/30">
            <CheckCircle2 className="h-3 w-3" /> {delegated ? 'Shared portfolio' : 'Direct to your account'}
          </span>
        }
        footer={
          <>
            <span className="text-xs text-zinc-500">
              {error || 'Never shown publicly on listings. Visible only to your assigned tenants.'}
            </span>
            <SaveButton saving={saving} saved={saved} disabled={Boolean(error)} onClick={save}>
              Save collection settings
            </SaveButton>
          </>
        }
      >
        {/* 3 Direct Payout Methods */}
        <div className="grid gap-3 sm:grid-cols-3" role="radiogroup" aria-label="Direct rent payout method">
          {methodOptions.map((option) => {
            const Icon = option.icon;
            const selected = method === option.id;
            return (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => setMethod(option.id)}
                className={`flex items-start gap-3 rounded-xl border bg-white p-3.5 text-left transition dark:bg-zinc-900 ${
                  selected
                    ? 'border-[#5B21B6] ring-2 ring-violet-500/20 dark:border-violet-400'
                    : 'border-zinc-200 hover:border-violet-300 dark:border-zinc-700'
                }`}
              >
                <IconTile icon={Icon} tone={option.tone} />
                <span className="min-w-0">
                  <span className="block text-sm font-semibold">{option.label}</span>
                  <span className="mt-0.5 block text-xs leading-4 text-zinc-500">
                    {option.hint}
                  </span>
                </span>
              </button>
            );
          })}
        </div>

        {/* M-Pesa Sub-options: Send Money / Paybill / Buy Goods Till */}
        {method === 'mpesa' && (
          <div className="space-y-4 rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-4 dark:border-zinc-800 dark:bg-zinc-800/40">
            <div>
              <p className="text-xs font-semibold text-zinc-700 dark:text-zinc-200">M-Pesa account type</p>
              <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
                {mpesaSubtypes.map((sub) => {
                  const active = mpesaType === sub.id;
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => setMpesaType(sub.id)}
                      className={`rounded-xl border px-3 py-2 text-left transition ${
                        active
                          ? 'border-[#5B21B6] bg-white text-zinc-900 ring-2 ring-violet-500/20 dark:border-violet-400 dark:bg-zinc-900 dark:text-white'
                          : 'border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300'
                      }`}
                    >
                      <span className="block text-xs font-semibold">{sub.label}</span>
                      <span className="block text-[11px] text-zinc-500 dark:text-zinc-400">{sub.hint}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {mpesaType === 'phone' && (
              <Field
                label="M-Pesa phone number (Send Money)"
                htmlFor="payout-mpesa-phone"
                hint="Tenants send rent to this number and submit their 10-character M-Pesa code or SMS."
              >
                <Input
                  id="payout-mpesa-phone"
                  inputMode="tel"
                  value={form.mpesaSettlementPhone}
                  placeholder="0712 345 678"
                  onChange={(e) => setForm((p) => ({ ...p, mpesaSettlementPhone: e.target.value }))}
                  className="h-11 max-w-md bg-white dark:bg-zinc-900"
                />
              </Field>
            )}

            {mpesaType === 'paybill' && (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Paybill business number" htmlFor="payout-paybill-no">
                  <Input
                    id="payout-paybill-no"
                    inputMode="numeric"
                    value={form.mpesaPaybillNumber}
                    placeholder="e.g. 522522"
                    onChange={(e) => setForm((p) => ({ ...p, mpesaPaybillNumber: e.target.value }))}
                    className="h-11 bg-white font-mono dark:bg-zinc-900"
                  />
                </Field>
                <Field
                  label="Account number / reference"
                  htmlFor="payout-paybill-acc"
                  hint="Tip: enter your bank account number or say 'House number'."
                >
                  <Input
                    id="payout-paybill-acc"
                    value={form.mpesaPaybillAccount}
                    placeholder="e.g. 1234567890 or Unit A4"
                    onChange={(e) => setForm((p) => ({ ...p, mpesaPaybillAccount: e.target.value }))}
                    className="h-11 bg-white dark:bg-zinc-900"
                  />
                </Field>
              </div>
            )}

            {mpesaType === 'till' && (
              <Field
                label="Buy Goods Till number"
                htmlFor="payout-till-no"
                hint="Tenants pay via Lipa na M-Pesa → Buy Goods and submit their confirmation code."
              >
                <Input
                  id="payout-till-no"
                  inputMode="numeric"
                  value={form.mpesaTillNumber}
                  placeholder="e.g. 8459201"
                  onChange={(e) => setForm((p) => ({ ...p, mpesaTillNumber: e.target.value }))}
                  className="h-11 max-w-md bg-white font-mono dark:bg-zinc-900"
                />
              </Field>
            )}
          </div>
        )}

        {/* Bank fields */}
        {method === 'bank' && (
          <div className="grid gap-4 rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-4 dark:border-zinc-800 dark:bg-zinc-800/40 sm:grid-cols-2">
            <Field label="Bank name" htmlFor="payout-bank">
              <Input
                id="payout-bank"
                value={form.bankName}
                placeholder="e.g. KCB Bank, Equity, Co-op"
                onChange={(e) => setForm((p) => ({ ...p, bankName: e.target.value }))}
                className="h-11 bg-white dark:bg-zinc-900"
              />
            </Field>
            <Field label="Account holder name" htmlFor="payout-account-name">
              <Input
                id="payout-account-name"
                value={form.bankAccountName}
                placeholder="Name on bank account"
                onChange={(e) => setForm((p) => ({ ...p, bankAccountName: e.target.value }))}
                className="h-11 bg-white dark:bg-zinc-900"
              />
            </Field>
            <Field
              label="Account number"
              htmlFor="payout-account-number"
              className="sm:col-span-2"
              hint="Tenants transfer directly to this account and submit their bank reference code inside MyBoma for your confirmation."
            >
              <Input
                id="payout-account-number"
                inputMode="numeric"
                value={form.bankAccountNumber}
                placeholder="Account number"
                onChange={(e) => setForm((p) => ({ ...p, bankAccountNumber: e.target.value }))}
                className="h-11 max-w-md bg-white font-mono dark:bg-zinc-900"
              />
            </Field>
          </div>
        )}

        {/* Cash notes */}
        {method === 'cash' && (
          <div className="rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-4 dark:border-zinc-800 dark:bg-zinc-800/40">
            <Field
              label="Instructions for tenants (optional)"
              htmlFor="payout-cash"
              hint="Shown to tenants on their invoice so they know where and when to bring cash rent."
            >
              <Textarea
                id="payout-cash"
                value={form.cashPayoutNotes}
                maxLength={280}
                rows={3}
                placeholder="e.g. Bring cash rent to the caretaker office between 9am and 5pm."
                onChange={(e) => setForm((p) => ({ ...p, cashPayoutNotes: e.target.value }))}
                className="bg-white dark:bg-zinc-900"
              />
            </Field>
          </div>
        )}

        {/* How reconciliation works summary */}
        <div className="flex items-start gap-3 rounded-xl border border-violet-200/80 bg-violet-50/60 p-3.5 text-xs leading-5 text-violet-950 dark:border-violet-500/25 dark:bg-violet-500/10 dark:text-violet-200">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-violet-700 dark:text-violet-300" />
          <span>
            <strong>How direct payments confirm:</strong> After paying, your tenant pastes their M-Pesa SMS / code or bank transfer reference. The invoice switches to <strong>Verifying</strong>, notifies you immediately, and once you tap <strong>Confirm paid</strong>, MyBoma emails official receipts and schedules next month automatically.
          </span>
        </div>
      </SectionCard>

      {!delegated && method === 'mpesa' && (mpesaType === 'till' || mpesaType === 'paybill') && (
        <details className="rounded-2xl border border-zinc-200/90 bg-white dark:border-zinc-800 dark:bg-zinc-900">
          <summary className="cursor-pointer select-none px-5 py-3.5 text-sm font-medium text-zinc-700 hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white">
            Optional: Connect your own Safaricom Daraja API (automatic M-Pesa prompts)
            {stkLocked && <PlanLockedBadge perk="mpesaAutoMatch" className="ml-2 align-middle" />}
          </summary>
          <div className="border-t border-zinc-100 p-4 dark:border-zinc-800">
            <MpesaStkCard
              accountLabel={mpesaType === 'till' ? 'Till' : 'Paybill'}
              accountNumber={mpesaType === 'till' ? profile.mpesaTillNumber : profile.mpesaPaybillNumber}
              locked={stkLocked}
            />
          </div>
        </details>
      )}
    </div>
  );
}

/* Landlord-owned M-Pesa prompts (STK Push straight to their Till / Paybill) */

function MpesaStkCard({
  accountLabel,
  accountNumber,
  locked = false,
}: {
  accountLabel: string;
  accountNumber?: string | null;
  /** Plan lacks mpesaAutoMatch (Pro): keys already saved keep working and can be turned off, but not added or replaced. */
  locked?: boolean;
}) {
  const [status, setStatus] = useState<MpesaStkStatus | null>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ shortcode: '', consumerKey: '', consumerSecret: '', passkey: '' });

  useEffect(() => {
    getMyMpesaStk()
      .then(setStatus)
      .catch(() => setStatus({ configured: false }));
  }, []);

  const complete =
    /^\d{5,8}$/.test(form.shortcode.trim()) &&
    form.consumerKey.trim().length >= 10 &&
    form.consumerSecret.trim().length >= 10 &&
    form.passkey.trim().length >= 20;

  const save = async () => {
    if (!complete) return;
    setBusy(true);
    try {
      setStatus(await saveMyMpesaStk(form));
      setEditing(false);
      setForm({ shortcode: '', consumerKey: '', consumerSecret: '', passkey: '' });
      toast.success(`M-Pesa prompts are on. Tenants can now pay straight to your ${accountLabel}.`);
    } catch (err: any) {
      toast.error(err.message || 'Could not verify these M-Pesa keys.');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      setStatus(await removeMyMpesaStk());
      toast.success('M-Pesa prompts turned off. Tenants will pay manually and submit their code.');
    } catch (err: any) {
      toast.error(err.message || 'Could not remove the keys.');
    } finally {
      setBusy(false);
    }
  };

  const configured = Boolean(status?.configured);
  const showForm = !locked && (editing || (status !== null && !configured));

  return (
    <SectionCard
      title="M-Pesa prompts to your own account"
      description={`Optional: tenants get a PIN prompt on their phone and rent is marked paid automatically. Money goes straight into your ${accountLabel}${accountNumber ? ` ${accountNumber}` : ''}, and MyBoma never holds it.`}
      badge={
        <span
          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
            configured
              ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/80 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-500/30'
              : 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300'
          }`}
        >
          <Smartphone className="h-3 w-3" /> {configured ? 'On' : 'Off (manual code)'}
        </span>
      }
    >
      {status === null ? (
        <p className="flex items-center gap-2 text-sm text-zinc-500">
          <Loader2 className="h-4 w-4 animate-spin" /> Checking…
        </p>
      ) : configured && !editing ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm">
            <p className="font-semibold text-zinc-950 dark:text-white">
              Prompts are sent with your Daraja app ({status.environment === 'production' ? 'live' : 'sandbox'})
            </p>
            <p className="text-xs text-zinc-500">
              Store / shortcode <span className="font-mono">{status.shortcode}</span> · Consumer key {status.consumerKeyHint}
            </p>
          </div>
          <div className="flex gap-2">
            {!locked && (
              <Button type="button" variant="outline" size="sm" onClick={() => setEditing(true)} disabled={busy}>
                Replace keys
              </Button>
            )}
            <Button type="button" variant="outline" size="sm" onClick={remove} disabled={busy}>
              Turn off
            </Button>
          </div>
        </div>
      ) : null}

      {locked && status !== null && !configured && (
        <UpgradeHint perk="mpesaAutoMatch" text="Send M-Pesa prompts and match Paybill / Till payments automatically." />
      )}

      {showForm && (
        <div className="space-y-4">
          <p className="text-xs leading-5 text-zinc-500 dark:text-zinc-400">
            Get these from <strong>developer.safaricom.co.ke</strong> after your {accountLabel} is approved for{' '}
            <strong>M-Pesa Express</strong> (Go Live). Safaricom emails the passkey. Leave this off and tenants can still pay your{' '}
            {accountLabel} manually and submit their M-Pesa code.
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label={accountLabel === 'Till' ? 'Store / Head Office number' : 'Paybill number'}
              htmlFor="stk-shortcode"
              hint={accountLabel === 'Till' ? 'The shortcode the passkey was issued for (often different from the Till number).' : undefined}
            >
              <Input
                id="stk-shortcode"
                name="mpesa-store-number"
                autoComplete="off"
                data-1p-ignore
                data-lpignore="true"
                spellCheck={false}
                inputMode="numeric"
                value={form.shortcode}
                placeholder="e.g. 174379"
                onChange={(e) => setForm((p) => ({ ...p, shortcode: e.target.value }))}
                className="h-11 bg-white font-mono dark:bg-zinc-900"
              />
            </Field>
            <Field label="Passkey" htmlFor="stk-passkey">
              <Input
                id="stk-passkey"
                name="mpesa-passkey"
                type="password"
                autoComplete="new-password"
                data-1p-ignore
                data-lpignore="true"
                value={form.passkey}
                onChange={(e) => setForm((p) => ({ ...p, passkey: e.target.value }))}
                className="h-11 bg-white font-mono dark:bg-zinc-900"
              />
            </Field>
            <Field label="Consumer Key" htmlFor="stk-key">
              <Input
                id="stk-key"
                name="mpesa-consumer-key"
                autoComplete="off"
                data-1p-ignore
                data-lpignore="true"
                spellCheck={false}
                value={form.consumerKey}
                onChange={(e) => setForm((p) => ({ ...p, consumerKey: e.target.value }))}
                className="h-11 bg-white font-mono dark:bg-zinc-900"
              />
            </Field>
            <Field label="Consumer Secret" htmlFor="stk-secret">
              <Input
                id="stk-secret"
                name="mpesa-consumer-secret"
                type="password"
                autoComplete="new-password"
                data-1p-ignore
                data-lpignore="true"
                value={form.consumerSecret}
                onChange={(e) => setForm((p) => ({ ...p, consumerSecret: e.target.value }))}
                className="h-11 bg-white font-mono dark:bg-zinc-900"
              />
            </Field>
          </div>
          {form.shortcode.trim() !== '' && !/^\d{5,8}$/.test(form.shortcode.trim()) && (
            <p className="text-xs text-rose-600">
              The store number should be 5–8 digits (your browser may have auto-filled something else here).
            </p>
          )}
          {form.passkey.trim() !== '' && form.passkey.trim().length < 20 && (
            <p className="text-xs text-rose-600">
              That passkey looks too short. Safaricom passkeys are usually 64 characters. Check your browser didn&apos;t auto-fill a saved password.
            </p>
          )}
          <div className="flex justify-end gap-2 border-t border-zinc-100 pt-3 dark:border-zinc-800">
            {editing && (
              <Button type="button" variant="outline" onClick={() => setEditing(false)} disabled={busy}>
                Cancel
              </Button>
            )}
            <Button type="button" onClick={save} disabled={!complete || busy}>
              {busy && <Loader2 className="animate-spin" />} Verify & turn on
            </Button>
          </div>
        </div>
      )}
    </SectionCard>
  );
}

/* Co-managers ------------------------------------------------------------- */

const ACCESS_LEVELS: { id: CoManagerAccess; label: string; hint: string }[] = [
  { id: 'staff', label: 'Staff', hint: 'Day-to-day work only' },
  { id: 'full', label: 'Full access', hint: 'Manage the portfolio, including payouts and deletions' },
];

/**
 * The people who work in this account with their own login: staff (an agency employee, say),
 * who do the day-to-day work, or co-managers with full access. Staff limits are enforced by
 * the server (backend/server/staffAccess.ts); this only explains them.
 */
function CoManagersSection() {
  const [rows, setRows] = useState<CoManager[] | null>(null);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [access, setAccess] = useState<CoManagerAccess>('staff');
  const [busy, setBusy] = useState(false);
  const load = () => listCoManagers().then(setRows).catch(() => setRows([]));
  useEffect(() => {
    void load();
  }, []);

  const invite = async () => {
    if (!email.trim()) return;
    setBusy(true);
    try {
      await inviteCoManager({ email: email.trim(), displayName: name.trim() || undefined, access });
      toast.success(`Invitation sent to ${email.trim()}.`);
      setEmail('');
      setName('');
      await load();
    } catch (error: any) {
      toast.error(error.message || 'The invitation could not be sent.');
    } finally {
      setBusy(false);
    }
  };

  const changeAccess = async (row: CoManager, next: CoManagerAccess) => {
    try {
      await updateCoManagerAccess(row.id, next);
      toast.success(`${row.memberName || row.displayName || row.email} now has ${next === 'staff' ? 'staff' : 'full'} access.`);
      await load();
    } catch (error: any) {
      toast.error(error.message || 'Could not change their access.');
    }
  };

  const toggleDestination = async (row: CoManager) => {
    const allow = !row.canEditRentDestination;
    if (allow && !window.confirm(`Allow ${row.email} to redirect tenant rent to another M-Pesa or bank account or change cash instructions?`)) return;
    try {
      await updateCoManagerAccess(row.id, 'full', allow);
      await load();
      toast.success(allow ? 'Rent collection changes allowed.' : 'Rent collection permission removed.');
    } catch (error: any) {
      toast.error(error.message || 'Could not change rent collection permission.');
    }
  };

  const remove = async (row: CoManager) => {
    if (!window.confirm(`Remove ${row.memberName || row.displayName || row.email}? They lose access immediately.`)) return;
    try {
      await removeCoManager(row.id);
      toast.success('Removed from your team.');
      await load();
    } catch (error: any) {
      toast.error(error.message || 'Could not remove this person.');
    }
  };

  return (
    <SectionCard
      title="Team"
      description="Give employees and people you trust their own login to work in your account. Change their access or remove them at any time."
    >
      <div className="grid gap-2 sm:grid-cols-2">
        <Input type="email" placeholder="Their email address" value={email} onChange={(e) => setEmail(e.target.value)} aria-label="Team member email" />
        <Input placeholder="Their name (optional)" value={name} onChange={(e) => setName(e.target.value)} aria-label="Team member name" />
      </div>
      <div role="radiogroup" aria-label="Access level" className="grid gap-2 sm:grid-cols-2">
        {ACCESS_LEVELS.map((level) => (
          <button
            key={level.id}
            type="button"
            role="radio"
            aria-checked={access === level.id}
            onClick={() => setAccess(level.id)}
            className={`cursor-pointer rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
              access === level.id
                ? 'border-[#5B21B6] bg-violet-50 dark:border-violet-400 dark:bg-violet-500/10'
                : 'border-zinc-200 bg-white hover:bg-zinc-50 dark:border-zinc-800 dark:bg-transparent dark:hover:bg-white/[0.03]'
            }`}
          >
            <span className={`block text-sm font-semibold ${access === level.id ? 'text-[#5B21B6] dark:text-violet-300' : 'text-zinc-900 dark:text-zinc-100'}`}>
              {level.label}
            </span>
            <span className="block text-xs text-zinc-500">{level.hint}</span>
          </button>
        ))}
      </div>
      <div className="rounded-xl bg-zinc-50 px-3.5 py-3 text-xs leading-5 text-zinc-600 dark:bg-white/[0.03] dark:text-zinc-400">
        {access === 'staff' ? (
          <>
            <p>
              <span className="font-semibold text-zinc-900 dark:text-zinc-100">Staff can</span> add and edit properties, assign and invite
              tenants, record and match payments, log expenses and meter readings, handle repairs and send reminders.
            </p>
            <p className="mt-1">
              <span className="font-semibold text-zinc-900 dark:text-zinc-100">Staff can&apos;t</span> delete anything, change rent, lease
              terms, billing or management fees, pay out owners, refund deposits, or add landlords and caretakers.
            </p>
          </>
        ) : (
          <p>
            Full access can do everything with your properties, tenants, rent and repairs, including deleting. Like staff, they can&apos;t
            change your profile, plan, password or team. Changing where rent goes requires separate permission after they join.
          </p>
        )}
      </div>
      <Button className="w-full sm:w-auto" onClick={() => void invite()} disabled={busy || !email.trim()}>
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Send invite'}
      </Button>
      <p className="text-xs leading-5 text-zinc-500">
        They get an email to sign in, or to create a free login if they don&apos;t have one, and go straight to your workspace.
      </p>
      {rows && rows.length > 0 && (
        <ul className="divide-y divide-zinc-200 rounded-2xl border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
          {rows.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="flex min-w-0 items-center gap-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  <span className="truncate">{row.memberName || row.displayName || row.email}</span>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                      row.access === 'staff'
                        ? 'bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300'
                        : 'bg-violet-50 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300'
                    }`}
                  >
                    {row.access === 'staff' ? 'Staff' : 'Full access'}
                  </span>
                </p>
                <p className="truncate text-xs text-zinc-500">
                  {row.email} · {row.status === 'active' ? 'Active' : 'Invitation sent'}
                </p>
                {row.status === 'active' && row.access === 'full' && (
                  <label className="mt-2 flex items-center gap-2 text-xs">
                    <input type="checkbox" checked={row.canEditRentDestination}
                      onChange={() => void toggleDestination(row)} />
                    Allow changing where rent is paid
                  </label>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <select
                  aria-label={`Access for ${row.email}`}
                  className="h-8 rounded-lg border border-zinc-200 bg-white px-2 text-xs font-medium dark:border-zinc-700 dark:bg-zinc-900"
                  value={row.access}
                  onChange={(e) => void changeAccess(row, e.target.value as CoManagerAccess)}
                >
                  <option value="staff">Staff</option>
                  <option value="full">Full access</option>
                </select>
                <Button variant="outline" size="sm" onClick={() => void remove(row)}>
                  {row.status === 'active' ? 'Remove' : 'Cancel'}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

/* Landlord Plan & Billing ------------------------------------------------ */

function PortfolioPlanSection({ profile }: { profile: SettingsProfile }) {
  const { data: plans } = useSubscriptionPlans();
  const features = getSubscriptionFeatures(profile, plans?.length ? plans : DEFAULT_SUBSCRIPTION_PLANS);
  return (
    <SectionCard title="Portfolio plan" description="Everyone managing this portfolio shares the landlord's plan and limits.">
      <p className="text-lg font-semibold">{features.label}</p>
      <p className="text-sm">{formatPlanLimitSummary(features.maxListings, features.maxBuildings)}</p>
      <p className="text-sm text-zinc-500">The landlord manages billing and can change the plan or add units.</p>
    </SectionCard>
  );
}

function PlanSection({ profile }: { profile: SettingsProfile }) {
  const { data: livePlans = DEFAULT_SUBSCRIPTION_PLANS } = useSubscriptionPlans();
  const plans = livePlans.length > 0 ? livePlans : DEFAULT_SUBSCRIPTION_PLANS;
  const paidPlans = [...plans]
    .filter((p) => p.monthlyPriceKes > 0)
    .sort((a, b) => a.monthlyPriceKes - b.monthlyPriceKes);
  const plan = parseSubscriptionPlan(profile.subscriptionPlan ?? null);
  const tier = plan ? plans.find((p) => p.id === plan.tier) ?? null : null;
  const currentMonthlyPrice = tier?.monthlyPriceKes ?? 0;
  // What this plan unlocks and what the next tier adds (same rules the server enforces).
  const { rank: perkRank, perks: includedPerks } = getProfilePlanPerks(profile, plans);
  const nextRank = perkRank < 3 ? ((perkRank + 1) as PlanRank) : null;
  const nextPerks = nextRank !== null ? perksAddedAtRank(nextRank).filter((perk) => !includedPerks.includes(perk)) : [];
  const active = profile.subscriptionStatus === 'active';
  const expires = profile.subscriptionExpiresAt ? new Date(profile.subscriptionExpiresAt) : null;
  const [open, setOpen] = useState(false);
  const [addUnitsOpen, setAddUnitsOpen] = useState(false);
  const currentExtra = Math.max(0, Number(profile.extraUnits) || 0);
  // Not during a free trial: extra units bill for the rest of a paid period there isn't.
  const canAddUnits = Boolean(tier && getExtraUnitMonthlyPrice(tier) !== null && !profile.trialEndsAt);
  // Extra units to keep at renewal; defaults to what the account has now.
  const [renewExtra, setRenewExtra] = useState(currentExtra);

  const nextBetterPlan =
    paidPlans.find((p) => p.monthlyPriceKes > currentMonthlyPrice) ??
    paidPlans.find((p) => p.id === plan?.tier) ??
    paidPlans[0];
  const defaultPaidTier = nextBetterPlan?.id || 'starter';

  const [choice, setChoice] = useState<{ tier: PaidSubscriptionTier; billing: BillingPeriod }>({
    tier: defaultPaidTier,
    billing: (plan?.billing as BillingPeriod) || 'monthly',
  });

  useEffect(() => {
    if (!open) return;
    setRenewExtra(currentExtra);
    setChoice({
      tier: defaultPaidTier,
      billing: (plan?.billing as BillingPeriod) || 'monthly',
    });
  }, [open, defaultPaidTier, plan?.billing]);

  const selectedPaidPlan = paidPlans.find((p) => p.id === choice.tier) ?? paidPlans[0];
  const isUpgradingPlan = Boolean(selectedPaidPlan && selectedPaidPlan.monthlyPriceKes > currentMonthlyPrice);
  const isSamePlanRenewal = Boolean(selectedPaidPlan && plan?.tier === selectedPaidPlan.id);
  const renewalTakesUnits = Boolean(selectedPaidPlan && getExtraUnitMonthlyPrice(selectedPaidPlan) !== null);
  const renewalExtraUnits = renewalTakesUnits ? renewExtra : 0;
  const renewalPlanAmount = selectedPaidPlan ? getDynamicPlanAmount(selectedPaidPlan, choice.billing) : 0;
  const renewalUnitsAmount = selectedPaidPlan ? getExtraUnitsAmount(selectedPaidPlan, choice.billing, renewalExtraUnits) : 0;
  const [receipts, setReceipts] = useState<MySubscriptionReceipt[]>([]);

  useEffect(() => {
    let activeFetch = true;
    getMySubscriptionReceipts()
      .then((rows) => {
        if (activeFetch) setReceipts(rows);
      })
      .catch(() => undefined);
    return () => {
      activeFetch = false;
    };
  }, [profile.uid]);

  const subscriptionItem = (r: MySubscriptionReceipt) => ({
    description: `MyBoma ${r.planLabel} plan`,
    detail: `Service period ${new Date(r.periodStart).toLocaleDateString('en-KE')} to ${new Date(r.periodEnd).toLocaleDateString('en-KE')} · Ref ${r.paymentReference}`,
    amount: r.amount,
  });

  const downloadReceipt = (r: MySubscriptionReceipt) =>
    downloadReceiptPdf({
      title: 'Payment receipt',
      receiptNumber: r.receiptNumber,
      issuedAt: r.createdAt,
      status: r.status === 'confirmed' ? 'Paid' : r.status,
      billedTo: { name: profile.displayName || profile.email, email: profile.email },
      items: [subscriptionItem(r)],
      meta: [
        ['Payment method', r.paymentChannel],
        ['Reference', r.paymentReference],
        ['Plan', r.planLabel],
      ],
      fileName: `MyBoma-${r.receiptNumber}`,
    }).catch(() => toast.error('Could not create the receipt PDF. Please try again.'));

  const downloadAllReceipts = () =>
    downloadReceiptPdf({
      title: 'Purchase statement',
      receiptNumber: `STATEMENT-${new Date().toISOString().slice(0, 10)}`,
      billedTo: { name: profile.displayName || profile.email, email: profile.email },
      items: receipts.map((r) => ({ ...subscriptionItem(r), detail: `${r.receiptNumber} · ${subscriptionItem(r).detail}` })),
      meta: [['Purchases', String(receipts.length)]],
      footerNote: 'Summary of every MyBoma plan payment on your account. Individual receipts are available in Settings.',
      fileName: `MyBoma-purchases-${new Date().toISOString().slice(0, 10)}`,
    }).catch(() => toast.error('Could not create the statement PDF. Please try again.'));

  const statusText = !tier
    ? 'No plan yet'
    : profile.complimentary && active
      ? 'Complimentary · no payment needed'
      : profile.trialEndsAt && active
      ? `Free trial · ends ${new Date(profile.trialEndsAt).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Nairobi' })}`
      : !active
      ? profile.subscriptionStatus === 'pending'
        ? 'Payment pending'
        : profile.trialEndsAt
          ? 'Free trial ended'
          : 'Expired'
      : plan?.tier === 'free'
        ? 'Free plan · never expires'
        : expires
          ? `Active until ${expires.toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' })}`
          : 'Active';

  return (
    <div className="space-y-5">
      <SectionCard
        title="Current plan"
        description="All plans are prepaid and never renew automatically."
        badge={
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
              active
                ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/80 dark:bg-emerald-500/15 dark:text-emerald-300'
                : 'bg-amber-50 text-amber-800 ring-1 ring-amber-200/80 dark:bg-amber-500/15 dark:text-amber-300'
            }`}
          >
            {active ? 'Active' : profile.subscriptionStatus === 'pending' ? 'Pending' : 'Inactive'}
          </span>
        }
      >
        <div className="rounded-2xl border border-zinc-200/80 bg-zinc-50/70 p-5 dark:border-zinc-800 dark:bg-zinc-800/40">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-xl font-bold tracking-tight text-zinc-950 dark:text-white">
                  {tier?.label ?? 'No plan'}
                </h3>
                {tier && (
                  <span className="rounded-full bg-white px-2.5 py-0.5 text-xs font-semibold text-zinc-700 ring-1 ring-zinc-200 dark:bg-zinc-900 dark:text-zinc-200 dark:ring-zinc-700">
                    {formatPlanLimitSummary(tier.maxListings, tier.maxBuildings)}
                  </span>
                )}
              </div>
              <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">{statusText}</p>
              {profile.complimentary && (profile.customUnitLimit != null || profile.customBuildingLimit != null) && (
                <p className="mt-1 text-sm font-medium text-zinc-700 dark:text-zinc-200">
                  {profile.customUnitLimit === 0 ? 'Unlimited' : profile.customUnitLimit ?? tier?.maxListings ?? 'Unlimited'} units ·{' '}
                  {profile.customBuildingLimit === 0 ? 'unlimited' : profile.customBuildingLimit ?? tier?.maxBuildings ?? 'unlimited'} buildings
                </p>
              )}
              {tier && tier.maxListings !== null && currentExtra > 0 && (
                <p className="mt-1 text-sm font-medium text-zinc-700 dark:text-zinc-200">
                  {tier.maxListings + currentExtra} units: {tier.maxListings} in plan + {currentExtra} extra
                </p>
              )}
            </div>

            <div className="flex shrink-0 flex-col gap-2 sm:flex-row">
            {!profile.complimentary && canAddUnits && active && (
              <Button variant="outline" onClick={() => setAddUnitsOpen(true)} className="shrink-0">
                <Plus />
                Add units
              </Button>
            )}
            {!profile.complimentary && (
            <Button onClick={() => setOpen(true)} className="shrink-0">
              <Sparkles />
              {plan?.tier === 'free' || !tier
                ? 'Upgrade to a paid plan'
                : paidPlans.some((p) => p.monthlyPriceKes > currentMonthlyPrice)
                  ? 'Upgrade or renew plan'
                  : active
                    ? 'Renew or change plan'
                    : 'Renew plan'}
            </Button>
            )}
            </div>
          </div>

          {tier && tier.highlights.length > 0 && (
            <ul className="mt-4 grid gap-2 border-t border-zinc-200/70 pt-4 text-xs text-zinc-700 dark:border-zinc-700/70 dark:text-zinc-300 sm:grid-cols-2">
              {tier.highlights.map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-violet-600 dark:text-violet-400" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          )}

          <div className="mt-4 grid gap-3 border-t border-zinc-200/70 pt-4 dark:border-zinc-700/70 sm:grid-cols-2">
            <div>
              <p className="text-xs font-semibold text-zinc-700 dark:text-zinc-200">Your plan includes</p>
              <ul className="mt-2 space-y-1.5 text-xs text-zinc-700 dark:text-zinc-300">
                {includedPerks.length === 0 ? (
                  <li className="text-zinc-500">Rent ledger, one-tap reminders and expense tracking</li>
                ) : (
                  includedPerks.map((perk) => (
                    <li key={perk} className="flex items-start gap-2">
                      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      <span>{PLAN_PERK_LABELS[perk]}</span>
                    </li>
                  ))
                )}
              </ul>
            </div>
            {nextRank !== null && nextPerks.length > 0 && (
              <div className="rounded-xl border border-violet-200/80 bg-violet-50/60 p-3.5 dark:border-violet-500/25 dark:bg-violet-500/10">
                <p className="text-xs font-semibold text-violet-900 dark:text-violet-200">{PLAN_RANK_LABELS[nextRank]} adds</p>
                <ul className="mt-2 space-y-1.5 text-xs text-violet-950 dark:text-violet-200">
                  {nextPerks.map((perk) => (
                    <li key={perk} className="flex items-start gap-2">
                      <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-violet-600 dark:text-violet-300" />
                      <span>{PLAN_PERK_LABELS[perk]}</span>
                    </li>
                  ))}
                </ul>
                {!profile.complimentary && !profile.isDemo && (
                  <Button size="sm" variant="outline" className="mt-3" onClick={() => setOpen(true)}>
                    See {PLAN_RANK_LABELS[nextRank]}
                  </Button>
                )}
              </div>
            )}
          </div>
        </div>

        <p className="text-xs leading-5 text-zinc-500 dark:text-zinc-400">
          Upgrading preserves all your existing properties, buildings, tenants, leases, payments, receipts, and payout details. Any remaining paid days carry over automatically.
        </p>
      </SectionCard>

      <SectionCard
        title="Subscription payment receipts"
        description="Download official receipts for your MyBoma plan payments."
        badge={
          <span className="rounded-full bg-zinc-100 px-2.5 py-0.5 text-xs font-semibold tabular-nums text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
            {receipts.length}
          </span>
        }
      >
        {receipts.length > 1 && (
          <div className="mb-3 flex justify-end">
            <Button type="button" size="sm" variant="outline" onClick={downloadAllReceipts}>
              <Download /> Download all (PDF)
            </Button>
          </div>
        )}
        {receipts.length === 0 ? (
          <div className="flex items-center gap-3 rounded-xl border border-dashed border-zinc-200 p-4 text-sm text-zinc-500 dark:border-zinc-800">
            <Receipt className="h-4 w-4 shrink-0 text-zinc-400" />
            <span>No subscription payment receipts yet.</span>
          </div>
        ) : (
          <div className="divide-y divide-zinc-100 rounded-xl border border-zinc-200/80 dark:divide-zinc-800 dark:border-zinc-800">
            {receipts.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
                <div className="min-w-0">
                  <p className="truncate font-semibold text-zinc-950 dark:text-white">
                    {r.planLabel} · <span className="tabular-nums">KSh {Math.round(r.amount).toLocaleString('en-KE')}</span>
                  </p>
                  <p className="truncate text-xs text-zinc-500">
                    {r.receiptNumber} · {new Date(r.createdAt).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' })}
                  </p>
                </div>
                <Button type="button" size="sm" variant="outline" onClick={() => downloadReceipt(r)} className="shrink-0">
                  <Download /> Receipt
                </Button>
              </div>
            ))}
          </div>
        )}
      </SectionCard>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{isUpgradingPlan ? 'Upgrade your plan' : 'Change or renew your plan'}</DialogTitle>
            <DialogDescription>Pay once for the period you pick. Nothing renews automatically.</DialogDescription>
          </DialogHeader>

          <div className="flex items-start gap-2.5 rounded-xl border border-emerald-200/80 bg-emerald-50/70 px-3.5 py-2.5 text-xs leading-5 text-emerald-900 dark:border-emerald-500/25 dark:bg-emerald-500/10 dark:text-emerald-200">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span>
              <strong>Zero data loss:</strong> all your properties, buildings, tenants, leases, rent history, receipts, and saved payout details stay intact. Any remaining paid days carry over automatically.
            </span>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2">
            {paidPlans.map((t) => {
              const selected = (selectedPaidPlan?.id ?? choice.tier) === t.id;
              const isCurrent = plan?.tier === t.id;
              const isUpgradeOption = t.monthlyPriceKes > currentMonthlyPrice;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setChoice((c) => ({ ...c, tier: t.id }))}
                  aria-pressed={selected}
                  className={`rounded-xl border p-3.5 text-left transition ${
                    selected
                      ? 'border-[#5B21B6] ring-2 ring-violet-500/20 dark:border-violet-400'
                      : 'border-zinc-200 hover:border-zinc-400 dark:border-zinc-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-zinc-950 dark:text-white">{t.label}</span>
                    {isCurrent ? (
                      <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                        Current
                      </span>
                    ) : isUpgradeOption ? (
                      <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-violet-800 dark:bg-violet-500/20 dark:text-violet-200">
                        Upgrade
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-1 text-sm font-bold tabular-nums text-zinc-900 dark:text-zinc-100">
                    {formatPlanPrice(t.monthlyPriceKes)}
                    <span className="text-xs font-normal text-zinc-500">/mo</span>
                  </p>
                  <span className="mt-0.5 block text-[11px] font-medium text-zinc-600 dark:text-zinc-300">
                    {formatPlanLimitSummary(t.maxListings, t.maxBuildings)}
                  </span>
                  {planGrantsAgency(t, t.id) && (
                    <span className="mt-1 inline-block rounded bg-amber-100/80 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-500/20 dark:text-amber-200">
                      Property Manager / Agency tools
                    </span>
                  )}
                  {t.highlights.length > 0 && (
                    <span className="mt-1.5 block text-xs text-zinc-500">{t.highlights.slice(0, 3).join(' · ')}</span>
                  )}
                </button>
              );
            })}
          </div>
          <div className="grid grid-cols-3 rounded-lg bg-zinc-100 p-0.5 dark:bg-white/[0.06]">
            {BILLING_PERIODS.map((period) => (
              <button
                key={period.id}
                type="button"
                onClick={() => setChoice((c) => ({ ...c, billing: period.id }))}
                aria-pressed={choice.billing === period.id}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                  choice.billing === period.id
                    ? 'bg-white text-zinc-900 shadow-xs dark:bg-white/10 dark:text-white'
                    : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400'
                }`}
              >
                {period.months === 1 ? '1 month' : `${period.months} months`}
              </button>
            ))}
          </div>
          {renewalTakesUnits && (currentExtra > 0 || renewExtra > 0) && (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-zinc-200 px-3 py-2.5 dark:border-zinc-700">
              <div>
                <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">Extra units</p>
                <p className="text-xs text-zinc-500">On top of the plan's {selectedPaidPlan?.maxListings} units</p>
              </div>
              <div className="flex items-center gap-1">
                <Button type="button" variant="outline" size="icon" aria-label="Fewer extra units" disabled={renewExtra <= 0}
                  onClick={() => setRenewExtra((n) => Math.max(0, n - 1))}>
                  <Minus className="h-4 w-4" />
                </Button>
                <span className="w-10 text-center text-sm font-semibold tabular-nums">{renewExtra}</span>
                <Button type="button" variant="outline" size="icon" aria-label="More extra units"
                  onClick={() => setRenewExtra((n) => n + 1)}>
                  <Plus className="h-4 w-4" />
                </Button>
              </div>
            </div>
          )}
          <div className="space-y-1 text-sm text-zinc-700 dark:text-zinc-200">
            {renewalExtraUnits > 0 && (
              <p className="flex justify-between text-xs text-zinc-500">
                <span>{selectedPaidPlan?.label} plan {formatPlanPrice(renewalPlanAmount)} + {renewalExtraUnits} extra {renewalExtraUnits === 1 ? 'unit' : 'units'}</span>
                <span className="tabular-nums">{formatPlanPrice(renewalUnitsAmount)}</span>
              </p>
            )}
            <p>
              Total:{' '}
              <strong className="tabular-nums">{formatPlanPrice(renewalPlanAmount + renewalUnitsAmount)}</strong>
            </p>
          </div>
          <LandlordSubscriptionPay
            payload={{
              tier: selectedPaidPlan?.id ?? choice.tier,
              billing: choice.billing,
              extraUnits: renewalExtraUnits,
              preserveExistingDetails: true,
            }}
            phone={profile.phone}
            ctaLabel={
              isUpgradingPlan && selectedPaidPlan
                ? `Upgrade to ${selectedPaidPlan.label}`
                : isSamePlanRenewal && selectedPaidPlan
                  ? `Renew ${selectedPaidPlan.label}`
                  : selectedPaidPlan
                    ? `Switch to ${selectedPaidPlan.label}`
                    : 'Continue to payment'
            }
          />
        </DialogContent>
      </Dialog>
      <AddUnitsDialog open={addUnitsOpen} onOpenChange={setAddUnitsOpen} profile={profile} onUpgrade={() => setOpen(true)} />
    </div>
  );
}

/* Preferences ------------------------------------------------------------ */

function startPageOptions(profile: SettingsProfile) {
  const options = [{ id: 'dashboard', label: 'Home' }];
  if (profile.role === 'admin') {
    options.push(
      { id: 'registered', label: 'Users' },
      { id: 'properties', label: 'Properties' },
      { id: 'finances', label: 'Finances' },
      { id: 'tenants', label: 'Tenants' },
    );
  } else if (profile.role === 'landlord') {
    options.push({ id: 'properties', label: 'Properties' }, { id: 'tenants', label: 'Tenants' }, { id: 'finances', label: 'Finances' });
  } else if (profile.role === 'tenant') {
    options.push({ id: 'finances', label: 'Payments' }, { id: 'maintenance', label: 'Repairs' }, { id: 'notices', label: 'Notices' });
  } else if (profile.role === 'caretaker') {
    options.push({ id: 'repairs', label: 'Repairs & issues' }, { id: 'reports', label: 'Reports to landlord' }, { id: 'automations', label: 'Notifications' });
  }
  return options;
}

function PreferencesSection({ profile, personalUid }: { profile: SettingsProfile; personalUid: string }) {
  const storageKey = `myboma_default_page_${personalUid}`;
  const [startPage, setStartPage] = useState(() => {
    try {
      return localStorage.getItem(storageKey) || 'dashboard';
    } catch {
      return 'dashboard';
    }
  });
  const [pushState, setPushState] = useState<'idle' | 'asking'>('idle');
  const options = startPageOptions(profile);
  const pushSupported = typeof window !== 'undefined' && 'Notification' in window;
  const pushPermission = pushSupported ? Notification.permission : 'default';

  const changeStartPage = (value: string) => {
    setStartPage(value);
    try {
      localStorage.setItem(storageKey, value);
      toast.success('Start page saved');
    } catch {
      toast.error('Could not save this preference on this device.');
    }
  };

  const enablePush = async () => {
    setPushState('asking');
    try {
      await promptForPush();
    } finally {
      setPushState('idle');
    }
  };

  return (
    <SectionCard title="Preferences & alerts" description="Customize your start screen and push notifications on this device.">
      <Field label="Open this page after signing in" htmlFor="pref-start" className="max-w-md">
        <select
          id="pref-start"
          value={startPage}
          onChange={(e) => changeStartPage(e.target.value)}
          className="h-11 w-full rounded-xl border border-zinc-200 bg-white px-3 text-sm text-zinc-950 focus:outline-none focus:ring-2 focus:ring-zinc-950/20 dark:border-zinc-700 dark:bg-zinc-900 dark:text-white"
        >
          {options.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))}
        </select>
      </Field>

      <div className="flex flex-wrap items-center justify-between gap-4 border-t border-zinc-100 pt-5 dark:border-zinc-800">
        <div>
          <p className="text-sm font-semibold text-zinc-950 dark:text-white">Phone and browser alerts</p>
          <p className="mt-0.5 text-xs text-zinc-500">
            {pushPermission === 'granted'
              ? 'Enabled on this device.'
              : pushPermission === 'denied'
                ? 'Blocked in browser settings. Enable notifications for this site to receive instant alerts.'
                : 'Get rent confirmations, deposit updates, and repair alerts immediately.'}
          </p>
        </div>
        {pushPermission === 'granted' ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
            <CheckCircle2 className="h-3.5 w-3.5" /> On
          </span>
        ) : pushPermission !== 'denied' ? (
          <Button variant="outline" onClick={enablePush} disabled={pushState === 'asking'}>
            {pushState === 'asking' ? <Loader2 className="animate-spin" /> : <Bell />} Turn on
          </Button>
        ) : null}
      </div>

      <BiometricToggle />

      <p className="border-t border-zinc-100 pt-4 text-xs text-zinc-500 dark:border-zinc-800">
        Email receipts, move-out statements, and rent reminders stay enabled automatically so you never miss a payment record.
      </p>
    </SectionCard>
  );
}

/* Branding (read-only summary; configured exclusively by Super Admin) ---- */

function ReadOnlyBrandingSection({ profile }: { profile: SettingsProfile }) {
  const [branding, setBranding] = useState<{
    name?: string;
    brandLogoUrl?: string | null;
    brandPrimaryColor?: string | null;
    brandSecondaryColor?: string | null;
    brandFont?: string | null;
  } | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!profile.platformId) {
      setLoading(false);
      return;
    }
    getPlatformBranding(profile.platformId)
      .then((data) => setBranding(data))
      .catch(() => undefined)
      .finally(() => setLoading(false));
  }, [profile.platformId]);

  if (loading) {
    return (
      <SectionCard title="Workspace whitelabel branding">
        <div className="h-16 animate-pulse rounded-xl bg-zinc-100 dark:bg-zinc-800" />
      </SectionCard>
    );
  }
  if (!branding) return null;
  const fontOption = getBrandFontOption(branding.brandFont);

  return (
    <SectionCard
      title="Workspace whitelabel branding"
      description="Custom logo, colors, and font are managed exclusively by the MyBoma Super Admin."
    >
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-4 dark:border-zinc-800 dark:bg-zinc-800/40">
        <div className="flex items-center gap-3">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-zinc-200 bg-white dark:border-zinc-700 dark:bg-zinc-900">
            {branding.brandLogoUrl ? (
              <img src={resolveMediaUrl(branding.brandLogoUrl)} alt="" className="h-full w-full object-contain p-1" />
            ) : (
              <Building2 className="h-5 w-5 text-zinc-400" />
            )}
          </span>
          <div>
            <p className="text-sm font-bold text-zinc-950 dark:text-white">{branding.name || 'Custom workspace'}</p>
            <p className="text-xs text-zinc-500">Font: {fontOption.label}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {branding.brandPrimaryColor && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-2.5 py-1 text-xs font-mono text-zinc-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200">
              <span className="h-3 w-3 rounded-full" style={{ backgroundColor: branding.brandPrimaryColor }} />
              {branding.brandPrimaryColor}
            </span>
          )}
          {branding.brandSecondaryColor && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-2.5 py-1 text-xs font-mono text-zinc-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200">
              <span className="h-3 w-3 rounded-full" style={{ backgroundColor: branding.brandSecondaryColor }} />
              {branding.brandSecondaryColor}
            </span>
          )}
        </div>
      </div>
    </SectionCard>
  );
}
