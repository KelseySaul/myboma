import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {
  agencyBrandingAccess,
  agencyOwnerIds,
  buildAgencyPortfolio,
  buildCollectionTrend,
  buildPortfolioPlaces,
  buildUnitTypeMix,
  statementMonth,
  trailingMonths,
} from '../server/agencyPortfolio';

const AGENCY = 'agency-1';
const OTHER_AGENCY = 'agency-2';

const owners = [
  {uid: AGENCY, managedByAdminId: null, displayName: 'Acme Homes', email: 'acme@example.com', managementFeePercent: '0'},
  {uid: 'll-a', managedByAdminId: AGENCY, displayName: 'Alice', email: 'alice@example.com', managementFeePercent: '10'},
  {uid: 'll-b', managedByAdminId: AGENCY, displayName: 'User', email: 'bob@example.com', managementFeePercent: '8'},
  // Another agency's landlord that a broken query might return: must never appear.
  {uid: 'll-x', managedByAdminId: OTHER_AGENCY, displayName: 'Xena', email: 'xena@example.com', managementFeePercent: '5'},
];

const statement = (landlordId: string, collected: number) => ({
  landlordId,
  billed: collected,
  collected,
  commission: collected / 10,
  expenses: 0,
  net: collected * 0.9,
  closing: collected * 0.9,
});

describe('agency portfolio scoping', () => {
  it('limits owners to the agency and the landlords it manages', () => {
    assert.deepEqual(agencyOwnerIds(AGENCY, owners), [AGENCY, 'll-a', 'll-b']);
    assert.deepEqual(agencyOwnerIds(OTHER_AGENCY, owners), [OTHER_AGENCY, 'll-x']);
  });

  it('drops rows belonging to other agencies from cards and totals', () => {
    const {landlords, totals} = buildAgencyPortfolio({
      agencyId: AGENCY,
      owners,
      units: [
        {landlordId: 'll-a', units: 10, occupied: 8},
        {landlordId: 'll-b', units: 4, occupied: 2},
        {landlordId: 'll-x', units: 50, occupied: 50},
      ],
      arrears: [
        {landlordId: 'll-a', amount: '12000'},
        {landlordId: 'll-x', amount: '999999'},
      ],
      openRepairs: [
        {landlordId: 'll-b', n: 3},
        {landlordId: 'll-x', n: 40},
      ],
      tenants: [{landlordId: 'll-a', n: 8}],
      statements: [statement('ll-a', 100000), statement('ll-b', 20000), statement('ll-x', 5_000_000)],
    });

    assert.deepEqual(
      landlords.map((l) => l.uid),
      ['ll-a', 'll-b'],
    );
    assert.equal(landlords.find((l) => l.uid === 'll-b')?.name, 'bob@example.com');
    assert.deepEqual(totals, {
      landlords: 2,
      units: 14,
      occupied: 10,
      occupancyPercent: 71,
      collected: 120000,
      commission: 12000,
      arrears: 12000,
      openRepairs: 3,
    });
  });

  it("keeps the agency's own units as a last card, without counting it as a landlord", () => {
    const {landlords, totals} = buildAgencyPortfolio({
      agencyId: AGENCY,
      owners,
      units: [
        {landlordId: AGENCY, units: 30, occupied: 30},
        {landlordId: 'll-a', units: 2, occupied: 1},
      ],
      arrears: [],
      openRepairs: [],
      tenants: [],
      statements: [],
    });
    assert.deepEqual(
      landlords.map((l) => [l.uid, l.isAgency]),
      [
        ['ll-a', false],
        ['ll-b', false],
        [AGENCY, true],
      ],
    );
    assert.equal(totals.landlords, 2);
    assert.equal(totals.units, 32);
  });
});

