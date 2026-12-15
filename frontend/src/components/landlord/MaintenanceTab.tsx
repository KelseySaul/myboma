import { useMemo, useState } from 'react';
import { CheckCircle2, Hammer, RotateCcw, Wrench } from 'lucide-react';
import { BottomSheet, SheetAction } from '../ui-mobile/BottomSheet';
import { Pagination, usePagination } from '@/components/ui/pagination';
import type { MaintenanceRequest, RequestStatus } from './types';
import { ActionButton, EmptyBlock, FilterChips, MobileFilterButton, Panel, SearchInput, StatusPill, shortDate } from './ui';

type Filter = 'open' | RequestStatus | 'all';

interface MaintenanceTabProps {
  enabled: boolean;
  requests: MaintenanceRequest[];
  propertyName: (id: string) => string;
  tenantName: (emailOrId: string) => string;
  isBusy: (key: string) => boolean;
  onStatusChange: (request: MaintenanceRequest, status: RequestStatus, resolutionNotes?: string) => void;
  onUpgrade: () => void;
}

const PRIORITY_ORDER = { urgent: 0, high: 1, medium: 2, low: 3 } as const;

export default function MaintenanceTab({ enabled, requests, propertyName, tenantName, isBusy, onStatusChange, onUpgrade }: MaintenanceTabProps) {
  const [filter, setFilter] = useState<Filter>('open');
  const [search, setSearch] = useState('');
  const [notesById, setNotesById] = useState<Record<string, string>>({});
  // Phones: one Update button per request opens this sheet with the status and note actions.
  const [sheetRequest, setSheetRequest] = useState<MaintenanceRequest | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return requests
      .filter((r) => (filter === 'all' ? true : filter === 'open' ? r.status !== 'resolved' : r.status === filter))
      .filter((r) => !q || [r.title, r.description, propertyName(r.propertyId)].some((v) => v.toLowerCase().includes(q)))
      .sort((a, b) => PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] || new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [requests, filter, search]);

  const { pageItems, ...pager } = usePagination(filtered, 10);

  const filterOptions: { id: Filter; label: string; count: number }[] = [
    { id: 'open', label: 'Open', count: requests.filter((r) => r.status !== 'resolved').length },
    { id: 'pending', label: 'New', count: requests.filter((r) => r.status === 'pending').length },
    { id: 'in-progress', label: 'In progress', count: requests.filter((r) => r.status === 'in-progress').length },
    { id: 'resolved', label: 'Fixed', count: requests.filter((r) => r.status === 'resolved').length },
    { id: 'all', label: 'All', count: requests.length },
  ];

  if (!enabled) {
    return (
      <Panel>
        <EmptyBlock
          icon={<Wrench className="h-5 w-5" />}
          title="Repairs are part of the Pro plans"
          body="Tenants report problems from their phone with a description and urgency. You update the status and they are kept informed."
          action={<ActionButton onClick={onUpgrade}>See plans</ActionButton>}
        />
      </Panel>
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-zinc-950 dark:text-white">Repairs</h1>
        <p className="text-sm text-zinc-500">Requests from your tenants, most urgent first.</p>
      </div>

      <div className="flex items-center gap-2 sm:hidden">
        <div className="min-w-0 flex-1">
          <SearchInput value={search} onChange={setSearch} placeholder="Search repairs" />
        </div>
        <MobileFilterButton
          sections={[{ value: filter, defaultValue: 'open', onChange: (id) => setFilter(id as Filter), options: filterOptions }]}
        />
      </div>

      <div className="hidden flex-col gap-3 sm:flex lg:flex-row lg:items-center lg:justify-between">
        <FilterChips value={filter} onChange={setFilter} options={filterOptions} />
        <SearchInput value={search} onChange={setSearch} placeholder="Search repairs" />
      </div>

      <Panel>
        {filtered.length === 0 ? (
          <EmptyBlock icon={<Wrench className="h-5 w-5" />} title={requests.length ? 'Nothing here' : 'No repair requests'} body={requests.length ? 'Try another filter.' : 'When a tenant reports a problem it shows up here.'} />
        ) : (
          <>
            <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {pageItems.map((request) => {
                const noteDraft = notesById[request.id] ?? request.resolutionNotes ?? '';
                const noteChanged = noteDraft.trim() !== (request.resolutionNotes ?? '').trim();
                return (
                  <li key={request.id} className="space-y-3 px-5 py-4">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-semibold text-zinc-950 dark:text-white">{request.title}</p>
                          <StatusPill status={request.status} />
                          {(request.priority === 'urgent' || request.priority === 'high') && <StatusPill status={request.priority} />}
                        </div>
                        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-300">{request.description}</p>
                        {request.resolutionNotes && (
                          <p className="mt-1.5 rounded-lg bg-violet-50/80 px-2.5 py-1.5 text-xs text-violet-900 dark:bg-violet-500/15 dark:text-violet-200">
                            <span className="font-semibold">Update note:</span> {request.resolutionNotes}
                          </p>
                        )}
                        <p className="mt-1 text-xs text-zinc-500">
                          {propertyName(request.propertyId)} · {tenantName(request.tenantId)} · {shortDate(request.createdAt)}
                        </p>
                      </div>
                      <ActionButton
                        size="sm"
                        variant="secondary"
                        className="self-start sm:hidden"
                        loading={isBusy(`req-${request.id}`)}
                        onClick={() => {
                          setSheetRequest(request);
                          setSheetOpen(true);
                        }}
                      >
                        Update
                      </ActionButton>
                      <div className="hidden shrink-0 flex-wrap gap-2 sm:flex">
                        {request.status === 'pending' && (
                          <ActionButton size="sm" variant="secondary" loading={isBusy(`req-${request.id}`)} onClick={() => onStatusChange(request, 'in-progress', noteDraft)}>
                            Start work
                          </ActionButton>
                        )}
                        {request.status !== 'resolved' ? (
                          <ActionButton size="sm" loading={isBusy(`req-${request.id}`)} onClick={() => onStatusChange(request, 'resolved', noteDraft)}>
                            Mark fixed
                          </ActionButton>
                        ) : (
                          <ActionButton size="sm" variant="ghost" loading={isBusy(`req-${request.id}`)} onClick={() => onStatusChange(request, 'in-progress', noteDraft)}>
                            Reopen
                          </ActionButton>
                        )}
                      </div>
                    </div>
                    <div className="hidden gap-2 sm:flex sm:flex-row sm:items-center">
                      <input
                        type="text"
                        value={noteDraft}
                        onChange={(e) => setNotesById((prev) => ({ ...prev, [request.id]: e.target.value }))}
                        placeholder="Add an update note for the tenant (e.g. Plumber scheduled for Tuesday 10am)…"
                        className="h-9 flex-1 rounded-xl border border-zinc-200 bg-zinc-50/70 px-3 text-xs text-zinc-900 outline-none focus:border-zinc-900 focus:bg-white dark:border-zinc-700 dark:bg-zinc-900 dark:text-white"
                      />
                      {noteChanged && (
                        <ActionButton
                          size="sm"
                          variant="secondary"
                          loading={isBusy(`req-${request.id}`)}
                          onClick={() => onStatusChange(request, request.status, noteDraft)}
                        >
                          Save note
                        </ActionButton>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
            <div className="px-5 pb-4"><Pagination {...pager} onPageChange={pager.setPage} label="requests" /></div>
          </>
        )}
      </Panel>

      {sheetRequest && (
        <RequestSheet
          open={sheetOpen}
          onOpenChange={setSheetOpen}
          request={sheetRequest}
          subtitle={`${propertyName(sheetRequest.propertyId)} · ${tenantName(sheetRequest.tenantId)}`}
          note={notesById[sheetRequest.id] ?? sheetRequest.resolutionNotes ?? ''}
          onNoteChange={(value) => setNotesById((prev) => ({ ...prev, [sheetRequest.id]: value }))}
          onStatusChange={onStatusChange}
        />
      )}
    </div>
  );
}

/** Phone sheet for one repair: move it along, and leave the tenant an update note. */
function RequestSheet({ open, onOpenChange, request, subtitle, note, onNoteChange, onStatusChange }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  request: MaintenanceRequest;
  subtitle: string;
  note: string;
  onNoteChange: (value: string) => void;
  onStatusChange: MaintenanceTabProps['onStatusChange'];
}) {
  const noteChanged = note.trim() !== (request.resolutionNotes ?? '').trim();
  return (
    <BottomSheet
      open={open}
      onOpenChange={onOpenChange}
      title={request.title}
      description={subtitle}
      footer={
        <div className="space-y-2">
          <textarea
            value={note}
            onChange={(e) => onNoteChange(e.target.value)}
            rows={2}
            aria-label="Update note for the tenant"
            placeholder="Update note for the tenant, e.g. Plumber coming Tuesday 10am"
            className="w-full resize-none rounded-xl border border-zinc-200 bg-zinc-50/70 px-3 py-2 text-base text-zinc-900 outline-none focus:border-zinc-900 focus:bg-white dark:border-zinc-700 dark:bg-zinc-900 dark:text-white"
          />
          <ActionButton
            variant="secondary"
            className="h-11 w-full"
            disabled={!noteChanged}
            onClick={() => {
              onStatusChange(request, request.status, note);
              onOpenChange(false);
            }}
          >
            Save note
          </ActionButton>
        </div>
      }
    >
      {request.status === 'pending' && (
        <SheetAction icon={Hammer} tone="maintenance" label="Start work" hint="Tell the tenant it is being handled" onSelect={() => onStatusChange(request, 'in-progress', note)} />
      )}
      {request.status !== 'resolved' ? (
        <SheetAction icon={CheckCircle2} tone="payments" label="Mark fixed" hint="The tenant is told it is done" onSelect={() => onStatusChange(request, 'resolved', note)} />
      ) : (
        <SheetAction icon={RotateCcw} tone="neutral" label="Reopen" hint="Move it back to in progress" onSelect={() => onStatusChange(request, 'in-progress', note)} />
      )}
    </BottomSheet>
  );
}
