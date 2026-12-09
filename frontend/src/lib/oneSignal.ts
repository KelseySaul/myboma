import { Capacitor } from '@capacitor/core';

// Both SDKs are loaded on demand inside initializeOneSignal() so neither is in the startup
// bundle; every other function only touches them after the matching *Initialized flag is set.
type OneSignalNativeSdk = typeof import('@onesignal/capacitor-plugin').default;
type OneSignalWebSdk = typeof import('react-onesignal').default;
let OneSignalNative: OneSignalNativeSdk | null = null;
let OneSignalWeb: OneSignalWebSdk | null = null;

const loadNativeSdk = async () => (OneSignalNative ??= (await import('@onesignal/capacitor-plugin')).default);
const loadWebSdk = async () => (OneSignalWeb ??= (await import('react-onesignal')).default);

const APP_ID = '16fe44a9-e285-4d7d-85f0-8b82014b9a71';

let nativeInitialized = false;
let webInitialized = false;
let webInitFailed = false;
let webInitPromise: Promise<void> | null = null;
let readySubscriptionId: string | null = null;
let hasIdentityToSync = false;
let desiredExternalId: string | null = null;
const subscriptionHandlers = new Set<(id: string) => void>();

const hasServerSubscriptionId = (id: string | null | undefined) => Boolean(id && !id.startsWith('local-'));

const notifySubscriptionReady = (id: string | null | undefined) => {
  if (!hasServerSubscriptionId(id)) return;
  readySubscriptionId = id!;
  subscriptionHandlers.forEach((handler) => handler(id!));
};

const setInAppMessageTrigger = () => {
  if (Capacitor.isNativePlatform()) {
    if (!nativeInitialized || !OneSignalNative) return Promise.resolve();
    try {
      return Promise.resolve(
        OneSignalNative.InAppMessages.addTrigger('ai_implementation_campaign_email_journey', 'true'),
      ).catch(() => undefined);
    } catch {
      return Promise.resolve();
    }
  }
  if (!webInitialized || webInitFailed || !OneSignalWeb) return Promise.resolve();
  return Promise.resolve((OneSignalWeb as any).InAppMessages?.addTrigger('ai_implementation_campaign_email_journey', 'true'));
};

const applyIdentity = async () => {
  if (Capacitor.isNativePlatform()) {
    if (!nativeInitialized || !OneSignalNative) return;
    try {
      if (desiredExternalId) await OneSignalNative.login(desiredExternalId);
      else await OneSignalNative.logout();
    } catch {
      /* never block auth flows on push SDK sync */
    }
    return;
  }
  if (!webInitialized || webInitFailed || !OneSignalWeb) return;
  try {
    if (desiredExternalId) await OneSignalWeb.login(desiredExternalId);
    else await OneSignalWeb.logout();
  } catch {
    /* OneSignal Web SDK can throw if origin is not yet configured; fail silently */
  }
};

/** Initialise exactly once and retain a push-subscription observer for the app lifetime. */
export async function initializeOneSignal() {
  if (Capacitor.isNativePlatform()) {
    if (nativeInitialized) return;
    try {
      const sdk = await loadNativeSdk();
      if (nativeInitialized) return;
      await sdk.initialize(APP_ID);
      nativeInitialized = true;
      if (hasIdentityToSync) await applyIdentity();

      sdk.User.pushSubscription.addEventListener('change', (event) => {
        if (event.current.optedIn) void setInAppMessageTrigger();
        notifySubscriptionReady(event.current.id);
      });
      notifySubscriptionReady(await sdk.User.pushSubscription.getIdAsync());
    } catch {
      /* native push plugin optional — never break login or startup */
    }
    return;
  }

  if (webInitialized || webInitFailed) return;
  if (webInitPromise) return webInitPromise;

  webInitPromise = (async () => {
    let sdk: OneSignalWebSdk;
    try {
      sdk = await loadWebSdk();
      await sdk.init({appId: APP_ID, allowLocalhostAsSecureOrigin: true});
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error ?? '');
      // Domain mismatch (e.g. OneSignal dashboard still configured for an older URL) or
      // blocked service worker: disable OneSignal Web cleanly for this session so login/logout
      // never cascade into SDK TypeErrors.
      webInitFailed = true;
      webInitialized = false;
      if (import.meta.env.DEV && msg.includes('Can only be used on:')) {
        console.info(`[OneSignal] Web push inactive on ${window.location.origin} (${msg}). Using browser notifications instead.`);
      }
      return;
    }

    webInitialized = true;
    if (hasIdentityToSync) await applyIdentity();

    try {
      const subscription = sdk.User?.PushSubscription;
      if (subscription) {
        subscription.addEventListener('change', (event) => {
          if (event.current.optedIn) void setInAppMessageTrigger();
          notifySubscriptionReady(event.current.id);
        });
        if (subscription.optedIn) void setInAppMessageTrigger();
        notifySubscriptionReady(subscription.id);
      }
    } catch {
      /* ignore push subscription observer errors */
    }
  })().finally(() => {
    webInitPromise = null;
  });

  return webInitPromise;
}

/** Subscribe to a real OneSignal device ID. A local placeholder is deliberately ignored. */
export function onPushSubscriptionReady(handler: (id: string) => void) {
  subscriptionHandlers.add(handler);
  if (readySubscriptionId) handler(readySubscriptionId);
  return () => subscriptionHandlers.delete(handler);
}

export async function promptForPush() {
  if (Capacitor.isNativePlatform()) {
    if (!nativeInitialized || !OneSignalNative) return false;
    try {
      return await OneSignalNative.Notifications.requestPermission(true);
    } catch {
      return false;
    }
  }
  if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'default') {
    await Notification.requestPermission().catch(() => undefined);
  }
  if (!webInitialized || webInitFailed || !OneSignalWeb) return false;
  await OneSignalWeb.Slidedown?.promptPush().catch(() => undefined);
  return true;
}

/** Shows a real OS browser push banner when the user has granted browser notification permission. */
export function showBrowserPushNotification(title: string, body?: string | null) {
  if (Capacitor.isNativePlatform()) return;
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  try {
    new Notification(title, {
      body: body || undefined,
      icon: '/bomalog.webp',
      badge: '/bomalog.webp',
    });
  } catch {
    /* ignore browsers that require a ServiceWorker registration for new Notification() */
  }
}

/** Keep OneSignal's external ID aligned with the backend notification target (users.uid). */
export async function syncOneSignalIdentity(uid: string | null) {
  hasIdentityToSync = true;
  desiredExternalId = uid;
  await applyIdentity();
}
