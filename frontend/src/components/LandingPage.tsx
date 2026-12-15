import { APP_ORIGIN, appAuthUrl, hostRole } from '../lib/siteHosts';
import { lazy, Suspense, useState, useEffect, useRef } from 'react';
import { toast } from 'sonner';
import {
  GetStarted,
  LandingHero,
  LandlordFeatures,
  ListingsSection,
  PricingPreviewSection,
  PublicFaqSection,
  RentCollectionStrip,
  TrustGuaranteesStrip,
} from './landing/LandingSections';
import { SEARCH_EVENT } from './search/searchEvents';
import { SHOW_SAVED_EVENT } from './PublicNavbar';
import AuthDialog from './auth/LazyAuthDialog';
import type { AuthIntent } from './auth/AuthDialog';
import {unsubscribeFromWaitlist} from '../lib/waitlist';
import { startDemoSession } from '../lib/api';
import { Capacitor } from '@capacitor/core';
import { tenantConfig } from '../config/tenant';
import { shouldShowWelcome, type WelcomeChoice } from './onboarding/welcome';

const HunterDashboard = lazy(() => import('./HunterDashboard'));
const WelcomeScreens = lazy(() => import('./onboarding/WelcomeScreens'));

const ListingsSkeleton = () => (
  <div className="grid grid-cols-2 gap-4 px-2 py-8 sm:grid-cols-3 lg:grid-cols-4">
    {[0, 1, 2, 3].map((i) => (
      <div key={i} className="space-y-2.5">
        <div className="aspect-[4/3] animate-pulse rounded-2xl bg-zinc-100" />
        <div className="h-4 w-3/4 animate-pulse rounded bg-zinc-100" />
        <div className="h-3 w-1/2 animate-pulse rounded bg-zinc-100/70" />
      </div>
    ))}
  </div>
);

// Move PWA prompt to module level so it persists across renders
let _pwaPromptEvent: any = null;

interface LandingPageProps {
  isAuthOpen: boolean;
  setIsAuthOpen: (open: boolean) => void;
  externalAuthIntent?: AuthIntent;
}