describe('statementMonth', () => {
  it('returns the whole calendar month and falls back to the current one', () => {
    assert.deepEqual(statementMonth('2026-02', '2026-12-15'), {month: '2026-02', from: '2026-02-01', to: '2026-02-28'});
    assert.deepEqual(statementMonth('2028-02', '2026-12-15').to, '2028-02-29');
    assert.deepEqual(statementMonth('nonsense', '2026-12-15'), {month: '2026-12', from: '2026-12-01', to: '2026-12-31'});
    assert.equal(statementMonth('2026-13', '2026-12-15').month, '2026-12');
  });
});

describe('agency branding access', () => {
  it('creates a platform for an agency without one', () => {
    assert.equal(agencyBrandingAccess({agencyEmail: 'acme@example.com', platform: null, isOwnerMember: false}), 'create');
  });

  it('lets an agency update only a platform it owns', () => {
    assert.equal(agencyBrandingAccess({agencyEmail: 'Acme@Example.com', platform: {ownerEmail: 'acme@example.com'}, isOwnerMember: false}), 'update');
    assert.equal(agencyBrandingAccess({agencyEmail: 'acme@example.com', platform: {ownerEmail: null}, isOwnerMember: true}), 'update');
    assert.equal(
      agencyBrandingAccess({agencyEmail: 'acme@example.com', platform: {ownerEmail: 'boss@whitelabel.com'}, isOwnerMember: false}),
      'forbidden',
    );
    assert.equal(agencyBrandingAccess({agencyEmail: 'acme@example.com', platform: {ownerEmail: null}, isOwnerMember: false}), 'forbidden');
  });
});

describe('agency portfolio properties and charts', () => {
  const unit = (id: string, landlordId: string, buildingId: string | null, status: string, price: number, type = 'residential') => ({
    id,
    landlordId,
    buildingId,
    title: 'Flat',
    unitNumber: id.toUpperCase(),
    status,
    type,
    price,
    location: 'Kilimani',
  });
  const properties = [
    unit('a1', 'll-a', 'bld-1', 'rented', 20000),
    unit('a2', 'll-a', 'bld-1', 'available', 20000),
    unit('a3', 'll-a', null, 'rented', 15000, 'commercial'),
    unit('x1', 'll-x', null, 'rented', 99000),
  ];

  it('groups units into buildings and standalone units, scoped to the agency', () => {
    const places = buildPortfolioPlaces({
      agencyId: AGENCY,
      owners,
      properties,
      buildings: [{id: 'bld-1', name: 'Palm Court'}],
      arrears: [{propertyId: 'a2', amount: '5000'}, {propertyId: 'x1', amount: '1'}],
    });
    assert.equal(places.length, 2);
    assert.deepEqual(
      places.map((p) => [p.kind, p.name, p.units, p.occupied, p.monthlyRent, p.arrears, p.landlordName]),
      [
        ['building', 'Palm Court', 2, 1, 40000, 5000, 'Alice'],
        ['unit', 'Flat · A3', 1, 1, 15000, 0, 'Alice'],
      ],
    );
  });

  it('counts units by type without foreign owners', () => {
    assert.deepEqual(buildUnitTypeMix(AGENCY, owners, properties), [
      {type: 'residential', units: 2},
      {type: 'commercial', units: 1},
    ]);
  });

  it('builds the trailing months across a year boundary', () => {
    assert.deepEqual(trailingMonths('2026-02', 4), ['2025-11', '2025-12', '2026-01', '2026-02']);
  });

  it('sums billed and collected per due month, ignoring months outside the window', () => {
    const trend = buildCollectionTrend(
      ['2026-11', '2026-12'],
      [
        {dueDate: '2026-11-05', amount: 100, paid: 100},
        {dueDate: '2026-12-05', amount: 200, paid: 50},
        {dueDate: '2026-10-05', amount: 999, paid: 999},
      ],
      (i) => i.amount,
      (i) => i.paid,
    );
    assert.deepEqual(trend, [
      {month: '2026-11', billed: 100, collected: 100},
      {month: '2026-12', billed: 200, collected: 50},
    ]);
  });
});
