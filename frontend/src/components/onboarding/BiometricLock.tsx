import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Capacitor } from '@capacitor/core';
import { Fingerprint, Loader2, ScanFace } from 'lucide-react';
import {
  authenticateBiometric,
  getBiometricAvailability,
  isBiometricLockEnabled,
  type BiometricKind,
} from '../../lib/biometric';
import { authClient, clearStoredToken } from '../../lib/auth-client';
import { clearQueryCache } from '../../lib/queryClient';
import { tenantConfig } from '../../config/tenant';

const SESSION_HINT_KEY = 'myboma_signed_in';
/** Coming back after this long in the background asks for the fingerprint / face again. */
const RELOCK_AFTER_MS = 60_000;

const hasSessionHint = () => {
  try {
    return localStorage.getItem(SESSION_HINT_KEY) === '1';
  } catch {
    return false;
  }
};

const shouldLock = () => Capacitor.isNativePlatform() && isBiometricLockEnabled() && hasSessionHint();

type Status = 'prompting' | 'failed';

/**
 * Native-only app lock. Wraps the app and, when the user turned on biometric unlock in Settings,
 * covers it with a full-screen lock on start and after more than a minute in the background.
 * The app keeps loading underneath so it is ready the moment the user is confirmed.
 */
export default function BiometricLock({ children }: { children: ReactNode }) {
  const [locked, setLocked] = useState(shouldLock);
  const [status, setStatus] = useState<Status>('prompting');
  const [message, setMessage] = useState('');
  const [kind, setKind] = useState<BiometricKind>('biometrics');
  const [signingOut, setSigningOut] = useState(false);
  const promptingRef = useRef(false);
  const backgroundAtRef = useRef<number | null>(null);

  const unlock = useCallback(async () => {
    if (promptingRef.current) return;
    promptingRef.current = true;
    setStatus('prompting');
    setMessage('');
    try {
      const availability = await getBiometricAvailability();
      setKind(availability.kind);
      // Fingerprints or face removed from the phone since this was turned on: don't trap the user.
      if (!availability.available) {
        setLocked(false);
        return;
      }
      const result = await authenticateBiometric();
      if (result.ok) {
        setLocked(false);
      } else {
        setStatus('failed');
        setMessage(result.message);
      }
    } finally {
      promptingRef.current = false;
    }
  }, []);

  // Prompt straight away whenever the lock comes up.
  useEffect(() => {
    if (locked) void unlock();
  }, [locked, unlock]);

  // Relock after a longer trip to the background.
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let removed = false;
    let remove: (() => void) | undefined;
    void import('@capacitor/app')
      .then(({ App: NativeApp }) =>
        NativeApp.addListener('appStateChange', ({ isActive }) => {
          // The system prompt itself can briefly pause the app; ignore that.
          if (promptingRef.current) return;
          if (!isActive) {
            backgroundAtRef.current = Date.now();
            return;
          }
          const awayFor = backgroundAtRef.current ? Date.now() - backgroundAtRef.current : 0;
          backgroundAtRef.current = null;
          if (awayFor > RELOCK_AFTER_MS && shouldLock()) setLocked(true);
        }),
      )
      .then((handle) => {
        if (removed) void handle.remove();
        else remove = () => void handle.remove();
      })
      .catch(() => undefined);
    return () => {
      removed = true;
      remove?.();
    };
  }, []);

  const signOut = async () => {
    setSigningOut(true);
    await authClient.signOut({}).catch(() => undefined);
    clearStoredToken();
    clearQueryCache();
    try {
      localStorage.removeItem(SESSION_HINT_KEY);
    } catch {
      /* storage unavailable */
    }
    window.location.assign('/');
  };

  const Icon = kind === 'face' ? ScanFace : Fingerprint;

  return (
    <>
      {children}
      {locked && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="App locked"
          className="fixed inset-0 z-[10000] flex flex-col items-center justify-between bg-[#5B21B6] px-6 text-white"
          style={{ paddingTop: 'calc(env(safe-area-inset-top, 0px) + 4rem)', paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 2rem)' }}
        >
          <div className="flex flex-col items-center text-center">
            <span className="flex h-16 w-16 items-center justify-center rounded-2xl bg-white shadow-lg">
              <img src={tenantConfig.logoUrl} alt="" className="h-10 w-10 object-contain" width="40" height="40" />
            </span>
            <h1 className="mt-5 text-xl font-bold tracking-tight">Welcome back</h1>
            <p className="mt-1.5 text-sm text-white/75">Confirm it's you to open your account.</p>
          </div>

          <button
            type="button"
            onClick={() => void unlock()}
            disabled={status === 'prompting' || signingOut}
            aria-label="Unlock"
            className="flex h-24 w-24 items-center justify-center rounded-full bg-white/10 ring-1 ring-white/25 transition active:scale-95 disabled:opacity-90"
          >
            {status === 'prompting' ? <Loader2 className="h-9 w-9 animate-spin text-white/80" /> : <Icon className="h-11 w-11" />}
          </button>

          <div className="w-full max-w-xs space-y-3 text-center">
            {status === 'failed' && (
              <>
                {message && (
                  <p role="alert" className="text-sm text-white/85">
                    {message}
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => void unlock()}
                  disabled={signingOut}
                  className="h-12 w-full rounded-2xl bg-white text-sm font-semibold text-[#5B21B6] transition active:scale-[0.98]"
                >
                  Try again
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => void signOut()}
              disabled={signingOut}
              className="h-12 w-full rounded-2xl text-sm font-semibold text-white/85 transition active:bg-white/10"
            >
              {signingOut ? 'Signing out…' : 'Sign out'}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
