import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import '@fontsource-variable/geist';
import './sentry';
import App from './App.tsx';
import ErrorBoundary from './components/ErrorBoundary';
import { ThemeProvider } from './components/ThemeProvider';
import './index.css';
import { Capacitor } from '@capacitor/core';
import { authStorageReady } from './lib/auth-client';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from './lib/queryClient';
import BiometricLock from './components/onboarding/BiometricLock';
import { crossHostRedirect } from './lib/siteHosts';

if (Capacitor.isNativePlatform()) {
  // Native-only, so the updater plugin is loaded on demand and stays out of the web bundle.
  void import('@capgo/capacitor-updater')
    .then(({ CapacitorUpdater }) => CapacitorUpdater.notifyAppReady())
    .catch(() => undefined); /* ignore updater init issues so they never block startup */
  // Fetch the website's current build in the background so the app matches it.
  void import('./lib/liveUpdate').then(({ checkForLiveUpdate }) => checkForLiveUpdate());

  // Android back button: step back through in-app pages (each one is a history entry), and
  // only leave the app from the first page. Without a listener Android closes the app outright.
  void import('@capacitor/app')
    .then(({ App: NativeApp }) =>
      NativeApp.addListener('backButton', ({ canGoBack }) => {
        if (canGoBack && window.history.state?.mbDepth > 0) window.history.back();
        else if (canGoBack && !window.history.state?.mbTab) window.history.back();
        else void NativeApp.minimizeApp();
      }),
    )
    .catch(() => undefined);
}

// An earlier build registered a PWA service worker (sw.ts) that keeps serving stale assets
// and logs errors. This build ships no app service worker, so remove any leftover ones —
// except OneSignal's push worker.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker
    .getRegistrations()
    .then((registrations) =>
      registrations
        .filter((registration) => !registration.active?.scriptURL.includes('OneSignal'))
        .forEach((registration) => void registration.unregister()),
    )
    .catch(() => undefined);
}

let appMounted = false;

const showBootErrorScreen = (detail?: string) => {
  if (appMounted) return;
  const rootEl = document.getElementById('root');
  if (!rootEl) return;
  const safeDetail = detail
    ? String(detail)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .slice(0, 260)
    : '';
  rootEl.innerHTML =
    '<div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;font-family:system-ui,-apple-system,sans-serif;background:#ffffff;color:#111111;text-align:center;"><div style="max-width:340px;">' +
    '<h2 style="font-size:18px;font-weight:700;margin:0 0 8px;">MyBoma could not start</h2>' +
    '<p style="font-size:13px;color:#52525b;margin:0 0 14px;">Please tap reload to try again.</p>' +
    (safeDetail
      ? '<pre style="text-align:left;font-size:11px;line-height:1.4;background:#f4f4f5;color:#3f3f46;padding:10px;border-radius:8px;overflow:auto;max-height:120px;margin:0 0 14px;white-space:pre-wrap;word-break:break-word;">' +
        safeDetail +
        '</pre>'
      : '') +
    '<button type="button" id="myboma-boot-reload" style="background:#5B21B6;color:#fff;border:0;border-radius:8px;height:36px;padding:0 14px;font-weight:500;font-size:14px;cursor:pointer;">Reload</button>' +
    '</div></div>';
  document.getElementById('myboma-boot-reload')?.addEventListener('click', () => window.location.reload());
};

window.addEventListener('error', (event) => {
  if (!appMounted) {
    showBootErrorScreen(event.message || String(event.error || 'Startup error'));
  }
});

window.addEventListener('unhandledrejection', (event) => {
  if (!appMounted) {
    const reason = event.reason instanceof Error ? event.reason.message : String(event.reason || '');
    if (reason) showBootErrorScreen(reason);
  }
});

// The website and the app live on separate hosts (lib/siteHosts.ts): send links that belong to
// the other one there before rendering anything.
const otherHost = crossHostRedirect(new URL(window.location.href));

const renderApp = () => {
  if (otherHost) {
    window.location.replace(otherHost);
    return;
  }
  const rootEl = document.getElementById('root');
  if (!rootEl) return;
  try {
    createRoot(rootEl).render(
      <StrictMode>
        <ErrorBoundary>
          <QueryClientProvider client={queryClient}>
            <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false}>
              {/* Native-only fingerprint / face lock; renders the app as-is on the web. */}
              <BiometricLock>
                <App />
              </BiometricLock>
            </ThemeProvider>
          </QueryClientProvider>
        </ErrorBoundary>
      </StrictMode>,
    );
    appMounted = true;
  } catch (err) {
    console.error('[boot] Failed to mount MyBoma:', err);
    showBootErrorScreen(err instanceof Error ? err.message : String(err));
  }
};

// Native: wait briefly for the OS keystore bearer token, with a hard timeout so a slow or
// unavailable native plugin can never leave the WebView on a blank screen.
void Promise.race([
  authStorageReady.catch(() => undefined),
  new Promise<void>((resolve) => setTimeout(resolve, 600)),
]).finally(renderApp);
