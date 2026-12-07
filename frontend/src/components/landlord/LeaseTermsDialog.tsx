import { useEffect, useState } from 'react';
import { escalatedRent } from '../../../../shared/ownerStatement';
import { updateLeaseTerms } from '../../lib/api';
import { FormDialog, useSubmit } from './dialogs';
import type { Lease } from './types';
import { Field, inputClass, kes } from './ui';

/** Rent due day and scheduled rent increases for an active lease. */
export default function LeaseTermsDialog({ lease, tenantLabel, onClose, onSaved }: { lease: Lease | null; tenantLabel: string; onClose: () => void; onSaved: () => void }) {
  const [values, setValues] = useState({ dueDay: '1', escalationPercent: '0', escalationIntervalMonths: '12', nextEscalationDate: '' });
  const { busy, error, setError, submit } = useSubmit(onClose);

  useEffect(() => {
    if (!lease) return;
    setValues({
      dueDay: String(lease.dueDay ?? 1),
      escalationPercent: String(lease.escalationPercent ?? 0),
      escalationIntervalMonths: String(lease.escalationIntervalMonths ?? 12),
      nextEscalationDate: lease.nextEscalationDate ?? '',
    });
    setError(null);
  }, [lease]);

  if (!lease) return null;
  const percent = Number(values.escalationPercent) || 0;

  return (
    <FormDialog
      open
      onClose={onClose}
      title="Lease terms"
      description={tenantLabel}
      submitLabel="Save terms"
      busy={busy}
      error={error}
      onSubmit={() => {
        const dueDay = Number(values.dueDay);
        if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 28) return setError('Pick a due day between 1 and 28.');
        if (percent > 0 && !values.nextEscalationDate) return setError('Choose when the first rent increase happens.');
        submit(async () => {
          await updateLeaseTerms(lease.id, {
            dueDay,
            escalationPercent: percent,
            escalationIntervalMonths: Number(values.escalationIntervalMonths) || 12,
            nextEscalationDate: percent > 0 ? values.nextEscalationDate : null,
          });
          onSaved();
        });
      }}
    >
      <Field label="Rent due on day" hint="Applies from the next invoice. Days 29–31 aren't allowed so every month has one.">
        <input className={inputClass} type="number" min={1} max={28} inputMode="numeric" value={values.dueDay} onChange={(e) => setValues({ ...values, dueDay: e.target.value })} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Rent increase (%)">
          <input className={inputClass} type="number" min={0} max={100} inputMode="decimal" value={values.escalationPercent} onChange={(e) => setValues({ ...values, escalationPercent: e.target.value })} />
        </Field>
        <Field label="Every (months)">
          <input className={inputClass} type="number" min={1} max={60} inputMode="numeric" disabled={percent <= 0} value={values.escalationIntervalMonths} onChange={(e) => setValues({ ...values, escalationIntervalMonths: e.target.value })} />
        </Field>
        <Field label="Next increase on">
          <input className={inputClass} type="date" disabled={percent <= 0} value={values.nextEscalationDate} onChange={(e) => setValues({ ...values, nextEscalationDate: e.target.value })} />
        </Field>
      </div>
      {percent > 0 && (
        <p className="rounded-lg bg-zinc-50 px-3 py-2 text-sm text-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">
          Rent goes from {kes(lease.rentAmount)} to {kes(escalatedRent(lease.rentAmount, percent))}. The tenant gets 30 days' notice by app and SMS.
        </p>
      )}
    </FormDialog>
  );
}
