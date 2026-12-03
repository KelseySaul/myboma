import { useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Browser } from '@capacitor/browser';
import { toast } from 'sonner';
import { Banknote, CheckCircle2, Copy, CreditCard, Landmark, Loader2, Smartphone } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  createPesapalRentCheckout,
  createStripeRentCheckout,
  initiateMpesaRentPayment,
  markRentPaymentManual,
} from '../../lib/api';
import { extractMpesaCodeFromText } from '../../../../shared/depositSettlement';
import { invoiceBalance } from '../../../../shared/billing';
import { formatMoney, returnUrl, type RentPayment, type TenantLandlord, type TenantProperty } from './helpers';

interface PayRentProps {
  payment: RentPayment;
  landlord: TenantLandlord | null;
  property?: TenantProperty | null;
  defaultPhone?: string | null;
  onSubmitted?: () => void;
}

const KENYAN_PHONE = /^(?:\+?254|0)?(7|1)\d{8}$/;

async function openCheckout(url: string) {
  if (Capacitor.isNativePlatform()) {
    try {
      await Browser.open({ url, presentationStyle: 'popover' });
    } catch {
      if (!window.open(url, '_system')) window.location.href = url;
    }
  } else {
    window.location.assign(url);
  }
}

async function copyValue(label: string, value: string) {
  try {
    await navigator.clipboard.writeText(value);
    toast.success(`${label} copied`);
  } catch {
    toast.info(`${label}: ${value}`);
  }
}

