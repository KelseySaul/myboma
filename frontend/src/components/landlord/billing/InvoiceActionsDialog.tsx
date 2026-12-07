import { useEffect, useState } from 'react';
import { CHARGE_KINDS, CHARGE_LABELS, invoiceBalance, invoiceLines, type ChargeKind } from '../../../../../shared/billing';
import { addInvoiceCharge, recordRentPayment } from '../../../lib/api';
import { FormDialog, useSubmit } from '../dialogs';
import type { RentPayment } from '../types';
import { Field, inputClass, kes } from '../ui';

export type InvoiceAction = { mode: 'payment' | 'charge'; payment: RentPayment } | null;

const CHARGEABLE = CHARGE_KINDS.filter((kind) => kind !== 'rent' && kind !== 'deposit');

/** Itemised bill: every charge on the invoice, what has been paid, and what is left. */
export function InvoiceBreakdown({ payment }: { payment: RentPayment }) {
  const lines = invoiceLines(payment);
  const paid = Number(payment.amountPaid || 0);
  return (
    <div className="rounded-xl border border-zinc-200 text-sm dark:border-zinc-700">
      <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
        {lines.map((line, index) => (
          <li key={`${line.kind}-${index}`} className="flex items-start justify-between gap-3 px-3.5 py-2">
            <span className="min-w-0 text-zinc-700 dark:text-zinc-300">{line.description}</span>
            <span className="shrink-0 tabular-nums text-zinc-900 dark:text-white">{kes(line.amount)}</span>
          </li>
        ))}
      </ul>
      <div className="space-y-1 border-t border-zinc-200 bg-zinc-50 px-3.5 py-2.5 dark:border-zinc-700 dark:bg-zinc-900/60">
        <div className="flex justify-between"><span className="text-zinc-500">Total</span><span className="tabular-nums">{kes(payment.amount)}</span></div>
        {paid > 0 && <div className="flex justify-between"><span className="text-zinc-500">Paid so far</span><span className="tabular-nums text-emerald-700 dark:text-emerald-400">− {kes(paid)}</span></div>}
        <div className="flex justify-between font-semibold"><span>Balance</span><span className="tabular-nums">{kes(invoiceBalance(payment))}</span></div>
      </div>
    </div>
  );
}

/** Record a cash/bank/M-Pesa payment (full or part) or add a one-off charge to an invoice. */
export default function InvoiceActionsDialog({
  action,
  tenantName,
  propertyName,
  onClose,
  onDone,
}: {
  action: InvoiceAction;
  tenantName: (ref: string) => string;
  propertyName: (id: string) => string;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const payment = action?.payment ?? null;
  const balance = payment ? invoiceBalance(payment) : 0;
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<'cash' | 'bank' | 'mpesa'>('mpesa');
  const [reference, setReference] = useState('');
  const [kind, setKind] = useState<ChargeKind>('other');
  const [description, setDescription] = useState('');
  const { busy, error, setError, submit } = useSubmit(onClose);

  useEffect(() => {
    if (!action) return;
    setAmount(action.mode === 'payment' ? String(balance) : '');
    setMethod('mpesa');
    setReference('');
    setKind('other');
    setDescription('');
    setError(null);
  }, [action]);

  if (!action || !payment) return null;
  const isPayment = action.mode === 'payment';

  return (
    <FormDialog
      open
      onClose={onClose}
      title={isPayment ? 'Record a payment' : 'Add a charge'}
      description={`${tenantName(payment.tenantId)} · ${propertyName(payment.propertyId)}`}
      submitLabel={isPayment ? 'Record payment' : 'Add charge'}
      busy={busy}
      error={error}
      onSubmit={() => {
        const value = Number(amount);
        if (!(value > 0)) return setError('Enter an amount above zero.');
        if (isPayment) {
          submit(async () => {
            const result = await recordRentPayment(payment.id, { amount: value, method, reference: reference.trim() || undefined });
            const settled = result.allocations.filter((a) => a.settles).length;
            onDone(
              settled > 0
                ? `Payment recorded. ${settled === 1 ? 'Invoice' : `${settled} invoices`} cleared${result.credit > 0 ? `, ${kes(result.credit)} unallocated` : ''}.`
                : `Part payment of ${kes(value)} recorded. ${kes(Math.max(0, balance - value))} still owed.`,
            );
          });
        } else {
          submit(async () => {
            await addInvoiceCharge(payment.id, { kind, description: description.trim() || undefined, amount: value });
            onDone(`${CHARGE_LABELS[kind]} of ${kes(value)} added to the invoice.`);
          });
        }
      }}
    >
      <InvoiceBreakdown payment={payment} />
      {isPayment ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Amount received (KSh)" hint={Number(amount) < balance ? 'Less than the balance: recorded as a part payment.' : Number(amount) > balance ? 'Extra is applied to older or upcoming invoices.' : undefined}>
              <input className={inputClass} type="number" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </Field>
            <Field label="How was it paid?">
              <select className={inputClass} value={method} onChange={(e) => setMethod(e.target.value as typeof method)}>
                <option value="mpesa">M-Pesa (outside MyBoma)</option>
                <option value="cash">Cash</option>
                <option value="bank">Bank transfer</option>
              </select>
            </Field>
          </div>
          <Field label="Reference (optional)" hint="M-Pesa code or bank slip number, shown on the receipt.">
            <input className={inputClass} value={reference} onChange={(e) => setReference(e.target.value.toUpperCase())} placeholder="e.g. SLK4H7XQ2P" maxLength={60} />
          </Field>
        </>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Charge type">
              <select className={inputClass} value={kind} onChange={(e) => setKind(e.target.value as ChargeKind)}>
                {CHARGEABLE.map((option) => <option key={option} value={option}>{CHARGE_LABELS[option]}</option>)}
              </select>
            </Field>
            <Field label="Amount (KSh)">
              <input className={inputClass} type="number" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </Field>
          </div>
          <Field label="Description (optional)">
            <input className={inputClass} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. Replacement gate remote" maxLength={80} />
          </Field>
        </>
      )}
    </FormDialog>
  );
}
