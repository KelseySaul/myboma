import { useState } from 'react';
import { Loader2, Lock } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useQuery } from '@tanstack/react-query';
import { getPaymentOptions, startLandlordSubscriptionCheckout } from '../lib/api';
import type { PendingLandlordSubscription } from '../../../shared/landlordSubscription';

import { Capacitor } from '@capacitor/core';
import { Browser } from '@capacitor/browser';
import { APP_ORIGIN } from '../lib/siteHosts';

/** Where Pesapal sends the payer back to; the app's web origin on native, since it has no URL. */
export const subscriptionReturnUrls = () => {
  const origin = Capacitor.isNativePlatform() ? APP_ORIGIN : window.location.origin;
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

export type OnlineCheckout = 'pesapal' | 'paystack';

/** Which online checkouts to offer; Paystack only when the server has it configured. */
export const useCheckoutOptions = () => {
  const { data } = useQuery({ queryKey: ['public', 'payment-options'], queryFn: getPaymentOptions, staleTime: 5 * 60_000 });
  return data ?? { pesapal: true, paystack: false };
};

/** Pesapal as the main button, Paystack as an alternative, plus a one-line note on how each pays. */
export function CheckoutButtons({
  paying,
  onPay,
  label,
}: {
  paying: OnlineCheckout | null;
  onPay: (method: OnlineCheckout) => void;
  label: string;
}) {
  const options = useCheckoutOptions();
  return (
    <div className="space-y-2.5">
      <Button
        type="button"
        size="lg"
        disabled={Boolean(paying)}
        onClick={() => onPay('pesapal')}
        className="w-full"
      >
        {paying === 'pesapal' ? <Loader2 className="animate-spin" /> : <Lock />}
        {label}
      </Button>
      {options.paystack && (
        <Button
          type="button"
          variant="outline"
          size="lg"
          disabled={Boolean(paying)}
          onClick={() => onPay('paystack')}
          className="w-full"
        >
          {paying === 'paystack' ? <Loader2 className="animate-spin" /> : <Lock />}
          Pay with Paystack instead
        </Button>
      )}
      <p className="text-center text-xs leading-5 text-zinc-500">
        {options.paystack
          ? "Pay securely on Pesapal (M-Pesa, Visa, Mastercard, bank) or Paystack (M-Pesa, card)."
          : "You'll pay on Pesapal's secure page with M-Pesa, Visa, Mastercard or bank transfer."}
      </p>
    </div>
  );
}

export default function LandlordSubscriptionPay({ payload, ctaLabel, onSuccess }: LandlordSubscriptionPayProps) {
  const [paying, setPaying] = useState<OnlineCheckout | null>(null);

  const checkout = async (method: OnlineCheckout) => {
    // The free plan is activated without checkout (see LandlordSubscriptionGate).
    const { tier } = payload;
    if (tier === 'free') return;
    setPaying(method);
    try {
      const result = await startLandlordSubscriptionCheckout({
        ...payload,
        tier,
        paymentMethod: method,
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

  return <CheckoutButtons paying={paying} onPay={(m) => void checkout(m)} label={ctaLabel || 'Continue to payment'} />;
}
