import { useEffect, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { uploadFile, type AssignTenantOptions } from '../../lib/api';
import { resolveMediaUrl } from '../../lib/fileUrl';
import PhotoCaptureControl from '../PhotoCaptureControl';
import { addMonthsToBillingDate, billingToday } from '../../../../shared/rentInvoices';
import MapPicker from '../MapPicker';
import type { Building, Property, PropertyType } from './types';
import { ActionButton, Field, inputClass } from './ui';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Shared shell: closes only when not busy, error line, cancel + primary action. */
export function FormDialog({
  open, onClose, title, description, children, submitLabel, onSubmit, error, busy, danger, size = 'md',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  submitLabel: string;
  onSubmit: () => void;
  error?: string | null;
  busy?: boolean;
  danger?: boolean;
  size?: 'sm' | 'md' | 'lg';
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent size={size}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit();
          }}
        >
          {children}
          {error && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300" role="alert">{error}</p>}
          <DialogFooter>
            <ActionButton variant="secondary" onClick={onClose} disabled={busy}>Cancel</ActionButton>
            <ActionButton type="submit" variant={danger ? 'danger' : 'primary'} loading={busy}>{submitLabel}</ActionButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Wraps an async submit with busy + error state. Returns true on success. */
export function useSubmit(onClose: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await action();
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, submit };
}

/* Confirm ------------------------------------------------------------------ */

export interface ConfirmRequest {
  title: string;
  body: string;
  confirmLabel: string;
  danger?: boolean;
  action: () => Promise<void>;
}

export function ConfirmDialog({ request, onClose }: { request: ConfirmRequest | null; onClose: () => void }) {
  const { busy, error, setError, submit } = useSubmit(onClose);
  useEffect(() => setError(null), [request]);
  return (
    <FormDialog
      open={Boolean(request)}
      onClose={onClose}
      title={request?.title ?? ''}
      description={request?.body}
      submitLabel={request?.confirmLabel ?? 'Confirm'}
      danger={request?.danger}
      busy={busy}
      error={error}
      size="sm"
      onSubmit={() => request && submit(request.action)}
    />
  );
}

/* Move-in deposit & advance payments helper -------------------------------- */

type DepositMode = 'none' | 'bill_now' | 'paid';

interface MoveInPaymentState {
  depositMode: DepositMode;
  depositAmount: string;
  advanceRentPaid: boolean;
  prepaidMonths: string;
  paymentMethod: 'mpesa' | 'cash' | 'bank';
  paymentReference: string;
}

const defaultMoveInPayment = (unitRent?: number | null): MoveInPaymentState => ({
  depositMode: 'none',
  depositAmount: unitRent ? String(Math.round(Number(unitRent))) : '',
  advanceRentPaid: false,
  prepaidMonths: '1',
  paymentMethod: 'mpesa',
  paymentReference: '',
});

const toAssignTenantOptions = (state: MoveInPaymentState): AssignTenantOptions => {
  const months = state.advanceRentPaid ? Math.max(1, Math.min(24, Math.floor(Number(state.prepaidMonths) || 1))) : 0;
  const hasDeposit = state.depositMode !== 'none';
  const depositNum = hasDeposit ? Math.max(0, Number(state.depositAmount) || 0) : undefined;
  const depositPaid = state.depositMode === 'paid';
  const requireDeposit = state.depositMode === 'bill_now';
  return {
    depositPaid: depositPaid || undefined,
    requireDeposit: requireDeposit || undefined,
    billDepositWithFirstRent: requireDeposit && months === 0 ? true : undefined,
    depositAmount: depositNum,
    prepaidMonths: months > 0 ? months : undefined,
    paymentMethod: depositPaid || months > 0 ? state.paymentMethod : undefined,
    paymentReference: (depositPaid || months > 0) && state.paymentReference.trim() ? state.paymentReference.trim() : undefined,
  };
};

function MoveInPaymentFields({
  value,
  onChange,
  unitRent,
}: {
  value: MoveInPaymentState;
  onChange: (next: MoveInPaymentState) => void;
  unitRent?: number | null;
}) {
  const monthsCount = value.advanceRentPaid ? Math.max(1, Math.min(24, Math.floor(Number(value.prepaidMonths) || 1))) : 0;
  const nextDueIso = addMonthsToBillingDate(billingToday(), Math.max(1, monthsCount));
  const nextDueFormatted = new Date(`${nextDueIso}T00:00:00Z`).toLocaleDateString('en-KE', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const rentNum = Number(unitRent || 0);
  const depositNum = value.depositMode !== 'none' ? Math.max(0, Number(value.depositAmount) || rentNum) : 0;
  const showMethod = value.depositMode === 'paid' || value.advanceRentPaid;

  const setDepositMode = (mode: DepositMode) => {
    onChange({
      ...value,
      depositMode: mode,
      depositAmount:
        mode !== 'none' && !value.depositAmount && rentNum > 0 ? String(Math.round(rentNum)) : value.depositAmount,
    });
  };

  return (
    <div className="space-y-3 rounded-xl border border-zinc-200/90 bg-zinc-50/70 p-3.5 dark:border-zinc-800 dark:bg-zinc-900/60">
      <div>
        <p className="text-xs font-semibold text-zinc-900 dark:text-white">Security deposit &amp; move-in rent</p>
        <p className="mt-0.5 text-[11px] leading-4 text-zinc-500">
          Bill a refundable security deposit + first month rent together (e.g. KSh 10,000 + KSh 10,000 = KSh 20,000) or record what&apos;s already paid.
        </p>
      </div>

      {/* Security Deposit 3-Way Selector */}
      <div className="space-y-2">
        <p className="text-[11px] font-semibold text-zinc-700 dark:text-zinc-300">Security deposit (refundable at move-out)</p>
        <div className="grid grid-cols-3 gap-0.5 rounded-lg bg-zinc-100 p-0.5 dark:bg-white/[0.06]">
          {[
            { id: 'none' as const, label: 'No deposit' },
            { id: 'bill_now' as const, label: 'Bill now (unpaid)' },
            { id: 'paid' as const, label: 'Already paid' },
          ].map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setDepositMode(opt.id)}
              className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                value.depositMode === opt.id
                  ? 'bg-white text-zinc-900 shadow-xs dark:bg-white/10 dark:text-white'
                  : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {value.depositMode !== 'none' && (
          <Field label="Security deposit amount (KSh)">
            <input
              type="number"
              min={0}
              inputMode="numeric"
              value={value.depositAmount}
              onChange={(e) => onChange({ ...value, depositAmount: e.target.value })}
              placeholder={rentNum > 0 ? String(Math.round(rentNum)) : 'e.g. 10000'}
              className={inputClass}
            />
          </Field>
        )}
      </div>

      {/* Advance Rent Months Toggle */}
      <label className="flex cursor-pointer items-center gap-2.5 text-xs font-medium text-zinc-800 dark:text-zinc-200">
        <input
          type="checkbox"
          checked={value.advanceRentPaid}
          onChange={(e) => onChange({ ...value, advanceRentPaid: e.target.checked })}
          className="h-4 w-4 rounded border-zinc-300 accent-[#5B21B6]"
        />
        First month (or advance months) rent already paid
      </label>

      {value.advanceRentPaid && (
        <div className="space-y-2.5 pl-6">
          <div className="flex flex-wrap gap-1.5">
            {[
              { months: '1', label: '1st month' },
              { months: '2', label: '2 months' },
              { months: '3', label: '3 months' },
              { months: '6', label: '6 months' },
              { months: '12', label: '12 months' },
            ].map((preset) => (
              <button
                key={preset.months}
                type="button"
                onClick={() => onChange({ ...value, prepaidMonths: preset.months })}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                  value.prepaidMonths === preset.months
                    ? 'border-[#5B21B6] bg-violet-50 text-violet-900 ring-2 ring-violet-500/20 dark:border-violet-400 dark:bg-violet-500/15 dark:text-white'
                    : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200'
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>
          <Field label="Number of months paid (1–24)">
            <input
              type="number"
              min={1}
              max={24}
              inputMode="numeric"
              value={value.prepaidMonths}
              onChange={(e) => onChange({ ...value, prepaidMonths: e.target.value })}
              className={inputClass}
            />
          </Field>
        </div>
      )}

      {showMethod && (
        <div className="grid gap-2.5 pt-1 sm:grid-cols-2">
          <Field label="Paid via">
            <select
              className={inputClass}
              value={value.paymentMethod}
              onChange={(e) => onChange({ ...value, paymentMethod: e.target.value as 'mpesa' | 'cash' | 'bank' })}
            >
              <option value="mpesa">M-Pesa</option>
              <option value="cash">Cash</option>
              <option value="bank">Bank transfer</option>
            </select>
          </Field>
          <Field label="Reference (optional)">
            <input
              className={inputClass}
              value={value.paymentReference}
              onChange={(e) => onChange({ ...value, paymentReference: e.target.value })}
              placeholder="e.g. M-Pesa code or receipt #"
              maxLength={160}
            />
          </Field>
        </div>
      )}

      {/* Live Move-in Breakdown Preview */}
      {value.depositMode === 'bill_now' && !value.advanceRentPaid && depositNum > 0 && (
        <p className="rounded-lg border border-violet-200/80 bg-violet-50/70 px-3 py-2 text-[11px] leading-4 text-violet-900 dark:border-violet-500/30 dark:bg-violet-500/15 dark:text-violet-200">
          Creates a <strong>Move-in invoice of KSh {(rentNum + depositNum).toLocaleString('en-KE')}</strong> due today (
          <strong>KSh {depositNum.toLocaleString('en-KE')}</strong> refundable deposit +{' '}
          <strong>KSh {rentNum.toLocaleString('en-KE')}</strong> 1st month rent). Deposit is marked <strong>Held</strong> automatically once paid.
        </p>
      )}

      {value.advanceRentPaid && (
        <p className="rounded-lg border border-violet-200/80 bg-violet-50/70 px-3 py-2 text-[11px] leading-4 text-violet-900 dark:border-violet-500/30 dark:bg-violet-500/15 dark:text-violet-200">
          {value.depositMode === 'paid' && depositNum > 0 && (
            <>
              <strong>KSh {depositNum.toLocaleString('en-KE')}</strong> security deposit (Held) +{' '}
            </>
          )}
          <strong>{monthsCount} {monthsCount === 1 ? 'month' : 'months'}</strong> of rent will be marked as paid. Next rent invoice will be scheduled for{' '}
          <strong>{nextDueFormatted}</strong>, with zero arrears notices before then.
        </p>
      )}
    </div>
  );
}

/* Invite tenant ------------------------------------------------------------ */

export function InviteTenantDialog({ open, onClose, vacantUnits, onInvite }: {
  open: boolean;
  onClose: () => void;
  vacantUnits: Property[];
  onInvite: (values: {
    email: string;
    name: string;
    phone: string;
    propertyId: string;
    initialPayments?: AssignTenantOptions;
  }) => Promise<void>;
}) {
  const [values, setValues] = useState({ email: '', name: '', phone: '', propertyId: 'none' });
  const [moveIn, setMoveIn] = useState<MoveInPaymentState>(() => defaultMoveInPayment());
  const { busy, error, setError, submit } = useSubmit(onClose);
  useEffect(() => {
    if (open) {
      setValues({ email: '', name: '', phone: '', propertyId: 'none' });
      setMoveIn(defaultMoveInPayment());
      setError(null);
    }
  }, [open]);

  const selectedUnit = vacantUnits.find((p) => p.id === values.propertyId);

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title="Invite a tenant"
      description="We email them a secure link to set up their account. Only they can use it, and it expires after 7 days."
      submitLabel="Send invite"
      busy={busy}
      error={error}
      onSubmit={() => {
        if (!EMAIL_RE.test(values.email.trim())) return setError('Enter a valid email address.');
        if (values.name.trim().length < 2) return setError("Enter the tenant's name.");
        submit(() =>
          onInvite({
            ...values,
            email: values.email.trim().toLowerCase(),
            name: values.name.trim(),
            phone: values.phone.trim(),
            initialPayments: values.propertyId !== 'none' ? toAssignTenantOptions(moveIn) : undefined,
          }),
        );
      }}
    >
      <Field label="Full name">
        <input className={inputClass} value={values.name} onChange={(e) => setValues({ ...values, name: e.target.value })} placeholder="e.g. Jane Wanjiru" autoComplete="off" />
      </Field>
      <Field label="Email">
        <input className={inputClass} type="email" value={values.email} onChange={(e) => setValues({ ...values, email: e.target.value })} placeholder="jane@example.com" autoComplete="off" />
      </Field>
      <Field label="Phone (optional)">
        <input className={inputClass} type="tel" value={values.phone} onChange={(e) => setValues({ ...values, phone: e.target.value })} placeholder="+254 7xx xxx xxx" />
      </Field>
      {vacantUnits.length > 0 && (
        <Field label="Unit (optional)" hint="Assigning a unit now lets you record any deposit or advance rent paid.">
          <select
            className={inputClass}
            value={values.propertyId}
            onChange={(e) => {
              const nextId = e.target.value;
              const unit = vacantUnits.find((u) => u.id === nextId);
              setValues({ ...values, propertyId: nextId });
              if (unit && !moveIn.depositAmount) {
                setMoveIn((prev) => ({ ...prev, depositAmount: String(Math.round(Number(unit.price || 0))) }));
              }
            }}
          >
            <option value="none">Assign later</option>
            {vacantUnits.map((p) => <option key={p.id} value={p.id}>{p.title}{p.unitNumber ? ` (${p.unitNumber})` : ''}</option>)}
          </select>
        </Field>
      )}
      {values.propertyId !== 'none' && (
        <MoveInPaymentFields value={moveIn} onChange={setMoveIn} unitRent={selectedUnit?.price} />
      )}
    </FormDialog>
  );
}

/* Assign tenant to unit ---------------------------------------------------- */

export function AssignDialog({ open, onClose, fixedProperty, fixedEmail, vacantUnits, tenantOptions, onAssign }: {
  open: boolean;
  onClose: () => void;
  fixedProperty?: Property | null;
  fixedEmail?: string | null;
  vacantUnits: Property[];
  tenantOptions: { email: string; name: string }[];
  onAssign: (propertyId: string, email: string, options?: AssignTenantOptions) => Promise<void>;
}) {
  const [propertyId, setPropertyId] = useState('');
  const [email, setEmail] = useState('');
  const [moveIn, setMoveIn] = useState<MoveInPaymentState>(() => defaultMoveInPayment(fixedProperty?.price));
  const { busy, error, setError, submit } = useSubmit(onClose);
  useEffect(() => {
    if (open) {
      const initialUnit = fixedProperty ?? vacantUnits[0] ?? null;
      setPropertyId(initialUnit?.id ?? '');
      setEmail(fixedEmail ?? tenantOptions[0]?.email ?? '');
      setMoveIn(defaultMoveInPayment(initialUnit?.price));
      setError(null);
    }
  }, [open, fixedProperty]);

  const activeUnit = fixedProperty ?? vacantUnits.find((p) => p.id === propertyId) ?? null;

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title="Assign tenant"
      description="Mark the unit occupied and optionally record deposit or advance rent already received."
      submitLabel="Assign"
      busy={busy}
      error={error}
      onSubmit={() => {
        if (!propertyId) return setError('Choose a unit.');
        if (!EMAIL_RE.test(email.trim())) return setError('Choose a tenant or enter their email.');
        submit(() => onAssign(propertyId, email.trim().toLowerCase(), toAssignTenantOptions(moveIn)));
      }}
    >
      {fixedProperty ? (
        <p className="rounded-xl bg-zinc-50 px-3 py-2 text-sm dark:bg-zinc-800">Unit: <span className="font-semibold">{fixedProperty.title}</span></p>
      ) : (
        <Field label="Unit">
          <select
            className={inputClass}
            value={propertyId}
            onChange={(e) => {
              const nextId = e.target.value;
              setPropertyId(nextId);
              const unit = vacantUnits.find((u) => u.id === nextId);
              if (unit && !moveIn.depositAmount) {
                setMoveIn((prev) => ({ ...prev, depositAmount: String(Math.round(Number(unit.price || 0))) }));
              }
            }}
          >
            {vacantUnits.length === 0 && <option value="">No vacant units</option>}
            {vacantUnits.map((p) => <option key={p.id} value={p.id}>{p.title}{p.unitNumber ? ` (${p.unitNumber})` : ''}</option>)}
          </select>
        </Field>
      )}
      {fixedEmail ? (
        <p className="rounded-xl bg-zinc-50 px-3 py-2 text-sm dark:bg-zinc-800">Tenant: <span className="font-semibold">{fixedEmail}</span></p>
      ) : (
        <Field label="Tenant" hint={tenantOptions.length ? undefined : 'Invite the tenant first, or type an email of an existing tenant.'}>
          {tenantOptions.length ? (
            <select className={inputClass} value={email} onChange={(e) => setEmail(e.target.value)}>
              {tenantOptions.map((t) => <option key={t.email} value={t.email}>{t.name ? `${t.name} (${t.email})` : t.email}</option>)}
            </select>
          ) : (
            <input className={inputClass} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="tenant@example.com" />
          )}
        </Field>
      )}

      <MoveInPaymentFields value={moveIn} onChange={setMoveIn} unitRent={activeUnit?.price} />
    </FormDialog>
  );
}

/* Building ----------------------------------------------------------------- */

export interface NewUnitsPlan {
  type: PropertyType;
  price: number;
  prefix: string;
  start: number;
  count: number;
}

export interface BuildingSaveValues {
  name: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
  /** Uploaded building photo, copied onto the chosen units. */
  photoUrl: string | null;
  /** Existing unit ids and `new:<unitNumber>` keys that should get the photo. */
  photoUnitKeys: string[];
  newUnits: NewUnitsPlan | null;
}

type AddressResult = { label: string; latitude: number; longitude: number };

/** Free OpenStreetMap global address lookup; debounced and cancelled as the user types. */
function useAddressSearch(query: string) {
  const [results, setResults] = useState<AddressResult[]>([]);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    const q = query.trim();
    if (q.length < 4) {
      setResults([]);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&accept-language=en&q=${encodeURIComponent(q)}`;
        const response = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
        const rows = response.ok ? ((await response.json()) as Array<{ display_name: string; lat: string; lon: string }>) : [];
        setResults(
          rows
            .map((row) => ({ label: row.display_name, latitude: Number(Number(row.lat).toFixed(6)), longitude: Number(Number(row.lon).toFixed(6)) }))
            .filter((row) => Number.isFinite(row.latitude) && Number.isFinite(row.longitude)),
        );
      } catch {
        if (!controller.signal.aborted) setResults([]);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 650);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [query]);
  return { results, loading };
}

const shortAddress = (label: string) => label.split(',').slice(0, 3).map((part) => part.trim()).join(', ');

export function BuildingDialog({ open, onClose, building, existingUnits = [], remainingUnits = null, onSave }: {
  open: boolean;
  onClose: () => void;
  building: Building | null;
  existingUnits?: Property[];
  remainingUnits?: number | null;
  onSave: (values: BuildingSaveValues) => Promise<void>;
}) {
  const [values, setValues] = useState({ name: '', address: '', latitude: null as number | null, longitude: null as number | null });
  const [addressQuery, setAddressQuery] = useState('');
  const [pinTouched, setPinTouched] = useState(false);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [addUnits, setAddUnits] = useState(false);
  const [units, setUnits] = useState({ type: 'residential' as PropertyType, price: '', prefix: '', start: '1', count: '5' });
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [photoTarget, setPhotoTarget] = useState<'all' | 'choose'>('all');
  const [chosen, setChosen] = useState<string[]>([]);
  const { busy, error, setError, submit } = useSubmit(onClose);
  const { results, loading } = useAddressSearch(addressQuery);

  useEffect(() => {
    if (open) {
      const hasPin = building?.latitude != null && building?.longitude != null;
      setValues({
        name: building?.name ?? '',
        address: building?.address ?? '',
        latitude: hasPin ? Number(building!.latitude) : null,
        longitude: hasPin ? Number(building!.longitude) : null,
      });
      setAddressQuery('');
      setPinTouched(hasPin);
      setShowSuggestions(false);
      setAddUnits(!building);
      setUnits({ type: 'residential', price: '', prefix: '', start: '1', count: building ? '1' : '5' });
      setPhotoUrl(null);
      setPhotoTarget('all');
      setChosen([]);
      setError(null);
    }
  }, [open, building]);

  // Typing an address drops the pin on the best match until the landlord moves it by hand.
  useEffect(() => {
    if (!pinTouched && results[0]) {
      setValues((v) => ({ ...v, latitude: results[0].latitude, longitude: results[0].longitude }));
    }
  }, [results, pinTouched]);

  const count = addUnits ? Number(units.count) || 0 : 0;
  const start = Number(units.start) || 1;
  const newUnitNumbers = Array.from({ length: Math.min(count, 100) }, (_, i) => `${units.prefix.trim()}${start + i}`);
  const unitChoices = [
    ...existingUnits.map((unit) => ({ key: unit.id, label: unit.unitNumber ? `Unit ${unit.unitNumber}` : unit.title })),
    ...newUnitNumbers.map((number) => ({ key: `new:${number}`, label: `Unit ${number} (new)` })),
  ];

  const onPhoto = async (files: File[]) => {
    const file = files.find((f) => f.type.startsWith('image/'));
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) return setError('That photo is larger than 15 MB.');
    setUploading(true);
    try {
      const { url } = await uploadFile(file, file.name);
      setPhotoUrl(url);
    } catch (err: any) {
      setError(err?.message || 'Could not upload the photo.');
    } finally {
      setUploading(false);
    }
  };

  const toggleChosen = (key: string) => setChosen((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      size="lg"
      title={building ? 'Edit building' : 'Add building'}
      description="Group units that share an address, like a block of apartments."
      submitLabel={building ? 'Save building' : count > 0 ? `Add building & ${count} ${count === 1 ? 'unit' : 'units'}` : 'Add building'}
      busy={busy || uploading}
      error={error}
      onSubmit={() => {
        if (values.name.trim().length < 2) return setError('Enter the building name.');
        if (addUnits) {
          if (!Number(units.price)) return setError('Enter the monthly rent for the new units.');
          if (count < 1 || count > 100) return setError('Add between 1 and 100 units at a time.');
          if (remainingUnits !== null && count > remainingUnits) {
            return setError(`Your plan allows ${remainingUnits} more ${remainingUnits === 1 ? 'unit' : 'units'}. Add extra units or upgrade your plan to add more.`);
          }
        }
        if (photoUrl && photoTarget === 'choose' && chosen.length === 0) return setError('Choose at least one unit for the photo, or use it for all units.');
        submit(() =>
          onSave({
            name: values.name.trim(),
            address: values.address.trim(),
            latitude: values.latitude,
            longitude: values.longitude,
            photoUrl,
            photoUnitKeys: !photoUrl ? [] : photoTarget === 'all' ? unitChoices.map((c) => c.key) : chosen,
            newUnits: addUnits ? { type: units.type, price: Number(units.price), prefix: units.prefix.trim(), start, count } : null,
          }),
        );
      }}
    >
      <Field label="Name"><input className={inputClass} value={values.name} onChange={(e) => setValues({ ...values, name: e.target.value })} placeholder="e.g. Sunrise Apartments" /></Field>
      <div className="relative">
        <Field label="Address" hint={loading ? 'Searching…' : 'Start typing and the map pin will follow the address.'}>
          <input
            className={inputClass}
            value={values.address}
            autoComplete="off"
            onChange={(e) => {
              setValues({ ...values, address: e.target.value });
              setAddressQuery(e.target.value);
              setPinTouched(false);
              setShowSuggestions(true);
            }}
            onFocus={() => setShowSuggestions(true)}
            onBlur={() => window.setTimeout(() => setShowSuggestions(false), 150)}
            placeholder="e.g. Argwings Kodhek Rd, Kilimani"
          />
        </Field>
        {showSuggestions && results.length > 0 && (
          <ul role="listbox" className="absolute inset-x-0 top-full z-[1000] mt-1 max-h-56 overflow-auto rounded-xl border border-zinc-200 bg-white py-1 shadow-lg dark:border-zinc-700 dark:bg-zinc-900">
            {results.map((result) => (
              <li key={`${result.latitude},${result.longitude}`}>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setValues((v) => ({ ...v, address: shortAddress(result.label), latitude: result.latitude, longitude: result.longitude }));
                    setPinTouched(true);
                    setShowSuggestions(false);
                  }}
                  className="block w-full px-3 py-2 text-left text-sm text-zinc-700 hover:bg-zinc-50 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  {result.label}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <MapPicker
        value={values.latitude === null || values.longitude === null ? null : { latitude: values.latitude, longitude: values.longitude }}
        onChange={({ latitude, longitude }) => {
          setPinTouched(true);
          setValues((v) => ({ ...v, latitude, longitude }));
        }}
        onClear={() => {
          setPinTouched(true);
          setValues((v) => ({ ...v, latitude: null, longitude: null }));
        }}
      />

      <div className="rounded-xl border border-zinc-200 p-3.5 dark:border-zinc-800">
        <label className="flex items-center gap-2 text-sm font-medium text-zinc-900 dark:text-white">
          <input type="checkbox" checked={addUnits} onChange={(e) => setAddUnits(e.target.checked)} className="h-4 w-4 accent-zinc-900" />
          {building ? 'Add more units to this building' : 'Add units now'}
        </label>
        {addUnits && (
          <div className="mt-3 grid gap-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={units.type === 'bnb' ? 'Nightly rate (KSh)' : 'Monthly rent (KSh)'}><input className={inputClass} type="number" inputMode="numeric" value={units.price} onChange={(e) => setUnits({ ...units, price: e.target.value })} /></Field>
              <Field label="Type">
                <select className={inputClass} value={units.type} onChange={(e) => setUnits({ ...units, type: e.target.value as PropertyType })}>
                  <option value="residential">Home</option>
                  <option value="commercial">Commercial</option>
                  <option value="bnb">Short stay</option>
                </select>
              </Field>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <Field label="Prefix"><input className={inputClass} value={units.prefix} onChange={(e) => setUnits({ ...units, prefix: e.target.value })} placeholder="A" maxLength={8} /></Field>
              <Field label="Start at"><input className={inputClass} type="number" min={0} value={units.start} onChange={(e) => setUnits({ ...units, start: e.target.value })} /></Field>
              <Field label="How many"><input className={inputClass} type="number" min={1} max={100} value={units.count} onChange={(e) => setUnits({ ...units, count: e.target.value })} /></Field>
            </div>
            {newUnitNumbers.length > 0 && (
              <p className="text-xs text-zinc-500">
                Units {newUnitNumbers[0]}
                {newUnitNumbers.length > 1 ? ` to ${newUnitNumbers[newUnitNumbers.length - 1]}` : ''} · edit each one afterwards
              </p>
            )}
          </div>
        )}
      </div>

      <div className="rounded-xl border border-zinc-200 p-3.5 dark:border-zinc-800">
        <p className="text-sm font-medium text-zinc-900 dark:text-white">Building photo <span className="font-normal text-zinc-500">(optional)</span></p>
        {photoUrl ? (
          <div className="mt-3 flex items-center gap-3">
            <img src={resolveMediaUrl(photoUrl)} alt="" className="h-16 w-24 rounded-lg object-cover" />
            <Button type="button" variant="link" size="xs" onClick={() => setPhotoUrl(null)} className="h-auto p-0">
              Remove photo
            </Button>
          </div>
        ) : (
          <PhotoCaptureControl className="mt-3" uploading={uploading} uploadLabel="Upload photo" captureLabel="Take photo" onFiles={onPhoto} />
        )}
        {photoUrl && (
          <div className="mt-3 grid gap-2">
            <div className="inline-flex justify-self-start rounded-lg bg-zinc-100 p-0.5 dark:bg-white/[0.06]" role="radiogroup" aria-label="Which units get this photo">
              {(['all', 'choose'] as const).map((target) => (
                <button
                  key={target}
                  type="button"
                  role="radio"
                  aria-checked={photoTarget === target}
                  onClick={() => setPhotoTarget(target)}
                  className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    photoTarget === target
                      ? 'bg-white text-zinc-900 shadow-xs dark:bg-white/10 dark:text-white'
                      : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                  }`}
                >
                  {target === 'all' ? 'Use for all units' : 'Choose units'}
                </button>
              ))}
            </div>
            {photoTarget === 'choose' &&
              (unitChoices.length === 0 ? (
                <p className="text-xs text-zinc-500">Add units above first, then pick which ones get this photo.</p>
              ) : (
                <div className="flex max-h-40 flex-wrap gap-1.5 overflow-auto">
                  {unitChoices.map((choice) => (
                    <button
                      key={choice.key}
                      type="button"
                      aria-pressed={chosen.includes(choice.key)}
                      onClick={() => toggleChosen(choice.key)}
                      className={`rounded-lg border px-2.5 py-1 text-xs transition ${
                        chosen.includes(choice.key)
                          ? 'border-[#5B21B6] bg-violet-50 text-violet-900 ring-2 ring-violet-500/20 dark:border-violet-400 dark:bg-violet-500/15 dark:text-white'
                          : 'border-zinc-200 text-zinc-700 hover:border-zinc-400 dark:border-zinc-700 dark:text-zinc-200'
                      }`}
                    >
                      {choice.label}
                    </button>
                  ))}
                </div>
              ))}
          </div>
        )}
      </div>
    </FormDialog>
  );
}