export default function LandingPage({ isAuthOpen, setIsAuthOpen, externalAuthIntent }: LandingPageProps) {
  const isNative = Capacitor.isNativePlatform();
  const [propertyFilter, setPropertyFilter] = useState('all');
  const [listingSearch, setListingSearch] = useState('');
  const [mobileSearchTerm, setMobileSearchTerm] = useState('');
  const [pwaPrompt, setPwaPrompt] = useState<any>(null);
  const [pwaVisible, setPwaVisible] = useState(false);
  const pwaTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [showWelcome, setShowWelcome] = useState(() => isNative && shouldShowWelcome());
  // House hunters from the intro get a lighter sign-in nudge instead of the full welcome card.
  const [browsingFirst, setBrowsingFirst] = useState(false);

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      _pwaPromptEvent = e;
      setPwaPrompt(e);
      pwaTimerRef.current = setTimeout(() => setPwaVisible(true), 3000);
    };
    window.addEventListener('beforeinstallprompt', handler as EventListener);
    // If already captured from a previous mount
    if (_pwaPromptEvent) {
      setPwaPrompt(_pwaPromptEvent);
      pwaTimerRef.current = setTimeout(() => setPwaVisible(true), 3000);
    }
    return () => {
      window.removeEventListener('beforeinstallprompt', handler as EventListener);
      if (pwaTimerRef.current) clearTimeout(pwaTimerRef.current);
    };
  }, []);

  const handlePwaInstall = async () => {
    if (!pwaPrompt) return;
    pwaPrompt.prompt();
    const { outcome } = await pwaPrompt.userChoice;
    _pwaPromptEvent = null;
    setPwaVisible(false);
    setPwaPrompt(null);
    if (outcome === 'accepted') {
      toast.success(`${tenantConfig.appName} is installing on your device.`);
    }
  };

  const handlePwaInstallClick = async () => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      ('standalone' in window.navigator && Boolean((window.navigator as Navigator & {standalone?: boolean}).standalone));

    if (isStandalone) {
      toast.info(`${tenantConfig.appName} is already installed on this device.`);
      return;
    }

    if (pwaPrompt) {
      await handlePwaInstall();
      return;
    }

    toast.info(
      `Install ${tenantConfig.appName} from your browser menu. On iPhone, tap Share then 'Add to Home Screen'. On Android or desktop, choose 'Install App' or 'Add to Home Screen'.`,
      {duration: 7000},
    );
  };

  const handlePwaDismiss = () => {
    setPwaVisible(false);
    // Don't show again this session
    if (pwaTimerRef.current) clearTimeout(pwaTimerRef.current);
  };

  const [authIntent, setAuthIntent] = useState<AuthIntent>(externalAuthIntent ?? { mode: 'signin' });

  useEffect(() => {
    if (externalAuthIntent) setAuthIntent(externalAuthIntent);
  }, [externalAuthIntent]);

  useEffect(() => {
    const url = new URL(window.location.href);
    const unsubscribeToken = url.searchParams.get('unsubscribe');
    if (!unsubscribeToken) return;

    url.searchParams.delete('unsubscribe');
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    void unsubscribeFromWaitlist({token: unsubscribeToken})
      .then(() => toast.success(`You have been unsubscribed from ${tenantConfig.appName} emails.`))
      .catch((error: Error) => toast.error(error.message));
  }, []);

  // On the website (myboma.org) signing in and up happens on the app host (lib/siteHosts.ts).
  const openAuth = (intent: AuthIntent) => {
    if (hostRole() === 'site') {
      window.location.assign(appAuthUrl(intent));
      return;
    }
    setAuthIntent(intent);
    setIsAuthOpen(true);
  };

  const openLandlordSignup = () => openAuth({ mode: 'signup', role: 'landlord' });

  const openSignIn = () => openAuth({ mode: 'signin' });

  const openSignUp = () => openAuth({ mode: 'signup' });

  const finishWelcome = (choice: WelcomeChoice) => {
    setShowWelcome(false);
    if (choice === 'landlord') openLandlordSignup();
    else if (choice === 'signin') openSignIn();
    else setBrowsingFirst(true);
  };

  // A sign-in opened from elsewhere (deep link, navbar) takes over from the intro for now.
  useEffect(() => {
    if (isAuthOpen) setShowWelcome(false);
  }, [isAuthOpen]);

  const scrollToHomes = () => document.getElementById('homes')?.scrollIntoView({ behavior: 'smooth' });
  /** Signs in to the shared read-only demo landlord account and opens its dashboard. */
  const tryDemo = async () => {
    if (hostRole() === 'site') {
      window.location.assign(`${APP_ORIGIN}/demo`);
      return;
    }
    const pending = toast.loading('Opening the live demo…');
    try {
      await startDemoSession();
      window.location.assign('/');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The demo could not be opened.', { id: pending });
    }
  };

  // Crawlable entry points (search-result sitelinks): /login and /signup.
  useEffect(() => {
    const path = window.location.pathname.replace(/\/+$/, '');
    if (path === '/login') openSignIn();
    else if (path === '/signup') openLandlordSignup();
  }, []);

  // "Create free account" from the demo lands here with the landlord sign-up open.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get('signup') !== 'landlord') return;
    url.searchParams.delete('signup');
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    setAuthIntent({ mode: 'signup', role: 'landlord' });
    setIsAuthOpen(true);
  }, [setIsAuthOpen]);

  // Navbar search: "Show all results" filters the listings here (or arrives as ?q= from another page).
  useEffect(() => {
    const show = (query: string) => {
      setListingSearch(query);
      setPropertyFilter('all');
      requestAnimationFrame(() => scrollToHomes());
    };
    const params = new URLSearchParams(window.location.search);
    const initial = params.get('q');
    const openSaved = params.get('saved');
    const hashId = window.location.hash.replace(/^#/, '');
    if (initial) {
      show(initial);
      const url = new URL(window.location.href);
      url.searchParams.delete('q');
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    } else if (openSaved) {
      setPropertyFilter('saved');
      const url = new URL(window.location.href);
      url.searchParams.delete('saved');
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
      requestAnimationFrame(() => scrollToHomes());
    } else if (hashId) {
      requestAnimationFrame(() => document.getElementById(hashId)?.scrollIntoView({ behavior: 'smooth' }));
    }
    const onSearch = (event: Event) => show(String((event as CustomEvent<string>).detail ?? ''));
    const onShowSaved = () => {
      setPropertyFilter('saved');
      setListingSearch('');
      requestAnimationFrame(() => scrollToHomes());
    };
    window.addEventListener(SEARCH_EVENT, onSearch);
    window.addEventListener(SHOW_SAVED_EVENT, onShowSaved);
    return () => {
      window.removeEventListener(SEARCH_EVENT, onSearch);
      window.removeEventListener(SHOW_SAVED_EVENT, onShowSaved);
    };
  }, []);

  return (
    <div className="flex min-h-screen flex-col overflow-x-hidden bg-white selection:bg-violet-200 selection:text-violet-950">
      {isNative ? (
        <section className="container mx-auto px-3 pb-8 pt-[calc(var(--sat)+5rem)] sm:px-4">
          {browsingFirst ? (
            <div className="mb-5 flex items-center justify-between gap-3 rounded-2xl bg-violet-50 px-4 py-3">
              <p className="text-sm text-violet-950">Sign in to save homes and message landlords.</p>
              <button
                type="button"
                onClick={openSignIn}
                className="inline-flex h-9 shrink-0 items-center rounded-full bg-[#5B21B6] px-4 text-xs font-semibold text-white transition active:scale-[0.97]"
              >
                Sign in
              </button>
            </div>
          ) : (
            <div className="mb-5 rounded-3xl bg-[#5B21B6] p-5 text-white shadow-lg shadow-violet-900/15">
              <h1 className="text-[1.35rem] font-extrabold leading-tight tracking-tight">Find your next home</h1>
              <p className="mt-1.5 text-sm text-white/75">Browse homes for rent. Landlords can manage rentals here too.</p>
              <div className="mt-5 grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={openSignIn}
                  className="inline-flex h-12 items-center justify-center rounded-2xl bg-white text-sm font-semibold text-[#5B21B6] transition active:scale-[0.98]"
                >
                  Sign in
                </button>
                <button
                  type="button"
                  onClick={openSignUp}
                  className="inline-flex h-12 items-center justify-center rounded-2xl border border-white/25 bg-white/10 text-sm font-semibold text-white transition active:scale-[0.98]"
                >
                  Create account
                </button>
              </div>
            </div>
          )}
          <Suspense fallback={<ListingsSkeleton />}>
            <HunterDashboard
              profile={null}
              onLoginRequired={() => setIsAuthOpen(true)}
              activeTab={propertyFilter}
              setActiveTab={setPropertyFilter}
              variant="embedded"
            />
          </Suspense>
        </section>
      ) : (
        <>
          <LandingHero
            onBrowse={scrollToHomes}
            onStartLandlord={() => openLandlordSignup()}
            onExploreDemo={() => void tryDemo()}
            onSearch={(query) => {
              setListingSearch(query);
              setPropertyFilter('all');
              requestAnimationFrame(() => scrollToHomes());
            }}
          />
          <TrustGuaranteesStrip />
          <ListingsSection>
            <Suspense fallback={<ListingsSkeleton />}>
              <HunterDashboard
                profile={null}
                onLoginRequired={() => setIsAuthOpen(true)}
                activeTab={propertyFilter}
                setActiveTab={setPropertyFilter}
                externalSearchTerm={listingSearch}
                onExternalSearchChange={setListingSearch}
                variant="embedded"
                previewLimit={12}
              />
            </Suspense>
          </ListingsSection>
          <LandlordFeatures onStartLandlord={() => openLandlordSignup()} />
          <RentCollectionStrip />
          <PricingPreviewSection onStartLandlord={() => openLandlordSignup()} />
          <PublicFaqSection />
          <GetStarted onStartLandlord={() => openLandlordSignup()} onSignIn={openSignIn} />
        </>
      )}

      {showWelcome && (
        <Suspense fallback={<div className="fixed inset-0 z-[100] bg-white" />}>
          <WelcomeScreens onDone={finishWelcome} />
        </Suspense>
      )}

      <AuthDialog
        open={isAuthOpen}
        intent={authIntent}
        onOpenChange={(open) => {
          setIsAuthOpen(open);
          // The navbar's Sign in button opens the dialog without an intent, so default back to sign-in.
          if (!open) setAuthIntent({ mode: 'signin' });
        }}
      />
    </div>
  );
}
