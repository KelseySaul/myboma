import { useMemo, useState } from 'react';
import { ArrowLeft, Building2, ChevronRight, Home, MapPin, MoreHorizontal, MoreVertical, Pencil, Plus, Trash2, UserPlus, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Pagination, usePagination } from '@/components/ui/pagination';
import { resolveMediaUrl } from '../../lib/fileUrl';
import type { Building, Property } from './types';
import { MIN_LISTING_PHOTOS } from './PropertyFormDialog';
import { ActionButton, EmptyBlock, FilterChips, MobileFilterButton, Panel, SearchInput, StatusPill, kes } from './ui';

type StatusFilter = 'all' | 'available' | 'rented' | 'booked';

interface PropertiesTabProps {
  properties: Property[];
  buildings: Building[];
  allowBuildings: boolean;
  onFreePlan: boolean;
  /** Phones use the floating "+" button for adding, so the header buttons are hidden there. */
  mobileFab?: boolean;
  tenantName: (emailOrId: string) => string;
  onAdd: () => void;
  onAddBulk: () => void;
  onEdit: (property: Property) => void;
  onDelete: (property: Property) => void;
  onAssign: (property: Property) => void;
  onShareAccess: (property: Property) => void;
  onAddBuilding: () => void;
  onEditBuilding: (building: Building) => void;
  onDeleteBuilding: (building: Building) => void;
  onUpgrade: () => void;
}

/** Two cards per row on phones, more as the screen widens. */
const GRID = 'grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5';

