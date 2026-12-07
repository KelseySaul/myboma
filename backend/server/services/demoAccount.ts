import {randomUUID} from 'node:crypto';
import {eq} from 'drizzle-orm';
import {rootDb as db, schema} from '../../db/client.ts';

/**
 * The shared public demo: one landlord account with a realistic sample portfolio that anyone
 * can open from "Try the live demo". It is strictly read-only (requireAuth rejects every
 * non-GET request for isDemo accounts, and /api/auth mutations are blocked too), its vacant
 * units never appear in public listings, and every sample address uses the reserved
 * `.invalid` domain so no email is ever sent. The portfolio is rebuilt every 30 days so the
 * invoice history stays current.
 */

const DEMO_DOMAIN = 'demo.myboma.invalid';
export const DEMO_EMAIL = `landlord@${DEMO_DOMAIN}`;
const REFRESH_AFTER_MS = 30 * 24 * 60 * 60 * 1000;

const isoDate = (d: Date) => d.toISOString().slice(0, 10);
const monthDay = (monthsAgo: number, day: number, from = new Date()) =>
  new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() - monthsAgo, day));

const BUILDINGS = [
  {key: 'kilimani', name: 'Kilimani Heights', address: 'Argwings Kodhek Rd, Kilimani, Nairobi', lat: '-1.292100', lng: '36.783400'},
  {key: 'westlands', name: 'Westlands Court', address: 'Woodvale Grove, Westlands, Nairobi', lat: '-1.264200', lng: '36.803800'},
] as const;

const UNITS = [
  {building: 'kilimani', unit: 'A1', title: '2 Bedroom Apartment', type: 'residential', price: 55000, image: '/hero/hero-1.webp', tenant: 0},
  {building: 'kilimani', unit: 'A2', title: '2 Bedroom Apartment', type: 'residential', price: 55000, image: '/hero/hero-2.webp', tenant: 1},
  {building: 'kilimani', unit: 'A3', title: '1 Bedroom Apartment', type: 'residential', price: 38000, image: '/hero/hero-3.webp', tenant: 2},
  {building: 'kilimani', unit: 'A4', title: '1 Bedroom Apartment', type: 'residential', price: 38000, image: '/hero/hero-4.webp', tenant: null},
  {building: 'westlands', unit: 'B1', title: '3 Bedroom Apartment', type: 'residential', price: 85000, image: '/hero/hero-5.webp', tenant: 3},
  {building: 'westlands', unit: 'B2', title: 'Studio Apartment', type: 'residential', price: 28000, image: '/hero/hero-2.webp', tenant: 4},
  {building: 'westlands', unit: 'B3', title: 'Studio Apartment', type: 'residential', price: 28000, image: '/hero/hero-3.webp', tenant: null},
  {building: 'westlands', unit: 'G1', title: 'Ground Floor Shop', type: 'commercial', price: 65000, image: '/hero/hero-1.webp', tenant: null},
] as const;

const TENANTS = [
  {name: 'Brian Otieno', email: `brian@${DEMO_DOMAIN}`, phone: '0712 345 001'},
  {name: 'Faith Wanjiru', email: `faith@${DEMO_DOMAIN}`, phone: '0712 345 002'},
  {name: 'Kevin Mutua', email: `kevin@${DEMO_DOMAIN}`, phone: '0712 345 003'},
  {name: 'Aisha Mohamed', email: `aisha@${DEMO_DOMAIN}`, phone: '0712 345 004'},
  {name: 'Peter Kiprono', email: `peter@${DEMO_DOMAIN}`, phone: '0712 345 005'},
];

/** Status of a sample invoice: older months are paid; this month shows a realistic mix. */
const invoiceStatus = (tenantIndex: number, monthsAgo: number): 'paid' | 'pending' | 'overdue' => {
  if (tenantIndex === 3 && monthsAgo <= 1) return 'overdue';
  if (monthsAgo > 0) return 'paid';
  return tenantIndex === 2 || tenantIndex === 4 ? 'pending' : 'paid';
};

