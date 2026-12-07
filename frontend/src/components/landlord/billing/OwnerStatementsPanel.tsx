import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Banknote, Download, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  deleteOwnerPayout,
  downloadOwnerStatementsCsv,
  getOwnerStatements,
  listOwnerPayouts,
  recordOwnerPayout,
  setManagementFee,
  type OwnerPayout,
  type OwnerStatementRow,
} from '../../../lib/api';
import { FormDialog, useSubmit } from '../dialogs';
import { ActionButton, EmptyBlock, Field, Panel, Skeleton, inputClass, kes, shortDate } from '../ui';

const firstOfMonth = () => `${new Date().toISOString().slice(0, 7)}-01`;
const today = () => new Date().toISOString().slice(0, 10);

/**
 * What each landlord is owed: collections less the agency's management fee and expenses,
 * less what has already been remitted. Agencies set fees and record payouts here; a landlord
 * sees their own statement and the payouts they received.
 */
export default function OwnerStatementsPanel({ accountIds, currentUid }: { accountIds?: string[]; currentUid: string }) {
  const queryClient = useQueryClient();
  const [from, setFrom] = useState(firstOfMonth);
  const [to, setTo] = useState(today);
  const [payoutFor, setPayoutFor] = useState<OwnerStatementRow | null>(null);
  const [fees, setFees] = useState<Record<string, string>>({});
  const scope = accountIds?.join(',') ?? 'own';
  const statementsKey = ['landlord', 'owner-statements', from, to, scope];
  const payoutsKey = ['landlord', 'owner-payouts', scope];
  const { data, isPending, error } = useQuery({ queryKey: statementsKey, queryFn: () => getOwnerStatements(from, to, accountIds), enabled: from <= to });
  const { data: payouts = [] } = useQuery({ queryKey: payoutsKey, queryFn: () => listOwnerPayouts(undefined, accountIds) });

  useEffect(() => {
    if (data) setFees(Object.fromEntries(data.rows.map((r) => [r.landlordId, String(r.managementFeePercent)])));
  }, [data]);

  const reload = () => Promise.all([queryClient.invalidateQueries({ queryKey: ['landlord', 'owner-statements'] }), queryClient.invalidateQueries({ queryKey: payoutsKey })]);
  const isAgency = Boolean(data?.canRecordPayouts);
  const ownerName = (id: string) => data?.rows.find((r) => r.landlordId === id)?.name ?? 'Landlord';

  const saveFee = async (row: OwnerStatementRow) => {
    try {
      await setManagementFee(row.landlordId, Number(fees[row.landlordId]) || 0);
      toast.success(`Management fee for ${row.name} saved.`);
      await reload();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const removePayout = async (payout: OwnerPayout) => {
    if (!window.confirm(`Delete the ${kes(payout.amount)} payout to ${ownerName(payout.landlordId)} on ${shortDate(payout.paidOn)}?`)) return;
    try {
      await deleteOwnerPayout(payout.id);
      toast.success('Payout deleted.');
      await reload();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <label className="grid gap-1 text-xs text-[#5D5A73] dark:text-slate-400">
            From
            <input className={`${inputClass} h-10 w-40`} type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className="grid gap-1 text-xs text-[#5D5A73] dark:text-slate-400">
            To
            <input className={`${inputClass} h-10 w-40`} type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
          </label>
        </div>
        <ActionButton
          size="sm"
          variant="secondary"
          icon={<Download className="h-4 w-4" />}
          onClick={() => downloadOwnerStatementsCsv(from, to, accountIds).catch((err) => toast.error((err as Error).message))}
        >
          Export CSV
        </ActionButton>
      </div>

      <Panel title={isAgency ? 'Owner statements' : 'Your owner statement'}>
        {error ? (
          <EmptyBlock title="Could not load statements" body={(error as Error).message} />
        ) : isPending || !data ? (
          <div className="p-5"><Skeleton className="h-24" /></div>
        ) : data.rows.length === 0 ? (
          <EmptyBlock icon={<Banknote className="h-5 w-5" />} title="No owners yet" body="Landlords your agency manages appear here with what you owe them." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-sm">
              <thead className="text-left text-xs text-[#5D5A73] dark:text-slate-400">
                <tr>
                  <th className="px-5 py-2.5 font-medium">Owner</th>
                  {isAgency && <th className="px-2 py-2.5 font-medium">Fee %</th>}
                  <th className="px-2 py-2.5 text-right font-medium">Opening</th>
                  <th className="px-2 py-2.5 text-right font-medium">Collected</th>
                  <th className="px-2 py-2.5 text-right font-medium">Fee</th>
                  <th className="px-2 py-2.5 text-right font-medium">Expenses</th>
                  <th className="px-2 py-2.5 text-right font-medium">Paid out</th>
                  <th className="px-2 py-2.5 text-right font-medium">Balance due</th>
                  {isAgency && <th className="px-5 py-2.5" />}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#221844]/[0.06] dark:divide-white/[0.06]">
                {data.rows.map((row) => {
                  const managed = row.landlordId !== currentUid;
                  return (
                    <tr key={row.landlordId}>
                      <td className="px-5 py-2.5">
                        <p className="font-medium text-[#161426] dark:text-white">{managed ? row.name : `${row.name} (you)`}</p>
                        <p className="text-xs text-[#5D5A73] dark:text-slate-400">{row.units} unit{row.units === 1 ? '' : 's'}</p>
                      </td>
                      {isAgency && (
                        <td className="px-2 py-2.5">
                          {managed ? (
                            <div className="flex items-center gap-1">
                              <input
                                className={`${inputClass} h-8 w-16`}
                                type="number"
                                inputMode="decimal"
                                value={fees[row.landlordId] ?? ''}
                                onChange={(e) => setFees({ ...fees, [row.landlordId]: e.target.value })}
                                aria-label={`Management fee for ${row.name}`}
                              />
                              {Number(fees[row.landlordId]) !== row.managementFeePercent && (
                                <ActionButton size="sm" variant="ghost" onClick={() => saveFee(row)}>Save</ActionButton>
                              )}
                            </div>
                          ) : (
                            <span className="text-[#8A86A1]">—</span>
                          )}
                        </td>
                      )}
                      <td className="px-2 py-2.5 text-right tabular-nums">{kes(row.opening)}</td>
                      <td className="px-2 py-2.5 text-right tabular-nums">{kes(row.collected)}</td>
                      <td className="px-2 py-2.5 text-right tabular-nums">− {kes(row.commission)}</td>
                      <td className="px-2 py-2.5 text-right tabular-nums">− {kes(row.expenses)}</td>
                      <td className="px-2 py-2.5 text-right tabular-nums">− {kes(row.payouts)}</td>
                      <td className={`px-2 py-2.5 text-right font-semibold tabular-nums ${row.closing > 0 ? 'text-[#161426] dark:text-white' : 'text-[#8A86A1]'}`}>{kes(row.closing)}</td>
                      {isAgency && (
                        <td className="px-5 py-2.5 text-right">
                          {managed && (
                            <ActionButton size="sm" onClick={() => setPayoutFor(row)}>Record payout</ActionButton>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Panel title={isAgency ? 'Payouts to owners' : 'Payouts received'}>
        {payouts.length === 0 ? (
          <p className="px-5 py-4 text-sm text-[#5D5A73] dark:text-slate-400">No payouts recorded yet.</p>
        ) : (
          <ul className="divide-y divide-[#221844]/[0.06] dark:divide-white/[0.06]">
            {payouts.slice(0, 50).map((payout) => (
              <li key={payout.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm sm:px-5">
                <div className="min-w-0">
                  <p className="truncate font-medium text-[#161426] dark:text-white">{isAgency ? ownerName(payout.landlordId) : 'From your property manager'}</p>
                  <p className="truncate text-xs capitalize text-[#5D5A73] dark:text-slate-400">
                    {shortDate(payout.paidOn)} · {payout.method}{payout.reference ? ` · ${payout.reference}` : ''}{payout.notes ? ` · ${payout.notes}` : ''}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="font-semibold tabular-nums">{kes(payout.amount)}</span>
                  {isAgency && payout.landlordId !== currentUid && (
                    <ActionButton size="sm" variant="ghost" icon={<Trash2 className="h-3.5 w-3.5" />} onClick={() => removePayout(payout)} aria-label="Delete payout" />
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <PayoutDialog row={payoutFor} onClose={() => setPayoutFor(null)} onSaved={reload} />
    </div>
  );
}

function PayoutDialog({ row, onClose, onSaved }: { row: OwnerStatementRow | null; onClose: () => void; onSaved: () => Promise<unknown> }) {
  const [values, setValues] = useState({ amount: '', paidOn: today(), method: 'bank' as OwnerPayout['method'], reference: '', notes: '' });
  const { busy, error, setError, submit } = useSubmit(onClose);

  useEffect(() => {
    if (row) {
      setValues({ amount: row.closing > 0 ? String(row.closing) : '', paidOn: today(), method: 'bank', reference: '', notes: '' });
      setError(null);
    }
  }, [row]);

  if (!row) return null;
  return (
    <FormDialog
      open
      onClose={onClose}
      title={`Payout to ${row.name}`}
      description={`Balance due for this period: ${kes(row.closing)}. The landlord is notified by email.`}
      submitLabel="Record payout"
      busy={busy}
      error={error}
      onSubmit={() => {
        if (!(Number(values.amount) > 0)) return setError('Enter the amount you sent.');
        submit(async () => {
          await recordOwnerPayout({
            landlordId: row.landlordId,
            amount: Number(values.amount),
            paidOn: values.paidOn,
            method: values.method,
            reference: values.reference.trim() || undefined,
            notes: values.notes.trim() || undefined,
          });
          toast.success(`Payout of ${kes(Number(values.amount))} recorded.`);
          await onSaved();
        });
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Amount (KSh)"><input className={inputClass} type="number" inputMode="decimal" value={values.amount} onChange={(e) => setValues({ ...values, amount: e.target.value })} /></Field>
        <Field label="Paid on"><input className={inputClass} type="date" value={values.paidOn} onChange={(e) => setValues({ ...values, paidOn: e.target.value })} /></Field>
        <Field label="Method">
          <select className={inputClass} value={values.method} onChange={(e) => setValues({ ...values, method: e.target.value as OwnerPayout['method'] })}>
            <option value="bank">Bank transfer</option>
            <option value="mpesa">M-Pesa</option>
            <option value="cheque">Cheque</option>
            <option value="cash">Cash</option>
          </select>
        </Field>
        <Field label="Reference (optional)"><input className={inputClass} value={values.reference} maxLength={60} onChange={(e) => setValues({ ...values, reference: e.target.value })} /></Field>
      </div>
      <Field label="Notes (optional)"><input className={inputClass} value={values.notes} maxLength={300} onChange={(e) => setValues({ ...values, notes: e.target.value })} placeholder="e.g. November rent less plumbing repair" /></Field>
    </FormDialog>
  );
}