/* Several units at once ----------------------------------------------------- */

export function BulkUnitsDialog({ open, onClose, buildings, remaining, onCreate }: {
  open: boolean;
  onClose: () => void;
  buildings: Building[];
  remaining: number | null;
  onCreate: (values: { buildingId: string; type: PropertyType; price: number; prefix: string; start: number; count: number }) => Promise<void>;
}) {
  const [values, setValues] = useState({ buildingId: '', type: 'residential' as PropertyType, price: '', prefix: '', start: '1', count: '5' });
  const { busy, error, setError, submit } = useSubmit(onClose);
  useEffect(() => {
    if (open) {
      setValues((v) => ({ ...v, buildingId: buildings[0]?.id ?? '', price: '', prefix: '', start: '1', count: '5' }));
      setError(null);
    }
  }, [open]);

  const count = Number(values.count) || 0;
  const start = Number(values.start) || 1;
  const preview = count > 0 ? `${values.prefix}${start}${count > 1 ? ` to ${values.prefix}${start + count - 1}` : ''}` : '';

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title="Add several units"
      description="Create numbered units in a building in one go. You can edit each one afterwards."
      submitLabel={count > 0 ? `Create ${count} units` : 'Create units'}
      busy={busy}
      error={error}
      onSubmit={() => {
        if (!values.buildingId) return setError('Choose a building.');
        if (!Number(values.price)) return setError('Enter the rent for these units.');
        if (count < 1 || count > 100) return setError('Create between 1 and 100 units at a time.');
        if (remaining !== null && count > remaining) return setError(`Your plan allows ${remaining} more ${remaining === 1 ? 'unit' : 'units'}. Add extra units or upgrade your plan to add more.`);
        submit(() => onCreate({ buildingId: values.buildingId, type: values.type, price: Number(values.price), prefix: values.prefix.trim(), start, count }));
      }}
    >
      <Field label="Building">
        <select className={inputClass} value={values.buildingId} onChange={(e) => setValues({ ...values, buildingId: e.target.value })}>
          {buildings.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={values.type === 'bnb' ? 'Nightly rate (KSh)' : 'Monthly rent (KSh)'}><input className={inputClass} type="number" inputMode="numeric" value={values.price} onChange={(e) => setValues({ ...values, price: e.target.value })} /></Field>
        <Field label="Type">
          <select className={inputClass} value={values.type} onChange={(e) => setValues({ ...values, type: e.target.value as PropertyType })}>
            <option value="residential">Home</option>
            <option value="commercial">Commercial</option>
            <option value="bnb">Short stay</option>
          </select>
        </Field>
      </div>
      <div className="grid grid-cols-3 gap-3">
        <Field label="Prefix"><input className={inputClass} value={values.prefix} onChange={(e) => setValues({ ...values, prefix: e.target.value })} placeholder="A" maxLength={8} /></Field>
        <Field label="Start at"><input className={inputClass} type="number" min={0} value={values.start} onChange={(e) => setValues({ ...values, start: e.target.value })} /></Field>
        <Field label="How many"><input className={inputClass} type="number" min={1} max={100} value={values.count} onChange={(e) => setValues({ ...values, count: e.target.value })} /></Field>
      </div>
      {preview && <p className="text-sm text-zinc-500">Units {preview}</p>}
    </FormDialog>
  );
}

