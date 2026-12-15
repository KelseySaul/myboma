/**
 * Pure rules behind the agency portfolio (routes/admin.ts `/admin/agency/*`): which owners an
 * agency may see, how per-landlord rows roll up into the portfolio, the statement month, and
 * whether an agency may edit the branding of the platform it sits on. Kept free of the DB so
 * the scoping is unit tested (backend/tests/agency-portfolio.test.ts).
 */

export interface AgencyOwnerRow {
  uid: string;
  managedByAdminId: string | null;
  displayName: string;
  email: string;
  avatarUrl?: string | null;
  phone?: string | null;
  managementFeePercent?: string | number | null;
}

export interface PortfolioInput {
  agencyId: string;
  owners: AgencyOwnerRow[];
  units: Array<{landlordId: string; units: number; occupied: number}>;
  arrears: Array<{landlordId: string; amount: number | string}>;
  openRepairs: Array<{landlordId: string; n: number}>;
  tenants: Array<{landlordId: string; n: number}>;
  statements: Array<{landlordId: string; billed: number; collected: number; commission: number; expenses: number; net: number; closing: number}>;
}

export interface PortfolioLandlord {
  uid: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  phone: string | null;
  /** True for the agency's own units (shown as "Your own units"). */
  isAgency: boolean;
  managementFeePercent: number;
  units: number;
  occupied: number;
  tenants: number;
  billed: number;
  collected: number;
  commission: number;
  expenses: number;
  net: number;
  /** Still owed to the owner at the end of the month (opening + net - payouts). */
  payable: number;
  arrears: number;
  openRepairs: number;
}

export interface PortfolioTotals {
  landlords: number;
  units: number;
  occupied: number;
  occupancyPercent: number;
  collected: number;
  commission: number;
  arrears: number;
  openRepairs: number;
}

const money = (value: number | string | null | undefined) => Math.round((Number(value) || 0) * 100) / 100;

/** The agency itself plus the landlords it manages. Nothing else, whatever the input holds. */
export const agencyOwnerIds = (agencyId: string, owners: Array<Pick<AgencyOwnerRow, 'uid' | 'managedByAdminId'>>) => [
  agencyId,
  ...owners.filter((o) => o.uid !== agencyId && o.managedByAdminId === agencyId).map((o) => o.uid),
];

const displayName = (owner: Pick<AgencyOwnerRow, 'displayName' | 'email'>) =>
  owner.displayName && owner.displayName !== 'User' ? owner.displayName : owner.email;

/**
 * Rolls the per-landlord aggregates into portfolio cards and totals. Every row is filtered
 * to the agency's own owner ids again here, so a query that ever returned a foreign row
 * still could not leak it. The agency's own card is kept only when it has units.
 */
export const buildAgencyPortfolio = (input: PortfolioInput): {landlords: PortfolioLandlord[]; totals: PortfolioTotals} => {
  const allowed = new Set(agencyOwnerIds(input.agencyId, input.owners));
  const owners = input.owners.filter((o) => allowed.has(o.uid));
  const by = <T extends {landlordId: string}>(rows: T[]) => {
    const map = new Map<string, T>();
    for (const row of rows) if (allowed.has(row.landlordId)) map.set(row.landlordId, row);
    return map;
  };
  const units = by(input.units);
  const arrears = by(input.arrears);
  const repairs = by(input.openRepairs);
  const tenants = by(input.tenants);
  const statements = by(input.statements);

  const landlords = owners
    .map((owner): PortfolioLandlord => {
      const u = units.get(owner.uid);
      const s = statements.get(owner.uid);
      return {
        uid: owner.uid,
        name: displayName(owner),
        email: owner.email,
        avatarUrl: owner.avatarUrl ?? null,
        phone: owner.phone ?? null,
        isAgency: owner.uid === input.agencyId,
        managementFeePercent: Number(owner.managementFeePercent ?? 0),
        units: Number(u?.units ?? 0),
        occupied: Number(u?.occupied ?? 0),
        tenants: Number(tenants.get(owner.uid)?.n ?? 0),
        billed: money(s?.billed),
        collected: money(s?.collected),
        commission: money(s?.commission),
        expenses: money(s?.expenses),
        net: money(s?.net),
        payable: money(s?.closing),
        arrears: money(arrears.get(owner.uid)?.amount),
        openRepairs: Number(repairs.get(owner.uid)?.n ?? 0),
      };
    })
    .filter((row) => !row.isAgency || row.units > 0)
    // Landlords first by size; the agency's own units last.
    .sort((a, b) => Number(a.isAgency) - Number(b.isAgency) || b.units - a.units || a.name.localeCompare(b.name));

  const sum = (pick: (row: PortfolioLandlord) => number) => money(landlords.reduce((total, row) => total + pick(row), 0));
  const totalUnits = sum((r) => r.units);
  const occupied = sum((r) => r.occupied);
  return {
    landlords,
    totals: {
      landlords: landlords.filter((r) => !r.isAgency).length,
      units: totalUnits,
      occupied,
      occupancyPercent: totalUnits > 0 ? Math.round((occupied / totalUnits) * 100) : 0,
      collected: sum((r) => r.collected),
      commission: sum((r) => r.commission),
      arrears: sum((r) => r.arrears),
      openRepairs: sum((r) => r.openRepairs),
    },
  };
};

export interface PortfolioPropertyInput {
  id: string;
  landlordId: string;
  buildingId: string | null;
  title: string;
  unitNumber: string | null;
  status: string;
  type: string;
  price: number | string;
  location: string;
}

