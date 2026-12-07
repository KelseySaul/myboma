import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Plus, Receipt, Trash2 } from 'lucide-react';
import {
  calculateMoveOutSettlement,
  DEDUCTION_CATEGORY_LABELS,
  type DeductionCategory,
} from '../../../../shared/depositSettlement';
import type { MoveOutSettlementPayload } from '../../lib/api';
import type { Lease, Tenant } from './types';
import { FormDialog } from './dialogs';
import { Field, inputClass, kes, shortDate } from './ui';

interface DeductionDraft {
  id: string;
  category: DeductionCategory;
  description: string;
  amount: string;
}

const QUICK_DEDUCTIONS: Array<{ category: DeductionCategory; label: string; description: string }> = [
  { category: 'damages', label: '+ Property damage', description: 'Wall / fixture damage repair' },
  { category: 'cleaning', label: '+ Painting / cleaning', description: 'Move-out repainting & deep clean' },
  { category: 'utilities', label: '+ Water / power bill', description: 'Unpaid final water / electricity bill' },
];

export function MoveOutSettlementDialog({
  tenant,
  onClose,
  onConfirm,
}: {
  tenant: Tenant | null;
  onClose: () => void;
  onConfirm: (email: string, payload: MoveOutSettlementPayload) => Promise<void>;
}) {
  const [deductions, setDeductions] = useState<DeductionDraft[]>([]);
  const [refundStatus, setRefundStatus] = useState<'pending' | 'refunded'>('pending');
  const [refundMethod, setRefundMethod] = useState<'mpesa' | 'bank' | 'cash'>('mpesa');
  const [refundReference, setRefundReference] = useState('');
  const [moveOutNotes, setMoveOutNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (tenant) {
      setDeductions([]);
      setRefundStatus('pending');
      setRefundMethod('mpesa');
      setRefundReference('');
      setMoveOutNotes('');
      setError(null);
      setBusy(false);
    }
  }, [tenant]);

  const depositAmount = Number(tenant?.lease?.depositAmount || 0);
  const depositHeld =
    tenant?.lease?.depositStatus === 'unpaid' || tenant?.lease?.depositStatus === 'none'
      ? 0
      : depositAmount;
  const unpaidBalance = Number(tenant?.balance || 0);

  const parsedDeductions = useMemo(
    () =>
      deductions
        .map((d) => ({
          id: d.id,
          category: d.category,
          description: d.description.trim(),
          amount: Math.max(0, Number(d.amount) || 0),
        }))
        .filter((d) => d.description && d.amount > 0),
    [deductions],
  );

  const summary = useMemo(
    () => calculateMoveOutSettlement(depositHeld, parsedDeductions),
    [depositHeld, parsedDeductions],
  );

  const addDeduction = (preset?: { category: DeductionCategory; description: string; amount?: string }) => {
    setDeductions((prev) => [
      ...prev,
      {
        id: `ded-${Date.now()}-${prev.length}`,
        category: preset?.category ?? 'damages',
        description: preset?.description ?? '',
        amount: preset?.amount ?? '',
      },
    ]);
  };

  const updateDeduction = (id: string, patch: Partial<DeductionDraft>) => {
    setDeductions((prev) => prev.map((d) => (d.id === id ? { ...d, ...patch } : d)));
  };

  const removeDeduction = (id: string) => {
    setDeductions((prev) => prev.filter((d) => d.id !== id));
  };

  const handleSubmit = async () => {
    if (!tenant) return;
    setError(null);
    setBusy(true);
    try {
      await onConfirm(tenant.email, {
        propertyId: tenant.units[0]?.id,
        deductions: parsedDeductions,
        refundStatus: summary.refundDue > 0 ? refundStatus : 'pending',
        refundMethod: summary.refundDue > 0 && refundStatus === 'refunded' ? refundMethod : null,
        refundReference: summary.refundDue > 0 && refundStatus === 'refunded' ? refundReference.trim() || null : null,
        moveOutNotes: moveOutNotes.trim() || null,
      });
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Could not finalize move-out settlement.');
    } finally {
      setBusy(false);
    }
  };

  if (!tenant) return null;

  return (
    <FormDialog
      open={Boolean(tenant)}
      onClose={onClose}
      title={`Move out & settle deposit — ${tenant.name || tenant.email}`}
      description={`Vacate ${tenant.units.map((u) => u.title).join(', ') || 'unit'}, calculate damage/bill deductions against the security deposit, and email an official settlement statement.`}
      submitLabel={
        summary.refundDue > 0 && refundStatus === 'refunded'
          ? `Finalize move-out (${kes(summary.refundDue)} refunded)`
          : summary.refundDue > 0
            ? `Finalize move-out (${kes(summary.refundDue)} refund pending)`
            : 'Finalize move-out'
      }
      busy={busy}
      error={error}
      size="lg"
      onSubmit={handleSubmit}
    >
      {/* Held Deposit Overview */}
      <div className="rounded-xl border border-zinc-200/90 bg-zinc-50/80 p-3.5 dark:border-zinc-800 dark:bg-zinc-900/60">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">Security deposit held</p>
            <p className="mt-0.5 text-xl font-bold tabular-nums text-zinc-950 dark:text-white">
              {kes(depositHeld)}
            </p>
          </div>
          {tenant.lease && (
            <div className="text-right text-xs text-zinc-500">
              <p>Lease started {shortDate(tenant.lease.startDate)}</p>
              <p>Monthly rent {kes(tenant.lease.rentAmount)}</p>
            </div>
          )}
        </div>
        {depositHeld === 0 && (
          <p className="mt-2 text-xs text-zinc-500">
            No held security deposit is recorded on this lease. You can still record final deductions or inspection notes below.
          </p>
        )}
      </div>

      {/* Unpaid arrears quick-add helper */}
      {unpaidBalance > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200/80 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
            <span>
              Tenant has <strong>{kes(unpaidBalance)}</strong> in unpaid rent invoices.
            </span>
          </div>
          <button
            type="button"
            onClick={() =>
              addDeduction({
                category: 'unpaid_rent',
                description: 'Unpaid rent arrears',
                amount: String(Math.round(unpaidBalance)),
              })
            }
            className="rounded-lg bg-amber-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-800 dark:bg-amber-400 dark:text-zinc-950"
          >
            + Deduct arrears
          </button>
        </div>
      )}

      {/* Itemized Deductions Builder */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-semibold text-zinc-900 dark:text-white">
            Move-out deductions (damages, repairs, bills)
          </p>
          <button
            type="button"
            onClick={() => addDeduction()}
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-1 text-xs font-semibold text-zinc-800 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
          >
            <Plus className="h-3.5 w-3.5" /> Add item
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {QUICK_DEDUCTIONS.map((q) => (
            <button
              key={q.label}
              type="button"
              onClick={() => addDeduction({ category: q.category, description: q.description })}
              className="rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-[11px] font-medium text-zinc-700 transition hover:border-violet-300 hover:bg-violet-50 hover:text-violet-900 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
            >
              {q.label}
            </button>
          ))}
        </div>

        {deductions.length > 0 && (
          <div className="space-y-2">
            {deductions.map((item) => (
              <div
                key={item.id}
                className="grid gap-2 rounded-xl border border-zinc-200/90 bg-white p-2.5 dark:border-zinc-800 dark:bg-zinc-900 sm:grid-cols-[1fr_1.4fr_105px_auto]"
              >
                <select
                  aria-label="Deduction category"
                  className={inputClass}
                  value={item.category}
                  onChange={(e) => updateDeduction(item.id, { category: e.target.value as DeductionCategory })}
                >
                  {(Object.keys(DEDUCTION_CATEGORY_LABELS) as DeductionCategory[]).map((key) => (
                    <option key={key} value={key}>
                      {DEDUCTION_CATEGORY_LABELS[key]}
                    </option>
                  ))}
                </select>
                <input
                  className={inputClass}
                  placeholder="Description (e.g. Broken mirror)"
                  value={item.description}
                  onChange={(e) => updateDeduction(item.id, { description: e.target.value })}
                />
                <input
                  type="number"
                  min={0}
                  inputMode="numeric"
                  className={inputClass}
                  placeholder="KSh"
                  value={item.amount}
                  onChange={(e) => updateDeduction(item.id, { amount: e.target.value })}
                />
                <button
                  type="button"
                  onClick={() => removeDeduction(item.id)}
                  aria-label="Remove deduction"
                  className="flex h-10 w-10 items-center justify-center rounded-xl text-zinc-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/30"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Live Settlement Math */}
      <div className="rounded-xl border border-zinc-200 bg-zinc-950 p-4 text-white dark:border-zinc-700">
        <div className="flex items-center justify-between text-xs text-zinc-400">
          <span>Security deposit held</span>
          <span className="tabular-nums">{kes(summary.depositHeld)}</span>
        </div>
        <div className="mt-1.5 flex items-center justify-between text-xs text-zinc-400">
          <span>Less: total deductions ({parsedDeductions.length})</span>
          <span className="tabular-nums text-rose-300">- {kes(summary.totalDeductions)}</span>
        </div>
        <div className="mt-3 flex items-baseline justify-between border-t border-white/10 pt-3">
          <span className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
            {summary.tenantOwes > 0 ? 'Balance owed by tenant' : 'Net refund due to tenant'}
          </span>
          <span
            className={`text-xl font-bold tabular-nums ${
              summary.tenantOwes > 0 ? 'text-rose-300' : 'text-emerald-300'
            }`}
          >
            {summary.tenantOwes > 0 ? kes(summary.tenantOwes) : kes(summary.refundDue)}
          </span>
        </div>
      </div>

      {/* Refund Disbursement Status */}
      {summary.refundDue > 0 && (
        <div className="space-y-3 rounded-xl border border-zinc-200/90 bg-zinc-50/70 p-3.5 dark:border-zinc-800 dark:bg-zinc-900/50">
          <p className="text-xs font-semibold text-zinc-900 dark:text-white">
            Deposit refund disbursement ({kes(summary.refundDue)})
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setRefundStatus('pending')}
              className={`rounded-xl border px-3 py-2 text-left text-xs font-semibold transition ${
                refundStatus === 'pending'
                  ? 'border-violet-600 bg-violet-50 text-violet-950 dark:border-violet-400 dark:bg-violet-500/15 dark:text-white'
                  : 'border-zinc-200 bg-white text-zinc-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300'
              }`}
            >
              Refund pending
              <span className="mt-0.5 block text-[11px] font-normal text-zinc-500">I&apos;ll send it after move-out</span>
            </button>
            <button
              type="button"
              onClick={() => setRefundStatus('refunded')}
              className={`rounded-xl border px-3 py-2 text-left text-xs font-semibold transition ${
                refundStatus === 'refunded'
                  ? 'border-emerald-600 bg-emerald-50 text-emerald-950 dark:border-emerald-400 dark:bg-emerald-500/15 dark:text-white'
                  : 'border-zinc-200 bg-white text-zinc-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300'
              }`}
            >
              Already refunded
              <span className="mt-0.5 block text-[11px] font-normal text-zinc-500">Record M-Pesa / bank ref now</span>
            </button>
          </div>

          {refundStatus === 'refunded' && (
            <div className="grid gap-2.5 sm:grid-cols-2">
              <Field label="Refunded via">
                <select
                  className={inputClass}
                  value={refundMethod}
                  onChange={(e) => setRefundMethod(e.target.value as 'mpesa' | 'bank' | 'cash')}
                >
                  <option value="mpesa">M-Pesa</option>
                  <option value="bank">Bank transfer</option>
                  <option value="cash">Cash</option>
                </select>
              </Field>
              <Field label="Reference code (optional)">
                <input
                  className={inputClass}
                  value={refundReference}
                  onChange={(e) => setRefundReference(e.target.value)}
                  placeholder="e.g. SKL4ABC123"
                />
              </Field>
            </div>
          )}
        </div>
      )}

      <Field label="Move-out inspection notes (optional)">
        <textarea
          rows={2}
          className={`${inputClass} h-auto py-2`}
          value={moveOutNotes}
          onChange={(e) => setMoveOutNotes(e.target.value)}
          placeholder="Keys returned, meter readings, unit condition..."
        />
      </Field>

      <p className="flex items-center gap-2 text-[11px] text-zinc-500">
        <Receipt className="h-3.5 w-3.5 shrink-0" />
        Both you and the tenant will automatically receive an official printable Move-Out &amp; Deposit Settlement Statement by email.
      </p>
    </FormDialog>
  );
}

/** Quick dialog to mark a previously pending deposit refund as sent later. */
export function CompleteDepositRefundDialog({
  lease,
  tenantName,
  propertyName,
  onClose,
  onSubmit,
}: {
  lease: Lease | null;
  tenantName: string;
  propertyName: string;
  onClose: () => void;
  onSubmit: (leaseId: string, body: { refundMethod: 'mpesa' | 'bank' | 'cash'; refundReference?: string | null }) => Promise<void>;
}) {
  const [method, setMethod] = useState<'mpesa' | 'bank' | 'cash'>('mpesa');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (lease) {
      setMethod('mpesa');
      setReference('');
      setError(null);
      setBusy(false);
    }
  }, [lease]);

  if (!lease) return null;

  const submit = async () => {
    setError(null);
    setBusy(true);
    try {
      await onSubmit(lease.id, { refundMethod: method, refundReference: reference.trim() || null });
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Could not record refund.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog
      open={Boolean(lease)}
      onClose={onClose}
      title="Record security deposit refund"
      description={`Confirm that ${kes(lease.depositRefundAmount || 0)} has been refunded to ${tenantName} for ${propertyName}. They will receive a printable refund receipt.`}
      submitLabel={`Confirm ${kes(lease.depositRefundAmount || 0)} refunded`}
      busy={busy}
      error={error}
      onSubmit={submit}
    >
      <div className="flex items-center gap-3 rounded-xl border border-emerald-200/80 bg-emerald-50/70 p-3.5 text-sm text-emerald-950 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200">
        <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
        <div>
          <p className="font-semibold">Refund due: {kes(lease.depositRefundAmount || 0)}</p>
          <p className="text-xs opacity-80">
            Held {kes(lease.depositAmount)} − Deductions {kes(lease.depositDeductionsTotal || 0)}
          </p>
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Refund method">
          <select
            className={inputClass}
            value={method}
            onChange={(e) => setMethod(e.target.value as 'mpesa' | 'bank' | 'cash')}
          >
            <option value="mpesa">M-Pesa</option>
            <option value="bank">Bank transfer</option>
            <option value="cash">Cash</option>
          </select>
        </Field>
        <Field label="Transaction reference (optional)">
          <input
            className={inputClass}
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            placeholder="e.g. M-Pesa code or slip #"
          />
        </Field>
      </div>
    </FormDialog>
  );
}