/* Expense ------------------------------------------------------------------ */

export function ExpenseDialog({ open, onClose, properties, onSave }: {
  open: boolean;
  onClose: () => void;
  properties: Property[];
  onSave: (values: { propertyId: string | null; category: string; description: string; amount: number; expenseDate: string }) => Promise<void>;
}) {
  const today = () => new Date().toISOString().slice(0, 10);
  const [values, setValues] = useState({ propertyId: 'none', category: 'maintenance', description: '', amount: '', expenseDate: today() });
  const { busy, error, setError, submit } = useSubmit(onClose);
  useEffect(() => {
    if (open) {
      setValues({ propertyId: 'none', category: 'maintenance', description: '', amount: '', expenseDate: today() });
      setError(null);
    }
  }, [open]);

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title="Record an expense"
      description="Costs are subtracted from your rent income in reports."
      submitLabel="Save expense"
      busy={busy}
      error={error}
      onSubmit={() => {
        if (!(Number(values.amount) > 0)) return setError('Enter the amount.');
        if (!values.description.trim()) return setError('Say what the expense was for.');
        submit(() => onSave({
          propertyId: values.propertyId === 'none' ? null : values.propertyId,
          category: values.category,
          description: values.description.trim(),
          amount: Number(values.amount),
          expenseDate: values.expenseDate,
        }));
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Amount (KSh)"><input className={inputClass} type="number" inputMode="numeric" value={values.amount} onChange={(e) => setValues({ ...values, amount: e.target.value })} /></Field>
        <Field label="Date"><input className={inputClass} type="date" value={values.expenseDate} onChange={(e) => setValues({ ...values, expenseDate: e.target.value })} /></Field>
      </div>
      <Field label="What was it for?"><input className={inputClass} value={values.description} onChange={(e) => setValues({ ...values, description: e.target.value })} placeholder="e.g. Plumber fixed kitchen sink" /></Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Category">
          <select className={inputClass} value={values.category} onChange={(e) => setValues({ ...values, category: e.target.value })}>
            <option value="maintenance">Repairs</option>
            <option value="utilities">Water & electricity</option>
            <option value="security">Security</option>
            <option value="cleaning">Cleaning</option>
            <option value="taxes">Taxes & fees</option>
            <option value="other">Other</option>
          </select>
        </Field>
        <Field label="Property (optional)">
          <select className={inputClass} value={values.propertyId} onChange={(e) => setValues({ ...values, propertyId: e.target.value })}>
            <option value="none">All properties</option>
            {properties.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
          </select>
        </Field>
      </div>
    </FormDialog>
  );
}

/* Add a manager ------------------------------------------------------------ */

export function ManagerDialog({ open, onClose, property, onAdd }: {
  open: boolean;
  onClose: () => void;
  property: Property | null;
  onAdd: (email: string) => Promise<void>;
}) {
  const [email, setEmail] = useState('');
  const { busy, error, setError, submit } = useSubmit(onClose);
  useEffect(() => {
    if (open) {
      setEmail('');
      setError(null);
    }
  }, [open]);

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title="Add a manager"
      description={property ? `Let someone help manage ${property.title}. They need a MyBoma account with this email.` : undefined}
      submitLabel="Add manager"
      busy={busy}
      error={error}
      onSubmit={() => {
        if (!EMAIL_RE.test(email.trim())) return setError('Enter a valid email address.');
        submit(() => onAdd(email.trim().toLowerCase()));
      }}
    >
      <Field label="Manager's email"><input className={inputClass} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="manager@example.com" /></Field>
    </FormDialog>
  );
}