/** A building (all its units together) or a standalone unit, for "Properties at a glance". */
export interface PortfolioPlace {
  id: string;
  kind: 'building' | 'unit';
  name: string;
  location: string;
  landlordId: string;
  landlordName: string;
  isAgency: boolean;
  units: number;
  occupied: number;
  monthlyRent: number;
  arrears: number;
}

/**
 * Groups the agency's units into places: one row per building, one per unit outside a
 * building. Units of owners outside the agency are dropped. Biggest places first.
 */
export const buildPortfolioPlaces = (input: {
  agencyId: string;
  owners: AgencyOwnerRow[];
  properties: PortfolioPropertyInput[];
  buildings: Array<{id: string; name: string}>;
  arrears: Array<{propertyId: string; amount: number | string}>;
}): PortfolioPlace[] => {
  const allowed = new Set(agencyOwnerIds(input.agencyId, input.owners));
  const ownerName = new Map(input.owners.map((o) => [o.uid, displayName(o)]));
  const buildingName = new Map(input.buildings.map((b) => [b.id, b.name]));
  const arrears = new Map(input.arrears.map((a) => [a.propertyId, money(a.amount)]));
  const places = new Map<string, PortfolioPlace>();

  for (const p of input.properties) {
    if (!allowed.has(p.landlordId)) continue;
    const inBuilding = Boolean(p.buildingId && buildingName.has(p.buildingId));
    const key = inBuilding ? `b:${p.buildingId}` : `u:${p.id}`;
    let place = places.get(key);
    if (!place) {
      place = {
        id: inBuilding ? p.buildingId! : p.id,
        kind: inBuilding ? 'building' : 'unit',
        name: inBuilding ? buildingName.get(p.buildingId!)! : p.unitNumber ? `${p.title} · ${p.unitNumber}` : p.title,
        location: p.location,
        landlordId: p.landlordId,
        landlordName: ownerName.get(p.landlordId) ?? '',
        isAgency: p.landlordId === input.agencyId,
        units: 0,
        occupied: 0,
        monthlyRent: 0,
        arrears: 0,
      };
      places.set(key, place);
    }
    place.units += 1;
    if (p.status !== 'available') place.occupied += 1;
    place.monthlyRent = money(place.monthlyRent + money(p.price));
    place.arrears = money(place.arrears + (arrears.get(p.id) ?? 0));
  }

  return [...places.values()].sort((a, b) => b.units - a.units || b.monthlyRent - a.monthlyRent || a.name.localeCompare(b.name));
};

/** Units per property type (residential, commercial, bnb), for the mix chart. */
export const buildUnitTypeMix = (agencyId: string, owners: AgencyOwnerRow[], properties: Array<Pick<PortfolioPropertyInput, 'landlordId' | 'type'>>) => {
  const allowed = new Set(agencyOwnerIds(agencyId, owners));
  const counts = new Map<string, number>();
  for (const p of properties) if (allowed.has(p.landlordId)) counts.set(p.type, (counts.get(p.type) ?? 0) + 1);
  return [...counts.entries()].map(([type, units]) => ({type, units})).sort((a, b) => b.units - a.units);
};

/** The `count` months ending with `month` ("YYYY-MM"), oldest first. */
export const trailingMonths = (month: string, count: number) => {
  const [year, mon] = month.split('-').map(Number);
  return Array.from({length: count}, (_, i) => {
    const d = new Date(Date.UTC(year, mon - 1 - (count - 1 - i), 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  });
};

/**
 * Rent billed vs collected per month (by invoice due month), refundable deposits left out
 * the same way owner statements do. `billed` / `collected` are the caller's deposit-aware
 * amount functions so this stays in step with shared/billing.ts.
 */
export const buildCollectionTrend = <I extends {dueDate: string}>(
  months: string[],
  invoices: I[],
  billed: (invoice: I) => number,
  collected: (invoice: I) => number,
) => {
  const rows = new Map(months.map((m) => [m, {month: m, billed: 0, collected: 0}]));
  for (const invoice of invoices) {
    const row = rows.get(String(invoice.dueDate).slice(0, 7));
    if (!row) continue;
    row.billed = money(row.billed + billed(invoice));
    row.collected = money(row.collected + collected(invoice));
  }
  return [...rows.values()];
};

/** A calendar month as [from, to] (inclusive dates). Falls back to the month of `today`. */
export const statementMonth = (month: unknown, today: string) => {
  const value = typeof month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : today.slice(0, 7);
  const [year, mon] = value.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, mon, 0)).getUTCDate();
  return {month: value, from: `${value}-01`, to: `${value}-${String(lastDay).padStart(2, '0')}`};
};

/**
 * Whether an agency may edit the brand of the platform its account sits on:
 * - no platform yet (or it no longer exists): one is created for it;
 * - it owns the platform (owner email or owner membership): it may update it;
 * - otherwise it belongs to someone else's white-label workspace and may not touch it.
 */
export const agencyBrandingAccess = (input: {
  agencyEmail: string;
  platform: {ownerEmail: string | null} | null;
  isOwnerMember: boolean;
}): 'create' | 'update' | 'forbidden' => {
  if (!input.platform) return 'create';
  const owner = (input.platform.ownerEmail ?? '').trim().toLowerCase();
  if (input.isOwnerMember || (owner && owner === input.agencyEmail.trim().toLowerCase())) return 'update';
  return 'forbidden';
};
