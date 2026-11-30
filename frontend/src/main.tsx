import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import '@fontsource-variable/geist';
import './sentry';
import App from './App.tsx';
import ErrorBoundary from './components/ErrorBoundary';
import { ThemeProvider } from './components/ThemeProvider';
import './index.css';
import { Capacitor } from '@capacitor/core';
import { CapacitorUpdater } from '@capgo/capacitor-updater';
import { authStorageReady } from './lib/auth-client';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from './lib/queryClient';

if (Capacitor.isNativePlatform()) {
  try {
    void Promise.resolve(CapacitorUpdater.notifyAppReady()).catch(() => undefined);
  } catch {
    /* ignore updater init issues so they never block startup */
  }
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

const renderApp = () => {
  const rootEl = document.getElementById('root');
  if (!rootEl) return;
  try {
    createRoot(rootEl).render(
      <StrictMode>
        <ErrorBoundary>
          <QueryClientProvider client={queryClient}>
            <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false}>
              <App />
            </ThemeProvider>
          </QueryClientProvider>
        </ErrorBoundary>
      </StrictMode>,
    );
  } catch (err) {
    console.error('[boot] Failed to mount MyBoma:', err);
    rootEl.innerHTML =
      '<div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;font-family:system-ui,sans-serif;background:#fafafa;color:#18181b;text-align:center;"><div><h2 style="font-size:18px;font-weight:700;margin:0 0 8px;">MyBoma could not start</h2><p style="font-size:13px;color:#52525b;margin:0 0 16px;">Please tap reload to try again.</p><button onclick="window.location.reload()" style="background:#5B21B6;color:#fff;border:0;border-radius:10px;padding:10px 20px;font-weight:600;font-size:14px;">Reload</button></div></div>';
  }
};

// Native: wait briefly for the OS keystore bearer token, with a hard timeout so a slow or
// unavailable native plugin can never leave the WebView on a blank screen.
void Promise.race([
  authStorageReady.catch(() => undefined),
  new Promise<void>((resolve) => setTimeout(resolve, 1500)),
]).finally(renderApp);