async function seedDemoPortfolio(): Promise<string> {
  const landlordId = randomUUID();
  const now = new Date();
  await db.transaction(async (tx) => {
    const authRows = [
      {id: landlordId, name: 'Wanjiku Kamau', email: DEMO_EMAIL},
      ...TENANTS.map((t) => ({id: randomUUID(), name: t.name, email: t.email})),
    ];
    // No credential account rows: nobody can sign in to these with a password.
    await tx.insert(schema.authUser).values(authRows.map((row) => ({...row, emailVerified: true})));
    const tenantIds = authRows.slice(1).map((row) => row.id);

    await tx.insert(schema.users).values([
      {
        uid: landlordId,
        email: DEMO_EMAIL,
        displayName: 'Wanjiku Kamau (Demo)',
        role: 'landlord',
        phone: '0700 000 000',
        rentPayoutMethod: 'mpesa',
        mpesaSettlementPhone: '0700 000 000',
        subscriptionPlan: 'pro:yearly',
        subscriptionStatus: 'active',
        subscriptionExpiresAt: new Date('2099-12-31T23:59:59Z'),
        complimentary: true,
        isDemo: true,
        registrationSource: 'demo',
      },
      ...TENANTS.map((t, i) => ({
        uid: tenantIds[i],
        email: t.email,
        displayName: t.name,
        role: 'tenant' as const,
        phone: t.phone,
        registrationSource: 'demo',
      })),
    ]);

    const buildingIds: Record<string, string> = {};
    for (const b of BUILDINGS) {
      const [row] = await tx
        .insert(schema.buildings)
        .values({landlordId, name: b.name, address: b.address, latitude: b.lat, longitude: b.lng})
        .returning({id: schema.buildings.id});
      buildingIds[b.key] = row.id;
    }

    for (const u of UNITS) {
      const tenant = u.tenant === null ? null : TENANTS[u.tenant];
      const building = BUILDINGS.find((b) => b.key === u.building)!;
      const [property] = await tx
        .insert(schema.properties)
        .values({
          landlordId,
          buildingId: buildingIds[u.building],
          unitNumber: u.unit,
          title: `${u.title} · ${building.name}`,
          description: `${u.title} in ${building.name}. Sample unit in the MyBoma demo.`,
          type: u.type,
          price: String(u.price),
          location: building.address.split(', ').slice(1).join(', '),
          images: [u.image],
          amenities: u.type === 'commercial' ? ['Street frontage', 'Parking'] : ['Water backup', 'Parking', 'Security'],
          status: tenant ? 'rented' : 'available',
          tenantId: tenant?.email ?? null,
        })
        .returning({id: schema.properties.id});
      if (!tenant || u.tenant === null) continue;

      const tenantUid = tenantIds[u.tenant];
      const [lease] = await tx
        .insert(schema.leases)
        .values({
          propertyId: property.id,
          landlordId,
          tenantUserId: tenantUid,
          tenantEmail: tenant.email,
          startDate: isoDate(monthDay(8 + u.tenant, 1, now)),
          rentAmount: String(u.price),
          dueDay: 5,
          depositAmount: String(u.price),
          depositStatus: 'held',
          depositPaidAt: monthDay(8 + u.tenant, 1, now),
          depositPaymentMethod: 'M-Pesa',
        })
        .returning({id: schema.leases.id});

      for (let monthsAgo = 2; monthsAgo >= 0; monthsAgo -= 1) {
        const status = invoiceStatus(u.tenant, monthsAgo);
        const due = monthDay(monthsAgo, 5, now);
        const paid = status === 'paid';
        await tx.insert(schema.rentPayments).values({
          tenantId: tenant.email,
          propertyId: property.id,
          landlordId,
          leaseId: lease.id,
          amount: String(u.price),
          amountPaid: paid ? String(u.price) : '0',
          status,
          dueDate: isoDate(due),
          paidAt: paid ? new Date(due.getTime() - (u.tenant % 3) * 24 * 60 * 60 * 1000) : null,
          paymentProvider: paid ? 'mpesa' : null,
          providerReference: paid ? `DEMO${u.unit}${monthsAgo}${due.getUTCMonth() + 1}` : null,
          lineItems: [{kind: 'rent', description: 'Monthly rent', amount: u.price}],
        });
      }

      if (u.tenant === 0) {
        await tx.insert(schema.maintenanceRequests).values({
          tenantId: tenantUid,
          propertyId: property.id,
          landlordId,
          title: 'Kitchen sink is leaking',
          description: 'Water drips under the sink whenever the tap is on.',
          priority: 'high',
          status: 'pending',
        });
      }
      if (u.tenant === 3) {
        await tx.insert(schema.maintenanceRequests).values({
          tenantId: tenantUid,
          propertyId: property.id,
          landlordId,
          title: 'Bedroom window does not lock',
          description: 'The latch on the main bedroom window is broken.',
          priority: 'medium',
          status: 'in-progress',
        });
      }
      if (u.tenant === 1) {
        await tx.insert(schema.maintenanceRequests).values({
          tenantId: tenantUid,
          propertyId: property.id,
          landlordId,
          title: 'Bathroom light flickers',
          description: 'The bathroom light flickers and sometimes goes off.',
          priority: 'low',
          status: 'resolved',
          resolutionNotes: 'Replaced the fitting and bulb.',
          updatedAt: monthDay(1, 12, now),
        });
      }
    }

    await tx.insert(schema.expenses).values([
      {landlordId, category: 'repairs', description: 'Plumber: Kilimani Heights water pump service', amount: '6500', expenseDate: isoDate(monthDay(0, 3, now))},
      {landlordId, category: 'security', description: 'Westlands Court night guard (monthly)', amount: '18000', expenseDate: isoDate(monthDay(0, 1, now))},
      {landlordId, category: 'utilities', description: 'Common area electricity tokens', amount: '4200', expenseDate: isoDate(monthDay(1, 20, now))},
    ]);
  });
  return landlordId;
}

let pending: Promise<string> | null = null;

/** Returns the demo landlord's uid, creating (or monthly refreshing) the sample portfolio. */
export async function ensureDemoAccount(): Promise<string> {
  if (pending) return pending;
  pending = (async () => {
    const existing = await db.query.users.findFirst({
      where: eq(schema.users.isDemo, true),
      columns: {uid: true, createdAt: true},
    });
    if (existing && Date.now() - new Date(existing.createdAt).getTime() < REFRESH_AFTER_MS) return existing.uid;
    if (existing) {
      // Deleting the auth users cascades through every demo profile and its portfolio.
      const demoUsers = await db.query.users.findMany({
        where: eq(schema.users.registrationSource, 'demo'),
        columns: {uid: true},
      });
      for (const row of demoUsers) await db.delete(schema.authUser).where(eq(schema.authUser.id, row.uid));
    }
    try {
      return await seedDemoPortfolio();
    } catch (err) {
      // Another server instance may have seeded it at the same moment.
      const raced = await db.query.users.findFirst({where: eq(schema.users.isDemo, true), columns: {uid: true}});
      if (raced) return raced.uid;
      throw err;
    }
  })().finally(() => {
    pending = null;
  });
  return pending;
}
