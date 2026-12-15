/**
 * Keeps the Android app on the same web build as the website. Each deploy packages the
 * built web app as a zip (deploy/deploy.sh); on launch the app asks the API which build is
 * current and, if it is running a different one, downloads it in the background and
 * switches to it the next time the app is reopened. The APK itself only has to change when
 * native code (plugins, permissions) changes.
 */
import { apiBaseUrl } from './api';

/** Baked in at build time; the deploy sets it to the commit it built. */
const RUNNING_BUILD = (import.meta.env.VITE_APP_BUILD_ID || 'dev').trim();

export async function checkForLiveUpdate() {
  try {
    const res = await fetch(`${apiBaseUrl()}/api/public/app-bundle`, { cache: 'no-store' });
    if (res.status !== 200) return;
    const latest = (await res.json()) as { version?: string; url?: string };
    if (!latest.version || !latest.url || latest.version === RUNNING_BUILD) return;

    const { CapacitorUpdater } = await import('@capgo/capacitor-updater');
    const { bundles } = await CapacitorUpdater.list();
    let bundle = bundles.find((b) => b.version === latest.version && b.status !== 'error');
    if (!bundle) bundle = await CapacitorUpdater.download({ url: latest.url, version: latest.version });
    // Applied when the app next goes to the background and comes back, never mid-task.
    await CapacitorUpdater.next({ id: bundle.id });

    // Drop older downloaded builds so they don't pile up on the phone.
    const { bundle: current } = await CapacitorUpdater.current();
    for (const old of bundles) {
      if (old.id !== bundle.id && old.id !== current.id && old.id !== 'builtin') {
        await CapacitorUpdater.delete({ id: old.id }).catch(() => undefined);
      }
    }
  } catch {
    /* offline or the updater is unavailable: keep running the current build */
  }
}