/** Buttons and dialogs for paying one rent or move-in invoice. */
export default function PayRent({ payment, landlord, property, defaultPhone = '', onSubmitted }: PayRentProps) {
  const isNative = Capacitor.isNativePlatform();
  const payoutMethod = landlord?.rentPayoutMethod || (landlord?.mpesaSettlementPhone ? 'mpesa' : landlord?.bankAccountNumber ? 'bank' : 'cash');
  const mpesaAccountType = landlord?.mpesaAccountType || 'phone';
  const hasDirectMpesa =
    payoutMethod === 'mpesa' &&
    Boolean(
      (mpesaAccountType === 'paybill' && landlord?.mpesaPaybillNumber) ||
        (mpesaAccountType === 'till' && landlord?.mpesaTillNumber) ||
        landlord?.mpesaSettlementPhone ||
        landlord?.phone,
    );
  const hasBankDetails = Boolean(landlord?.bankAccountNumber && landlord?.bankName);
  const onlineCheckoutEnabled = Boolean(landlord?.rentOnlineCheckoutEnabled);
  const stkEnabled = Boolean(landlord?.mpesaStkEnabled);

  const [busy, setBusy] = useState<'card' | 'intl' | null>(null);
  const [stkOpen, setStkOpen] = useState(false);
  const [directMpesaOpen, setDirectMpesaOpen] = useState(false);
  const [bankOpen, setBankOpen] = useState(false);
  const [cashOpen, setCashOpen] = useState(false);

  const payByCard = async (provider: 'pesapal' | 'stripe') => {
    setBusy(provider === 'pesapal' ? 'card' : 'intl');
    try {
      const body = {
        rentPaymentId: payment.id,
        successUrl: returnUrl(`rent_payment=success&provider=${provider}`, isNative),
        cancelUrl: returnUrl(`rent_payment=cancelled&provider=${provider}`, isNative),
      };
      const { checkoutUrl } = provider === 'pesapal' ? await createPesapalRentCheckout(body) : await createStripeRentCheckout(body);
      if (!checkoutUrl) throw new Error('The payment page could not be opened. Please try again.');
      await openCheckout(checkoutUrl);
    } catch (error: any) {
      toast.error(error.message || 'Could not start the payment.');
    } finally {
      setBusy(null);
    }
  };

  const directButtonLabel =
    payoutMethod === 'mpesa'
      ? mpesaAccountType === 'paybill'
        ? 'Pay via M-Pesa Paybill'
        : mpesaAccountType === 'till'
          ? 'Pay via M-Pesa Till'
          : 'Pay with M-Pesa'
      : payoutMethod === 'bank' && hasBankDetails
        ? 'Pay by Bank Transfer'
        : 'View cash payment details';

  const openDirectDialog = () => {
    if (hasDirectMpesa) setDirectMpesaOpen(true);
    else if (payoutMethod === 'bank' && hasBankDetails) setBankOpen(true);
    else setCashOpen(true);
  };

  return (
    <div className="space-y-2.5">
      {/* Primary CTA: Online Checkout if landlord opted in, otherwise Direct-to-landlord */}
      {onlineCheckoutEnabled ? (
        <>
          <Button className="finance-cta h-12 w-full text-base" onClick={() => payByCard('pesapal')} disabled={Boolean(busy)}>
            {busy === 'card' ? <Loader2 className="animate-spin" /> : <CreditCard />}
            {busy === 'card' ? 'Opening Pesapal…' : 'Pay online (M-Pesa or Card)'}
          </Button>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="outline" className="h-11" onClick={() => setStkOpen(true)} disabled={Boolean(busy)}>
              <Smartphone /> M-Pesa prompt
            </Button>
            <Button variant="outline" className="h-11" onClick={openDirectDialog} disabled={Boolean(busy)}>
              {payoutMethod === 'bank' ? <Landmark /> : payoutMethod === 'cash' ? <Banknote /> : <Smartphone />}
              {payoutMethod === 'bank' ? 'Bank transfer' : payoutMethod === 'cash' ? 'Cash' : 'Direct M-Pesa'}
            </Button>
          </div>
          <button
            type="button"
            onClick={() => payByCard('stripe')}
            disabled={Boolean(busy)}
            className="w-full py-1 text-center text-xs text-zinc-500 underline-offset-4 hover:text-zinc-900 hover:underline disabled:opacity-50 dark:hover:text-white"
          >
            {busy === 'intl' ? 'Opening…' : 'Paying with a card from outside Kenya?'}
          </button>
        </>
      ) : (
        <>
          {stkEnabled && (
            <Button className="finance-cta h-12 w-full text-base" onClick={() => setStkOpen(true)}>
              <Smartphone /> Pay with M-Pesa prompt
            </Button>
          )}
          <Button
            variant={stkEnabled ? 'outline' : undefined}
            className={stkEnabled ? 'h-11 w-full' : 'finance-cta h-12 w-full text-base'}
            onClick={openDirectDialog}
          >
            {payoutMethod === 'bank' && hasBankDetails ? (
              <Landmark />
            ) : payoutMethod === 'cash' && !hasDirectMpesa ? (
              <Banknote />
            ) : (
              <Smartphone />
            )}
            {directButtonLabel}
          </Button>
          {hasBankDetails && payoutMethod !== 'bank' && (
            <Button variant="outline" className="h-10 w-full" onClick={() => setBankOpen(true)}>
              <Landmark /> Or pay by Bank Transfer
            </Button>
          )}
        </>
      )}

      {/* Dialogs */}
      {(onlineCheckoutEnabled || stkEnabled) && (
        <StkDialog open={stkOpen} onOpenChange={setStkOpen} payment={payment} defaultPhone={defaultPhone} />
      )}
      {hasDirectMpesa && landlord && (
        <DirectMpesaDialog
          open={directMpesaOpen}
          onOpenChange={setDirectMpesaOpen}
          payment={payment}
          landlord={landlord}
          property={property}
          onSubmitted={onSubmitted}
        />
      )}
      {hasBankDetails && landlord && (
        <BankDialog
          open={bankOpen}
          onOpenChange={setBankOpen}
          payment={payment}
          landlord={landlord}
          onSubmitted={onSubmitted}
        />
      )}
      <CashDialog
        open={cashOpen}
        onOpenChange={setCashOpen}
        payment={payment}
        landlord={landlord}
        onSubmitted={onSubmitted}
      />
    </div>
  );
}

function CopyableRow({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
      <dt className="text-zinc-500">{label}</dt>
      <dd className="flex items-center gap-2 text-right font-semibold text-zinc-950 dark:text-white">
        <span className={mono ? 'font-mono' : ''}>{value}</span>
        <button
          type="button"
          onClick={() => void copyValue(label, value)}
          aria-label={`Copy ${label}`}
          className="rounded-md p-1 text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-white"
        >
          <Copy className="h-3.5 w-3.5" />
        </button>
      </dd>
    </div>
  );
}

