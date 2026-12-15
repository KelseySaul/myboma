import { Capacitor } from '@capacitor/core';

// Opt-in fingerprint / face unlock for the native app. The preference is a plain on/off flag
// (no secret), so it lives in localStorage; the session token itself stays in the keystore.
// The plugin is imported on demand so it never lands in the web bundle, and every call checks
// the native side is present: OTA web updates can reach older APKs built without the plugin.

const ENABLED_KEY = 'myboma_biometric_lock';
const PLUGIN_NAME = 'BiometricAuthNative';

export type BiometricKind = 'face' | 'fingerprint' | 'biometrics';

export interface BiometricAvailability {
  available: boolean;
  kind: BiometricKind;
}

export interface BiometricResult {
  ok: boolean;
  cancelled: boolean;
  message: string;
}

const isSupported = () => Capacitor.isNativePlatform() && Capacitor.isPluginAvailable(PLUGIN_NAME);

const loadPlugin = async () => {
  const mod = await import('@aparajita/capacitor-biometric-auth');
  // Wrapped in an object: resolving a Promise straight to a Capacitor plugin Proxy makes JS
  // probe `.then` on it, which the native bridge rejects (see auth-client.ts).
  return { plugin: mod.BiometricAuth, BiometryType: mod.BiometryType };
};

/** Short label for buttons and copy, e.g. "Unlock with fingerprint". */
export const biometricLabel = (kind: BiometricKind) =>
  kind === 'face' ? 'face' : kind === 'fingerprint' ? 'fingerprint' : 'fingerprint or face';

export const getBiometricAvailability = async (): Promise<BiometricAvailability> => {
  if (!isSupported()) return { available: false, kind: 'biometrics' };
  try {
    const { plugin, BiometryType } = await loadPlugin();
    const result = await plugin.checkBiometry();
    const types = result.biometryTypes?.length ? result.biometryTypes : [result.biometryType];
    const hasFace = types.some((t) => t === BiometryType.faceId || t === BiometryType.faceAuthentication);
    const hasFinger = types.some((t) => t === BiometryType.touchId || t === BiometryType.fingerprintAuthentication);
    const kind: BiometricKind = hasFace && !hasFinger ? 'face' : hasFinger && !hasFace ? 'fingerprint' : 'biometrics';
    return { available: Boolean(result.isAvailable), kind };
  } catch {
    return { available: false, kind: 'biometrics' };
  }
};

export const isBiometricLockEnabled = () => {
  if (!isSupported()) return false;
  try {
    return localStorage.getItem(ENABLED_KEY) === '1';
  } catch {
    return false;
  }
};

export const setBiometricLockEnabled = (enabled: boolean) => {
  try {
    if (enabled) localStorage.setItem(ENABLED_KEY, '1');
    else localStorage.removeItem(ENABLED_KEY);
  } catch {
    /* storage unavailable */
  }
};

/** Shows the system biometric prompt. The phone PIN is allowed as a fallback. */
export const authenticateBiometric = async (reason = 'Unlock MyBoma'): Promise<BiometricResult> => {
  if (!isSupported()) return { ok: false, cancelled: false, message: 'Biometric unlock is not available on this device.' };
  try {
    const { plugin } = await loadPlugin();
    await plugin.authenticate({
      reason,
      cancelTitle: 'Cancel',
      allowDeviceCredential: true,
      androidTitle: reason,
      androidSubtitle: 'Use your fingerprint, face, or phone PIN',
      androidConfirmationRequired: false,
    });
    return { ok: true, cancelled: false, message: '' };
  } catch (error) {
    const code = (error as { code?: string } | null)?.code ?? '';
    const cancelled = code === 'userCancel' || code === 'appCancel' || code === 'systemCancel';
    return {
      ok: false,
      cancelled,
      message: cancelled
        ? 'Unlock was cancelled.'
        : code === 'biometryLockout'
          ? 'Too many attempts. Try again in a moment or use your phone PIN.'
          : 'We could not confirm it is you.',
    };
  }
};
