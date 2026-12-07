import { useEffect, useState } from 'react';
import { Capacitor, registerPlugin } from '@capacitor/core';

/** Native FLAG_SECURE switch (frontend/android/.../PrivacyScreenPlugin.java). */
const PrivacyScreen = registerPlugin<{ enable: () => Promise<void>; disable: () => Promise<void> }>('PrivacyScreen');

/**
 * Discourages capturing the demo workspace.
 *
 * - Android app: FLAG_SECURE, so the OS blocks screenshots and screen recording (recordings
 *   show a black screen) and hides the app in the recents switcher.
 * - Browsers can't block OS screenshots or screen recorders, so the web gets deterrents only:
 *   a tiled "DEMO" watermark, the page blurs whenever the window loses focus (e.g. when a
 *   snipping or recording tool takes over), Print Screen blanks the view and the clipboard,
 *   printing is blank, and right-click / text selection are off.
 */
export default function DemoGuard() {
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
      void PrivacyScreen.enable().catch(() => undefined);
      return () => void PrivacyScreen.disable().catch(() => undefined);
    }

    const hide = () => setHidden(true);
    const show = () => setHidden(false);
    const onVisibility = () => (document.hidden ? hide() : show());
    const onKey = (event: KeyboardEvent) => {
      const isPrintScreen = event.key === 'PrintScreen';
      // macOS (Cmd+Shift+3/4/5) and Windows Snipping Tool (Win+Shift+S) shortcuts.
      const isCaptureCombo = (event.metaKey && event.shiftKey && ['3', '4', '5', 's', 'S'].includes(event.key));
      if (!isPrintScreen && !isCaptureCombo) return;
      hide();
      void navigator.clipboard?.writeText('').catch(() => undefined);
      window.setTimeout(show, 1500);
    };
    const block = (event: Event) => event.preventDefault();

    document.documentElement.classList.add('demo-guard');
    window.addEventListener('blur', hide);
    window.addEventListener('focus', show);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    document.addEventListener('contextmenu', block);
    document.addEventListener('copy', block);
    return () => {
      document.documentElement.classList.remove('demo-guard');
      window.removeEventListener('blur', hide);
      window.removeEventListener('focus', show);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
      document.removeEventListener('contextmenu', block);
      document.removeEventListener('copy', block);
    };
  }, []);

  if (Capacitor.isNativePlatform()) return null;
  return (
    <>
      <div aria-hidden className="demo-watermark pointer-events-none fixed inset-0 z-[60]" />
      {hidden && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-zinc-950/70 backdrop-blur-2xl">
          <p className="rounded-xl bg-white px-4 py-2 text-sm font-semibold text-zinc-900">Demo paused. Click to continue.</p>
        </div>
      )}
    </>
  );
}