function StkDialog({
  open,
  onOpenChange,
  payment,
  defaultPhone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  payment: RentPayment;
  defaultPhone?: string | null;
}) {
  const [phone, setPhone] = useState(defaultPhone ?? '');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [sendError, setSendError] = useState('');
  const cleaned = phone.replace(/[\s-]/g, '');
  const valid = KENYAN_PHONE.test(cleaned);

  const send = async () => {
    if (!valid) return;
    setSending(true);
    setSendError('');
    try {
      await initiateMpesaRentPayment({ rentPaymentId: payment.id, phone: cleaned });
      setSent(true);
    } catch (error: any) {
      const message = error.message || 'Could not send the M-Pesa prompt.';
      setSendError(message);
      toast.error(message);
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) setSent(false);
      }}
    >
      <DialogContent className="sm:max-w-md">
        {sent ? (
          <div className="py-4 text-center">
            <CheckCircle2 className="mx-auto h-10 w-10 text-zinc-950 dark:text-white" />
            <DialogTitle className="mt-4">Check your phone</DialogTitle>
            <DialogDescription className="mt-2">
              We sent an M-Pesa prompt to {cleaned}. Enter your M-Pesa PIN to pay {formatMoney(invoiceBalance(payment))}. Your invoice is marked paid automatically as soon as M-Pesa confirms.
            </DialogDescription>
            <Button className="mt-6 w-full" onClick={() => onOpenChange(false)}>
              Done
            </Button>
          </div>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Pay {formatMoney(invoiceBalance(payment))} with M-Pesa</DialogTitle>
              <DialogDescription>We will send a payment prompt to this Safaricom number.</DialogDescription>
            </DialogHeader>
            <div className="space-y-1.5">
              <Label htmlFor="stk-phone">M-Pesa phone number</Label>
              <Input
                id="stk-phone"
                inputMode="tel"
                autoComplete="tel"
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                placeholder="0712 345 678"
                aria-invalid={phone.length > 0 && !valid}
                className="h-11"
              />
              {phone.length > 0 && !valid && <p className="text-xs text-rose-600">Enter a Safaricom number like 0712 345 678.</p>}
              {sendError && (
                <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
                  {sendError}
                </p>
              )}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button onClick={send} disabled={!valid || sending}>
                {sending && <Loader2 className="animate-spin" />} Send prompt
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function DirectMpesaDialog({
  open,
  onOpenChange,
  payment,
  landlord,
  property,
  onSubmitted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  payment: RentPayment;
  landlord: TenantLandlord;
  property?: TenantProperty | null;
  onSubmitted?: () => void;
}) {
  const [rawInput, setRawInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const extractedCode = extractMpesaCodeFromText(rawInput);
  const accountType = landlord.mpesaAccountType || 'phone';
  const sendPhone = landlord.mpesaSettlementPhone || landlord.phone || '';
  const paybillNo = landlord.mpesaPaybillNumber || '';
  // With automatic matching each unit has its own account number; otherwise the landlord's.
  const paybillAcc =
    property?.accountRef ||
    (landlord.paybillMatching ? property?.unitNumber : null) ||
    landlord.mpesaPaybillAccount ||
    property?.unitNumber ||
    property?.title ||
    'Rent';
  const tillNo = landlord.mpesaTillNumber || '';

  const submit = async () => {
    if (!extractedCode) return;
    setSubmitting(true);
    try {
      const channelLabel =
        accountType === 'paybill' ? 'M-Pesa Paybill' : accountType === 'till' ? 'M-Pesa Till' : 'M-Pesa';
      await markRentPaymentManual(payment.id, `${channelLabel} code: ${extractedCode}`);
      toast.success('M-Pesa code submitted. Your landlord has been notified to confirm.');
      setRawInput('');
      onOpenChange(false);
      onSubmitted?.();
    } catch (error: any) {
      toast.error(error.message || 'Could not submit the M-Pesa code.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            Pay {formatMoney(invoiceBalance(payment))} via{' '}
            {accountType === 'paybill' ? 'M-Pesa Paybill' : accountType === 'till' ? 'M-Pesa Till' : 'M-Pesa'}
          </DialogTitle>
          <DialogDescription>
            Send straight to your landlord&apos;s account, then paste the M-Pesa SMS or transaction code below.
          </DialogDescription>
        </DialogHeader>

        <dl className="divide-y divide-zinc-200 rounded-xl border border-zinc-200 bg-zinc-50/70 dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-800/50">
          {accountType === 'paybill' ? (
            <>
              <CopyableRow label="M-Pesa Menu" value="Lipa na M-Pesa → Pay Bill" />
              <CopyableRow label="Business number" value={paybillNo} mono />
              <CopyableRow label="Account number" value={paybillAcc} mono />
            </>
          ) : accountType === 'till' ? (
            <>
              <CopyableRow label="M-Pesa Menu" value="Lipa na M-Pesa → Buy Goods" />
              <CopyableRow label="Till number" value={tillNo} mono />
            </>
          ) : (
            <>
              <CopyableRow label="M-Pesa Menu" value="Send Money" />
              <CopyableRow label="Recipient" value={landlord.displayName} />
              <CopyableRow label="M-Pesa number" value={sendPhone} mono />
            </>
          )}
          <CopyableRow label="Amount" value={formatMoney(invoiceBalance(payment))} />
        </dl>

        <div className="space-y-1.5">
          <Label htmlFor="mpesa-code">M-Pesa code or full M-Pesa SMS</Label>
          <Textarea
            id="mpesa-code"
            rows={2}
            value={rawInput}
            onChange={(event) => setRawInput(event.target.value)}
            placeholder="Paste M-Pesa confirmation SMS or enter code e.g. SKL4ABC123"
            className="text-sm"
          />
          {extractedCode ? (
            <p className="flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Detected M-Pesa code: <span className="font-mono font-bold">{extractedCode}</span>
            </p>
          ) : rawInput.trim().length > 0 ? (
            <p className="text-xs text-rose-600">
              Enter a 10-character M-Pesa code (e.g. SKL4ABC123) or paste the full Safaricom SMS.
            </p>
          ) : null}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={!extractedCode || submitting}>
            {submitting && <Loader2 className="animate-spin" />} Submit for confirmation
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function BankDialog({
  open,
  onOpenChange,
  payment,
  landlord,
  onSubmitted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  payment: RentPayment;
  landlord: TenantLandlord;
  onSubmitted?: () => void;
}) {
  const [reference, setReference] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const valid = reference.trim().length >= 4;

  const submit = async () => {
    if (!valid) return;
    setSubmitting(true);
    try {
      await markRentPaymentManual(payment.id, `Bank transfer ref (${landlord.bankName || 'Bank'}): ${reference.trim()}`);
      toast.success('Bank transfer reference submitted. Your landlord has been notified to confirm.');
      setReference('');
      onOpenChange(false);
      onSubmitted?.();
    } catch (error: any) {
      toast.error(error.message || 'Could not submit your bank transfer reference.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Pay {formatMoney(invoiceBalance(payment))} by bank transfer</DialogTitle>
          <DialogDescription>
            Transfer directly to your landlord&apos;s bank account, then submit your bank reference number below so they can confirm and send your receipt.
          </DialogDescription>
        </DialogHeader>
        <dl className="divide-y divide-zinc-200 rounded-xl border border-zinc-200 bg-zinc-50/70 dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-800/50">
          <CopyableRow label="Bank" value={landlord.bankName ?? ''} />
          <CopyableRow label="Account name" value={landlord.bankAccountName || landlord.displayName} />
          <CopyableRow label="Account number" value={landlord.bankAccountNumber ?? ''} mono />
          <CopyableRow label="Amount" value={formatMoney(invoiceBalance(payment))} />
        </dl>

        <div className="space-y-1.5">
          <Label htmlFor="bank-ref">Bank transfer reference / slip number</Label>
          <Input
            id="bank-ref"
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            placeholder="e.g. FT26334XYZ12 or Pesalink / RTGS ref"
            className="h-11 font-mono"
          />
          <p className="text-xs text-zinc-500">
            Your landlord receives an instant alert with this reference and confirms once the funds clear.
          </p>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={!valid || submitting}>
            {submitting && <Loader2 className="animate-spin" />} Submit bank reference
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CashDialog({
  open,
  onOpenChange,
  payment,
  landlord,
  onSubmitted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  payment: RentPayment;
  landlord: TenantLandlord | null;
  onSubmitted?: () => void;
}) {
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const submit = async () => {
    setSubmitting(true);
    try {
      const detail = note.trim() ? `Cash payment (${note.trim()})` : 'Cash payment handed to landlord / caretaker';
      await markRentPaymentManual(payment.id, detail);
      toast.success('Your landlord has been notified to confirm your cash payment.');
      setNote('');
      onOpenChange(false);
      onSubmitted?.();
    } catch (error: any) {
      toast.error(error.message || 'Could not notify your landlord.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Pay {formatMoney(invoiceBalance(payment))} in cash</DialogTitle>
          <DialogDescription>
            Your landlord collects rent directly in cash and confirms it on MyBoma to issue your receipt.
          </DialogDescription>
        </DialogHeader>
        <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-4 text-sm text-zinc-700 dark:border-zinc-800 dark:bg-zinc-800/60 dark:text-zinc-200">
          <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500">Landlord instructions</p>
          <p className="mt-1.5 leading-relaxed">
            {landlord?.cashPayoutNotes ||
              `Pay ${formatMoney(invoiceBalance(payment))} directly to ${landlord?.displayName || 'your landlord'} or their caretaker, then tap below so they can confirm and issue your official receipt.`}
          </p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="cash-note">Note for landlord (optional)</Label>
          <Input
            id="cash-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. Paid cash to caretaker today at 10am"
            className="h-11"
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button onClick={submit} disabled={submitting}>
            {submitting && <Loader2 className="animate-spin" />} I have paid — notify landlord
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
