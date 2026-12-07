import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileUp, Inbox, Link2, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { assignPaybillTransaction, ignorePaybillTransaction, listPaybillTransactions, type PaybillTransaction } from '../../../lib/api';
import type { Property } from '../types';
import { ActionButton, EmptyBlock, FilterChips, Panel, inputClass, kes, shortDate } from '../ui';
import StatementImportDialog from './StatementImportDialog';

type Filter = 'unmatched' | 'matched' | 'ignored';

/**
 * Every M-Pesa payment that reached the landlord's Paybill/Till. Matched ones were applied
 * to invoices automatically; unmatched ones (wrong or blank account number) wait here.
 */
export default function PaybillInbox({
  properties,
  accountIds,
  matchingEnabled,
  tenantName,
  propertyName,
  onChanged,
  onOpenSetup,
}: {
  properties: Property[];
  accountIds?: string[];
  matchingEnabled: boolean;
  tenantName: (ref: string) => string;
  propertyName: (id: string) => string;
  onChanged: () => void;
  onOpenSetup: () => void;
}) {
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<Filter>('unmatched');
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const key = ['landlord', 'paybill', accountIds?.join(',') ?? 'own'];
  const { data = [], isFetching, refetch } = useQuery({ queryKey: key, queryFn: () => listPaybillTransactions(undefined, accountIds), refetchInterval: 60_000 });

  const letUnits = useMemo(() => properties.filter((p) => p.status === 'rented' && p.tenantId), [properties]);
  const counts = useMemo(
    () => ({
      unmatched: data.filter((t) => t.status === 'unmatched').length,
      matched: data.filter((t) => t.status === 'matched').length,
      ignored: data.filter((t) => t.status === 'ignored').length,
    }),
    [data],
  );
  const rows = data.filter((t) => t.status === filter);

  const act = async (transaction: PaybillTransaction, action: () => Promise<unknown>, success: string) => {
    setBusyId(transaction.id);
    try {
      await action();
      toast.success(success);
      await queryClient.invalidateQueries({ queryKey: key });
      onChanged();
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Panel
      title="Paybill inbox"
      action={
        <div className="flex gap-1.5">
          {!accountIds && (
            <ActionButton size="sm" variant="secondary" icon={<FileUp className="h-3.5 w-3.5" />} onClick={() => setImportOpen(true)}>Import statement</ActionButton>
          )}
          <ActionButton size="sm" variant="ghost" icon={<RefreshCw className="h-3.5 w-3.5" />} loading={isFetching} onClick={() => refetch()}>Refresh</ActionButton>
        </div>
      }
    >
      <StatementImportDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={async (message) => {
          toast.success(message);
          await queryClient.invalidateQueries({ queryKey: key });
          onChanged();
        }}
      />
      {!matchingEnabled && (
        <div className="flex flex-col gap-3 border-b border-amber-200 bg-amber-50 px-5 py-3.5 text-sm text-amber-900 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-200 sm:flex-row sm:items-center sm:justify-between">
          <p>Automatic matching is off, so only payments made through MyBoma prompts appear here. Turn it on to catch every payment to your Paybill or Till, or import your M-Pesa or bank statement.</p>
          <ActionButton size="sm" onClick={onOpenSetup}>Set it up</ActionButton>
        </div>
      )}
      <div className="border-b border-[#221844]/[0.07] px-4 py-3.5 dark:border-white/[0.07] sm:px-5">
        <FilterChips
          value={filter}
          onChange={setFilter}
          options={[
            { id: 'unmatched', label: 'Needs matching', count: counts.unmatched },
            { id: 'matched', label: 'Matched', count: counts.matched },
            { id: 'ignored', label: 'Ignored', count: counts.ignored },
          ]}
        />
      </div>
      {rows.length === 0 ? (
        <EmptyBlock
          icon={<Inbox className="h-5 w-5" />}
          title={filter === 'unmatched' ? 'Nothing to match' : 'No payments yet'}
          body={filter === 'unmatched' ? 'Payments with an account number MyBoma could not recognise appear here for you to assign.' : 'M-Pesa payments to your Paybill or Till show up here as they arrive.'}
        />
      ) : (
        <ul className="divide-y divide-[#221844]/[0.06] dark:divide-white/[0.06]">
          {rows.map((transaction) => (
            <li key={transaction.id} className="flex flex-col gap-3 px-4 py-4 sm:px-5 lg:flex-row lg:items-center lg:justify-between">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[#161426] dark:text-white">
                  {kes(transaction.amount)} <span className="font-normal text-[#5D5A73] dark:text-slate-400">from {transaction.payerName || 'unknown payer'}</span>
                </p>
                <p className="mt-0.5 text-xs text-[#5D5A73] dark:text-slate-400">
                  {transaction.transId} · account “{transaction.billRefNumber || 'blank'}” · {shortDate(transaction.transTime || transaction.createdAt)}
                  {transaction.status === 'matched' && transaction.propertyId && ` · ${propertyName(transaction.propertyId)}${transaction.tenantRef ? ` (${tenantName(transaction.tenantRef)})` : ''}`}
                  {transaction.creditAmount > 0 && ` · ${kes(transaction.creditAmount)} unallocated credit`}
                </p>
              </div>
              {transaction.status === 'unmatched' && (
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <select
                    className={`${inputClass} h-9 sm:w-60`}
                    value={choice[transaction.id] ?? ''}
                    onChange={(e) => setChoice({ ...choice, [transaction.id]: e.target.value })}
                    aria-label="Unit this payment is for"
                  >
                    <option value="">Choose the unit…</option>
                    {letUnits.map((unit) => (
                      <option key={unit.id} value={unit.id}>{propertyName(unit.id)} — {tenantName(unit.tenantId!)}</option>
                    ))}
                  </select>
                  <div className="flex gap-2">
                    <ActionButton
                      size="sm"
                      icon={<Link2 className="h-3.5 w-3.5" />}
                      disabled={!choice[transaction.id]}
                      loading={busyId === transaction.id}
                      onClick={() => act(transaction, () => assignPaybillTransaction(transaction.id, choice[transaction.id]), 'Payment applied to the tenant’s invoices.')}
                    >
                      Apply
                    </ActionButton>
                    <ActionButton
                      size="sm"
                      variant="ghost"
                      disabled={busyId === transaction.id}
                      onClick={() => act(transaction, () => ignorePaybillTransaction(transaction.id), 'Marked as not rent.')}
                    >
                      Not rent
                    </ActionButton>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
