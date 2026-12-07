import { useEffect, useMemo, useState } from 'react';
import { detectColumns, parseCsv, statementRows, type ColumnMap, type StatementRow } from '../../../../../shared/ownerStatement';
import { importStatement } from '../../../lib/api';
import { FormDialog, useSubmit } from '../dialogs';
import { Field, inputClass, kes } from '../ui';

type Source = 'mpesa_statement' | 'bank';
const NONE = -1;

/**
 * Upload an M-Pesa organisation-portal statement or a bank CSV. Columns are detected
 * automatically (and can be corrected); money-in rows are matched to units on the server.
 */
export default function StatementImportDialog({ open, onClose, onImported }: { open: boolean; onClose: () => void; onImported: (message: string) => void }) {
  const [source, setSource] = useState<Source>('mpesa_statement');
  const [fileName, setFileName] = useState('');
  const [table, setTable] = useState<string[][]>([]);
  const [columns, setColumns] = useState<ColumnMap | null>(null);
  const { busy, error, setError, submit } = useSubmit(onClose);

  useEffect(() => {
    if (open) {
      setFileName('');
      setTable([]);
      setColumns(null);
      setError(null);
    }
  }, [open]);

  const header = table[0] ?? [];
  const rows: StatementRow[] = useMemo(() => (columns ? statementRows(table.slice(1), columns) : []), [table, columns]);
  const total = rows.reduce((sum, row) => sum + row.amount, 0);

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 5_000_000) return setError('That file is over 5 MB. Export a shorter date range.');
    setFileName(file.name);
    const parsed = parseCsv(await file.text());
    // Statements often start with a few title lines: the header is the first row we recognise.
    const headerIndex = parsed.findIndex((row) => detectColumns(row));
    const usable = headerIndex >= 0 ? parsed.slice(headerIndex) : parsed;
    setTable(usable);
    setColumns(headerIndex >= 0 ? detectColumns(usable[0]) : null);
    setError(headerIndex >= 0 ? null : 'Could not recognise the columns. Pick them below.');
  };

  const setColumn = (key: keyof ColumnMap, value: number) => {
    const next = { ...(columns ?? { reference: NONE, date: NONE, amount: NONE }), [key]: value === NONE && !['reference', 'date', 'amount'].includes(key) ? undefined : value } as ColumnMap;
    setColumns(next);
  };

  const columnSelect = (key: keyof ColumnMap, label: string, optional = false) => (
    <Field label={label}>
      <select className={inputClass} value={columns?.[key] ?? NONE} onChange={(e) => setColumn(key, Number(e.target.value))}>
        <option value={NONE}>{optional ? 'Not in this file' : 'Choose a column…'}</option>
        {header.map((name, index) => <option key={index} value={index}>{name || `Column ${index + 1}`}</option>)}
      </select>
    </Field>
  );

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title="Import a statement"
      description="Payments already recorded (by M-Pesa prompts, Paybill matching or an earlier import) are skipped, so importing the same statement twice is safe."
      submitLabel={rows.length ? `Import ${rows.length} payment${rows.length === 1 ? '' : 's'}` : 'Import'}
      busy={busy}
      error={error}
      size="lg"
      onSubmit={() => {
        if (!columns || columns.reference < 0 || columns.date < 0 || columns.amount < 0) return setError('Choose the reference, date and amount columns.');
        if (rows.length === 0) return setError('No money-in rows found in this file.');
        submit(async () => {
          let summary = { imported: 0, duplicates: 0, matched: 0, unmatched: 0, amountApplied: 0 };
          // Chunks keep each request well under the server's body limit.
          for (let i = 0; i < rows.length; i += 500) {
            const part = await importStatement(source, rows.slice(i, i + 500));
            summary = {
              imported: summary.imported + part.imported,
              duplicates: summary.duplicates + part.duplicates,
              matched: summary.matched + part.matched,
              unmatched: summary.unmatched + part.unmatched,
              amountApplied: summary.amountApplied + part.amountApplied,
            };
          }
          onImported(
            `${summary.matched} payment${summary.matched === 1 ? '' : 's'} (${kes(summary.amountApplied)}) applied to tenants` +
              `${summary.unmatched ? `, ${summary.unmatched} waiting in the inbox` : ''}${summary.duplicates ? `, ${summary.duplicates} already recorded` : ''}.`,
          );
        });
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Statement type">
          <select className={inputClass} value={source} onChange={(e) => setSource(e.target.value as Source)}>
            <option value="mpesa_statement">M-Pesa organisation statement</option>
            <option value="bank">Bank statement</option>
          </select>
        </Field>
        <Field label="CSV file" hint={source === 'mpesa_statement' ? 'M-Pesa org portal → Statements → export as CSV.' : 'Export from internet banking as CSV.'}>
          <input className={`${inputClass} pt-2.5`} type="file" accept=".csv,text/csv" onChange={(e) => readFile(e.target.files?.[0])} />
        </Field>
      </div>
      {fileName && header.length > 0 && (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            {columnSelect('reference', 'Reference / receipt')}
            {columnSelect('date', 'Date')}
            {columnSelect('amount', 'Amount in')}
            {columnSelect('accountRef', 'Account number', true)}
            {columnSelect('payerName', 'Payer', true)}
            {columnSelect('narration', 'Description', true)}
          </div>
          <p className="rounded-lg bg-zinc-50 px-3 py-2 text-sm text-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">
            {rows.length} money-in row{rows.length === 1 ? '' : 's'} totalling {kes(total)} in {fileName}.
          </p>
        </>
      )}
    </FormDialog>
  );
}