export default function PropertiesTab(props: PropertiesTabProps) {
  const { properties, buildings } = props;
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [building, setBuilding] = useState('all');

  const matchesStatus = (p: Property) => status === 'all' || p.status === status;
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return properties.filter((p) => {
      if (!matchesStatus(p)) return false;
      if (building !== 'all' && (building === 'none' ? p.buildingId : p.buildingId !== building)) return false;
      if (!q) return true;
      return [p.title, p.unitNumber, p.location, p.tenantId].some((v) => v?.toLowerCase().includes(q));
    });
  }, [properties, search, status, building]);

  // "All buildings" shows each building once (with its unit count) plus units not in a building.
  // Searching always lists matching units so nothing is hidden inside a collapsed building.
  const grouped = props.allowBuildings && buildings.length > 0 && building === 'all' && !search.trim();
  const buildingCards = grouped
    ? buildings
        .map((b) => {
          const units = properties.filter((p) => p.buildingId === b.id);
          return { building: b, units, matching: units.filter(matchesStatus) };
        })
        .filter((card) => status === 'all' || card.matching.length > 0)
    : [];
  const unitList = grouped ? filtered.filter((p) => !p.buildingId || !buildings.some((b) => b.id === p.buildingId)) : filtered;
  const { pageItems, ...pager } = usePagination(unitList, 20);
  const count = (s: StatusFilter) => (s === 'all' ? properties.length : properties.filter((p) => p.status === s).length);
  const openBuilding = buildings.find((b) => b.id === building) ?? null;
  const nothingToShow = buildingCards.length === 0 && unitList.length === 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-950 max-sm:pr-36 dark:text-white">Your properties</h1>
          <p className="text-sm text-zinc-500">
            {props.allowBuildings && buildings.length > 0 ? `${buildings.length} ${buildings.length === 1 ? 'building' : 'buildings'} · ` : ''}
            {count('rented')} occupied
            {count('booked') > 0 ? ` · ${count('booked')} booked` : ''}
            {' · '}
            {count('available')} vacant
          </p>
        </div>
        <div className="hidden flex-wrap gap-2 sm:flex">
          <div data-tour="landlord-add-property">
            <ActionButton icon={<Plus className="h-4 w-4" />} onClick={props.onAdd}>Add property</ActionButton>
          </div>
          {props.allowBuildings && (
            <>
              <ActionButton variant="secondary" icon={<Building2 className="h-4 w-4" />} onClick={props.onAddBuilding}>Add building</ActionButton>
              {buildings.length > 0 && <ActionButton variant="secondary" onClick={props.onAddBulk}>Add several units</ActionButton>}
            </>
          )}
        </div>
        {/* Phones without the "+" button: one primary action, the rest under "More". */}
        {!props.mobileFab && (
          <div className="flex gap-2 sm:hidden">
            <div data-tour="landlord-add-property" className="flex-1">
              <ActionButton className="w-full" icon={<Plus className="h-4 w-4" />} onClick={props.onAdd}>Add property</ActionButton>
            </div>
            {props.allowBuildings && (
              <DropdownMenu>
                <DropdownMenuTrigger render={<Button type="button" variant="outline" size="icon" aria-label="More add options"><MoreHorizontal /></Button>} />
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onClick={props.onAddBuilding}><Building2 className="h-4 w-4" /> Add building</DropdownMenuItem>
                  {buildings.length > 0 && <DropdownMenuItem onClick={props.onAddBulk}><Plus className="h-4 w-4" /> Add several units</DropdownMenuItem>}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        )}
      </div>

      {props.onFreePlan && (
        <div className="flex flex-col gap-3 rounded-xl border border-zinc-200 bg-zinc-50 p-3.5 sm:flex-row sm:items-center sm:justify-between sm:p-4 dark:border-zinc-800 dark:bg-zinc-900">
          <p className="text-xs sm:text-sm text-zinc-600 dark:text-zinc-300">Your Free plan includes up to 2 units (1 building). Upgrade anytime for more units, buildings, reminders, and caretakers.</p>
          <ActionButton size="sm" onClick={props.onUpgrade}>Upgrade plan</ActionButton>
        </div>
      )}

      {/* Phones: search plus one Filter button (status and building) in a bottom sheet. */}
      <div className="flex items-center gap-2 sm:hidden">
        <div className="min-w-0 flex-1">
          <SearchInput value={search} onChange={setSearch} placeholder="Search name, unit or tenant" />
        </div>
        <MobileFilterButton
          sections={[
            {
              title: 'Status',
              value: status,
              defaultValue: 'all',
              onChange: (id) => setStatus(id as StatusFilter),
              options: [
                { id: 'all', label: 'All', count: count('all') },
                { id: 'rented', label: 'Occupied', count: count('rented') },
                { id: 'available', label: 'Vacant', count: count('available') },
                { id: 'booked', label: 'Booked', count: count('booked') },
              ],
            },
            ...(props.allowBuildings && buildings.length > 0
              ? [{
                  title: 'Building',
                  value: building,
                  defaultValue: 'all',
                  onChange: setBuilding,
                  options: [
                    { id: 'all', label: 'All buildings' },
                    { id: 'none', label: 'Not in a building' },
                    ...buildings.map((b) => ({ id: b.id, label: b.name })),
                  ],
                }]
              : []),
          ]}
        />
      </div>

      <div className="hidden flex-col gap-3 sm:flex lg:flex-row lg:items-center lg:justify-between">
        <FilterChips
          value={status}
          onChange={setStatus}
          options={[
            { id: 'all', label: 'All', count: count('all') },
            { id: 'rented', label: 'Occupied', count: count('rented') },
            { id: 'available', label: 'Vacant', count: count('available') },
            { id: 'booked', label: 'Booked', count: count('booked') },
          ]}
        />
        <div className="flex flex-col gap-2 sm:flex-row">
          {props.allowBuildings && buildings.length > 0 && (
            <select
              value={building}
              onChange={(e) => setBuilding(e.target.value)}
              className="h-11 rounded-xl border border-zinc-200 bg-white px-3 text-sm dark:border-zinc-700 dark:bg-zinc-900"
              aria-label="Filter by building"
            >
              <option value="all">All buildings</option>
              <option value="none">Not in a building</option>
              {buildings.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          )}
          <SearchInput value={search} onChange={setSearch} placeholder="Search name, unit or tenant" />
        </div>
      </div>

      {openBuilding && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex min-w-0 items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => setBuilding('all')}
              aria-label="Back to all buildings"
            >
              <ArrowLeft />
            </Button>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-zinc-950 dark:text-white">{openBuilding.name}</p>
              <p className="truncate text-xs text-zinc-500">
                {properties.filter((p) => p.buildingId === openBuilding.id).length} units
                {openBuilding.address ? ` · ${openBuilding.address}` : ''}
              </p>
            </div>
          </div>
          <BuildingMenu building={openBuilding} onEdit={props.onEditBuilding} onDelete={props.onDeleteBuilding} />
        </div>
      )}

      {nothingToShow ? (
        <Panel>
          {properties.length === 0 && buildings.length === 0 ? (
            <EmptyBlock icon={<Home className="h-5 w-5" />} title="No properties yet" body="Add your first house or unit with at least 2 photos. Once the MyBoma team verifies it, vacant units appear on the public listings." action={<ActionButton icon={<Plus className="h-4 w-4" />} onClick={props.onAdd}>Add property</ActionButton>} />
          ) : openBuilding && properties.every((p) => p.buildingId !== openBuilding.id) ? (
            <EmptyBlock icon={<Building2 className="h-5 w-5" />} title="No units in this building yet" body="Edit the building to add units in one go." action={<ActionButton icon={<Plus className="h-4 w-4" />} onClick={() => props.onEditBuilding(openBuilding)}>Add units</ActionButton>} />
          ) : (
            <EmptyBlock title="Nothing matches" body="Try a different search or filter." />
          )}
        </Panel>
      ) : (
        <>
          {buildingCards.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">Buildings</h2>
              <div className={GRID}>
                {buildingCards.map(({ building: b, units, matching }) => {
                  const cover = units.find((u) => u.images?.[0])?.images[0];
                  const occupied = units.filter((u) => u.status === 'rented').length;
                  const booked = units.filter((u) => u.status === 'booked').length;
                  const vacant = units.filter((u) => u.status === 'available').length;
                  return (
                    <article key={b.id} className="group overflow-hidden rounded-xl border border-zinc-200 bg-white transition hover:shadow-md hover:shadow-zinc-900/5 dark:border-zinc-800 dark:bg-zinc-900">
                      <button type="button" onClick={() => setBuilding(b.id)} className="block w-full text-left" aria-label={`Open ${b.name}`}>
                        <span className="relative block aspect-[4/3] w-full overflow-hidden bg-zinc-100 dark:bg-zinc-800">
                          {cover ? (
                            <img src={resolveMediaUrl(cover)} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover transition duration-500 group-hover:scale-105" />
                          ) : (
                            <span className="flex h-full items-center justify-center text-zinc-400"><Building2 className="h-7 w-7" /></span>
                          )}
                          <span className="absolute left-2 top-2 rounded-full bg-black/65 px-2 py-0.5 text-[11px] font-semibold text-white">
                            {status === 'all' ? units.length : matching.length} {(status === 'all' ? units.length : matching.length) === 1 ? 'unit' : 'units'}
                          </span>
                        </span>
                        <span className="block p-2.5 sm:p-3">
                          <span className="flex items-center justify-between gap-1">
                            <span className="truncate text-sm font-semibold text-zinc-950 dark:text-white">{b.name}</span>
                            <ChevronRight className="h-4 w-4 shrink-0 text-zinc-400" />
                          </span>
                          {b.address && (
                            <span className="mt-0.5 flex items-center gap-1 truncate text-[11px] text-zinc-500 sm:text-xs">
                              <MapPin className="h-3 w-3 shrink-0" /> <span className="truncate">{b.address}</span>
                            </span>
                          )}
                          <span className="mt-1.5 block text-[11px] text-zinc-500 sm:text-xs">
                            {occupied} occupied{booked > 0 ? ` · ${booked} booked` : ''} · {vacant} vacant
                          </span>
                        </span>
                      </button>
                    </article>
                  );
                })}
              </div>
            </section>
          )}

          {unitList.length > 0 && (
            <section className="space-y-2">
              {buildingCards.length > 0 && <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">Units not in a building</h2>}
              <div className={GRID}>
                {pageItems.map((property) => (
                  <UnitCard key={property.id} property={property} buildings={buildings} {...props} />
                ))}
              </div>
              <Pagination {...pager} onPageChange={pager.setPage} label="properties" />
            </section>
          )}
        </>
      )}
    </div>
  );
}

