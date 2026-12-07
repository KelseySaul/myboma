import { useState } from 'react';
import { Loader2, Lock } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { startLandlordSubscriptionCheckout } from '../lib/api';
import type { PendingLandlordSubscription } from '../../../shared/landlordSubscription';

import { Capacitor } from '@capacitor/core';
import { Browser } from '@capacitor/browser';

/** Where Pesapal sends the payer back to; the app's web origin on native, since it has no URL. */
export const subscriptionReturnUrls = () => {
  const origin = Capacitor.isNativePlatform() ? 'https://myboma.org' : window.location.origin;
  return {
    successUrl: `${origin}/?subscription_payment=success`,
    cancelUrl: `${origin}/?subscription_payment=cancelled`,
  };
};

/** Opens a provider checkout page: in-app browser on native, same tab on the web. */
export async function openCheckoutUrl(url: string) {
  if (!Capacitor.isNativePlatform()) {
    window.location.href = url;
    return;
  }
  try {
    await Browser.open({ url, presentationStyle: 'popover' });
  } catch (err) {
    console.error('Browser.open failed, falling back', err);
    // Fallback 1: system browser; fallback 2: webview navigation
    if (!window.open(url, '_system')) window.location.href = url;
  }
}

interface LandlordSubscriptionPayProps {
  payload: Omit<PendingLandlordSubscription, 'rentPayoutMethod'> & {
    rentPayoutMethod?: PendingLandlordSubscription['rentPayoutMethod'];
    preserveExistingDetails?: boolean;
    /** Extra units to keep for the new period. */
    extraUnits?: number;
  };
  phone?: string;
  ctaLabel?: string;
  onSuccess?: () => void;
}

export default function LandlordSubscriptionPay({ payload, ctaLabel, onSuccess }: LandlordSubscriptionPayProps) {
  const [paying, setPaying] = useState<'pesapal' | null>(null);

  const checkout = async () => {
    // The free plan is activated without checkout (see LandlordSubscriptionGate).
    const { tier } = payload;
    if (tier === 'free') return;
    setPaying('pesapal');
    try {
      const result = await startLandlordSubscriptionCheckout({
        ...payload,
        tier,
        paymentMethod: 'pesapal',
        ...subscriptionReturnUrls(),
      });

      if (result.checkoutUrl) {
        await openCheckoutUrl(result.checkoutUrl);
        return;
      }
      onSuccess?.();
    } catch (error: any) {
      toast.error(error.message || 'Payment could not be started.');
    } finally {
      setPaying(null);
    }
  };

  return (
    <div className="space-y-3">
      <button
        type="button"
        disabled={Boolean(paying)}
        onClick={checkout}
        className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-zinc-950 text-[15px] font-semibold text-white transition hover:bg-zinc-800 disabled:opacity-60"
      >
        {paying ? <Loader2 className="h-4 w-4 animate-spin" /> : <Lock className="h-4 w-4" />}
        {ctaLabel || 'Continue to payment'}
      </button>
      <p className="text-center text-xs leading-5 text-zinc-500">
        You'll pay on Pesapal's secure page with M-Pesa, Visa, Mastercard or bank transfer.
      </p>
    </div>
  );
}
