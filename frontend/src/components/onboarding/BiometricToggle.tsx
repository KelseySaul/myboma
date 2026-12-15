import { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { toast } from 'sonner';
import {
  authenticateBiometric,
  biometricLabel,
  getBiometricAvailability,
  isBiometricLockEnabled,
  setBiometricLockEnabled,
  type BiometricKind,
} from '../../lib/biometric';

/**
 * Settings row for the native app lock. Renders nothing on the web or on phones without
 * fingerprint / face unlock set up. Turning it on asks for the fingerprint / face once first.
 */
export default function BiometricToggle() {
  const [kind, setKind] = useState<BiometricKind | null>(null);
  const [enabled, setEnabled] = useState(isBiometricLockEnabled);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let cancelled = false;
    void getBiometricAvailability().then((result) => {
      if (!cancelled && result.available) setKind(result.kind);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!kind) return null;
  const label = biometricLabel(kind);

  const toggle = async () => {
    if (enabled) {
      setBiometricLockEnabled(false);
      setEnabled(false);
      toast.success('App lock turned off');
      return;
    }
    setBusy(true);
    const result = await authenticateBiometric('Turn on app lock');
    setBusy(false);
    if (!result.ok) {
      if (!result.cancelled) toast.error(result.message);
      return;
    }
    setBiometricLockEnabled(true);
    setEnabled(true);
    toast.success(`The app will ask for your ${label} when it opens`);
  };

  return (
    <div className="flex items-center justify-between gap-4 border-t border-zinc-100 pt-5 dark:border-zinc-800">
      <div>
        <p className="text-sm font-semibold text-zinc-950 dark:text-white">Unlock with {label}</p>
        <p className="mt-0.5 text-xs text-zinc-500">Ask for your {label} when the app opens or after a minute away.</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        aria-label={`Unlock with ${label}`}
        disabled={busy}
        onClick={() => void toggle()}
        className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors disabled:opacity-60 ${enabled ? 'bg-[#5B21B6]' : 'bg-zinc-300 dark:bg-zinc-700'}`}
      >
        <span
          className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${enabled ? 'translate-x-6' : 'translate-x-1'}`}
        />
      </button>
    </div>
  );
}