function BuildingMenu({ building, onEdit, onDelete }: { building: Building; onEdit: (b: Building) => void; onDelete: (b: Building) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button type="button" variant="ghost" size="icon" aria-label={`Options for ${building.name}`}><MoreVertical /></Button>} />
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => onEdit(building)}><Pencil className="h-4 w-4" /> Edit building, photo & units</DropdownMenuItem>
        <DropdownMenuItem onClick={() => onDelete(building)} className="text-red-600"><Trash2 className="h-4 w-4" /> Delete building</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Why a vacant unit is (not yet) on the public homepage listings. */
function ListingBadge({ property }: { property: Property }) {
  const photosNeeded = Math.max(0, MIN_LISTING_PHOTOS - (property.images?.length ?? 0));
  const label = photosNeeded > 0
    ? `Add ${photosNeeded} ${photosNeeded === 1 ? 'photo' : 'photos'} to list`
    : !property.contactPhone && !property.listingVerifiedAt
      ? 'Add a contact phone to list'
      : !property.listingVerifiedAt
        ? 'Awaiting verification'
        : null;
  if (!label) return null;
  return (
    <span className="absolute bottom-2 left-2 right-2 truncate rounded-full bg-amber-100/95 px-2 py-0.5 text-center text-[11px] font-medium text-amber-900 dark:bg-amber-900/90 dark:text-amber-100">
      {label}
    </span>
  );
}

function UnitCard({ property, buildings, ...props }: { property: Property; buildings: Building[] } & PropertiesTabProps) {
  return (
    <article className="group overflow-hidden rounded-xl border border-zinc-200 bg-white transition hover:shadow-md hover:shadow-zinc-900/5 dark:border-zinc-800 dark:bg-zinc-900">
      <button type="button" onClick={() => props.onEdit(property)} className="relative block aspect-[4/3] w-full overflow-hidden bg-zinc-100 dark:bg-zinc-800" aria-label={`Edit ${property.title}`}>
        {property.images?.[0] ? (
          <img src={resolveMediaUrl(property.images[0])} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover transition duration-500 group-hover:scale-105" />
        ) : (
          <span className="flex h-full items-center justify-center text-xs text-zinc-400">No photo yet</span>
        )}
        <span className="absolute left-2 top-2"><StatusPill status={property.status} /></span>
        {property.status === 'available' && <ListingBadge property={property} />}
      </button>
      <div className="p-2.5 sm:p-3">
        <div className="flex items-start justify-between gap-1">
          <div className="min-w-0">
            <h3 className="truncate text-sm font-semibold text-zinc-950 dark:text-white">{property.title}</h3>
            <p className="truncate text-[11px] text-zinc-500 sm:text-xs">
              {[property.unitNumber && `Unit ${property.unitNumber}`, buildings.find((b) => b.id === property.buildingId)?.name, property.location].filter(Boolean).join(' · ')}
            </p>
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button type="button" variant="ghost" size="icon-sm" aria-label={`Options for ${property.title}`} className="-mr-1"><MoreVertical /></Button>} />
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => props.onEdit(property)}><Pencil className="h-4 w-4" /> Edit</DropdownMenuItem>
              {property.status !== 'rented' && property.type !== 'bnb' && <DropdownMenuItem onClick={() => props.onAssign(property)}><UserPlus className="h-4 w-4" /> Assign tenant</DropdownMenuItem>}
              <DropdownMenuItem onClick={() => props.onShareAccess(property)}><Users className="h-4 w-4" /> Add a manager</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => props.onDelete(property)} className="text-red-600"><Trash2 className="h-4 w-4" /> Delete</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <div className="mt-2 flex flex-col gap-1 border-t border-zinc-100 pt-2 sm:flex-row sm:items-center sm:justify-between sm:gap-2 dark:border-zinc-800">
          <p className="text-xs font-semibold tabular-nums text-zinc-950 sm:text-sm dark:text-white">
            {kes(property.price)}
            <span className="font-normal text-zinc-500">/{property.type === 'bnb' ? 'night' : 'month'}</span>
          </p>
          {property.status === 'rented' && property.tenantId ? (
            <span className="truncate text-[11px] text-zinc-500 sm:text-xs">{props.tenantName(property.tenantId)}</span>
          ) : property.status === 'available' ? (
            <Button type="button" variant="link" size="xs" onClick={() => props.onAssign(property)} className="h-auto self-start p-0 text-[11px] sm:self-auto sm:text-xs">
              Assign tenant
            </Button>
          ) : null}
        </div>
      </div>
    </article>
  );
}
