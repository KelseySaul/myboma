import * as Sentry from '@sentry/node';
import {and, eq, gt, inArray, isNotNull, lte, or} from 'drizzle-orm';
import {db, schema} from '../../db/client.ts';
import {escalatedRent, nextEscalationAfter, ownerStatement, type OwnerStatementTotals} from '../../../shared/ownerStatement.ts';
import {billingDateInDays, billingToday} from '../../../shared/rentInvoices.ts';
import {buildAccountPortalUrl} from '../http/config.ts';
import {insertNotification, sendEmail} from './notify.ts';
import {smsTenant} from './ledger.ts';

const NO_ID = '00000000-0000-0000-0000-000000000000';
const kes = (value: number) => `KES ${Math.round(value).toLocaleString('en-KE')}`;

export interface OwnerStatementRow extends OwnerStatementTotals {
  landlordId: string;
  name: string;
  email: string;
  managementFeePercent: number;
  units: number;
}

/**
 * Statements for each owner in `landlordIds` over [from, to]. Everything needed is loaded
 * up front (five queries), then each owner is computed by the pure ownerStatement().
 */
export const loadOwnerStatements = async (landlordIds: string[], from: string, to: string): Promise<OwnerStatementRow[]> => {
  const ids = landlordIds.length ? landlordIds : [NO_ID];
  const [owners, properties, payouts] = await Promise.all([
    db
      .select({uid: schema.users.uid, displayName: schema.users.displayName, email: schema.users.email, managementFeePercent: schema.users.managementFeePercent})
      .from(schema.users)
      .where(inArray(schema.users.uid, ids)),
    db
      .select({id: schema.properties.id, landlordId: schema.properties.landlordId, buildingId: schema.properties.buildingId})
      .from(schema.properties)
      .where(inArray(schema.properties.landlordId, ids)),
    db.select().from(schema.ownerPayouts).where(and(inArray(schema.ownerPayouts.landlordId, ids), lte(schema.ownerPayouts.paidOn, to))),
  ]);
  const propertyIds = properties.length ? properties.map((p) => p.id) : [NO_ID];
  const buildingIds = [...new Set(properties.map((p) => p.buildingId).filter((id): id is string => Boolean(id)))];
  const [invoices, expenses, buildings] = await Promise.all([
    db
      .select({
        propertyId: schema.rentPayments.propertyId,
        dueDate: schema.rentPayments.dueDate,
        amount: schema.rentPayments.amount,
        amountPaid: schema.rentPayments.amountPaid,
        depositPortion: schema.rentPayments.depositPortion,
        invoiceType: schema.rentPayments.invoiceType,
      })
      .from(schema.rentPayments)
      .where(and(inArray(schema.rentPayments.propertyId, propertyIds), lte(schema.rentPayments.dueDate, to))),
    db
      .select({landlordId: schema.expenses.landlordId, propertyId: schema.expenses.propertyId, expenseDate: schema.expenses.expenseDate, amount: schema.expenses.amount})
      .from(schema.expenses)
      .where(and(or(inArray(schema.expenses.landlordId, ids), inArray(schema.expenses.propertyId, propertyIds)), lte(schema.expenses.expenseDate, to))),
    buildingIds.length
      ? db.select({id: schema.buildings.id, managementFeePercent: schema.buildings.managementFeePercent}).from(schema.buildings).where(inArray(schema.buildings.id, buildingIds))
      : Promise.resolve([]),
  ]);

  const propertyOwner = new Map(properties.map((p) => [p.id, p.landlordId]));
  const propertyBuilding = new Map(properties.map((p) => [p.id, p.buildingId]));
  const buildingFee = new Map(buildings.map((b) => [b.id, b.managementFeePercent === null ? null : Number(b.managementFeePercent)]));

  return owners.map((owner) => {
    const ownerFee = Number(owner.managementFeePercent ?? 0);
    const totals = ownerStatement({
      from,
      to,
      invoices: invoices.filter((i) => propertyOwner.get(i.propertyId) === owner.uid).map((i) => ({...i, dueDate: String(i.dueDate)})),
      expenses: expenses
        .filter((e) => (e.propertyId ? propertyOwner.get(e.propertyId) === owner.uid : e.landlordId === owner.uid))
        .map((e) => ({...e, expenseDate: String(e.expenseDate)})),
      payouts: payouts.filter((p) => p.landlordId === owner.uid).map((p) => ({paidOn: String(p.paidOn), amount: p.amount})),
      feePercentFor: (propertyId) => {
        const buildingId = propertyBuilding.get(propertyId);
        const override = buildingId ? buildingFee.get(buildingId) : null;
        return override ?? ownerFee;
      },
    });
    return {
      landlordId: owner.uid,
      name: owner.displayName && owner.displayName !== 'User' ? owner.displayName : owner.email,
      email: owner.email,
      managementFeePercent: ownerFee,
      units: properties.filter((p) => p.landlordId === owner.uid).length,
      ...totals,
    };
  });
};

export const notifyOwnerPayout = async (input: {landlordId: string; amount: number; paidOn: string; method: string; reference?: string | null; agencyName: string}) => {
  try {
    const landlord = await db.query.users.findFirst({where: eq(schema.users.uid, input.landlordId), columns: {email: true, platformId: true, displayName: true}});
    if (!landlord?.email) return;
    const message = `${input.agencyName} sent you ${kes(input.amount)} by ${input.method} on ${input.paidOn}${input.reference ? ` (ref ${input.reference})` : ''}.`;
    await Promise.allSettled([
      insertNotification({recipientEmail: landlord.email.toLowerCase(), platformId: landlord.platformId, type: 'payment', title: 'Rent remitted to you', message}),
      sendEmail({
        to: landlord.email,
        subject: `Rent remittance: ${kes(input.amount)}`,
        template: {
          preheader: message,
          heading: 'Rent remitted to you',
          paragraphs: [message, 'Your owner statement on MyBoma shows the collections, management fee and expenses behind this payment.'],
          details: [
            ['Amount', kes(input.amount)],
            ['Paid on', input.paidOn],
            ['Method', input.method],
            ...(input.reference ? [['Reference', input.reference] as [string, string]] : []),
          ],
          button: {label: 'Open owner statement', url: buildAccountPortalUrl(landlord.email, {tab: 'finances'})},
          footerNote: 'Sent because a property manager manages your units on MyBoma.',
        },
      }),
    ]);
  } catch (error) {
    Sentry.captureException(error);
  }
};

const NOTICE_DAYS = 30;

/**
 * Daily: gives tenants 30 days' notice of a scheduled rent increase, then applies it on the
 * date (unit price and lease rent move together, so the next invoice bills the new rent).
 */
export const processRentEscalations = async (today = billingToday()) => {
  const noticeHorizon = billingDateInDays(NOTICE_DAYS);
  const leases = await db
    .select({lease: schema.leases, price: schema.properties.price, title: schema.properties.title, unitNumber: schema.properties.unitNumber})
    .from(schema.leases)
    .innerJoin(schema.properties, eq(schema.properties.id, schema.leases.propertyId))
    .where(
      and(
        eq(schema.leases.status, 'active'),
        gt(schema.leases.escalationPercent, '0'),
        isNotNull(schema.leases.nextEscalationDate),
        lte(schema.leases.nextEscalationDate, noticeHorizon),
      ),
    );

  let noticed = 0;
  let applied = 0;
  for (const row of leases) {
    const lease = row.lease;
    const date = String(lease.nextEscalationDate);
    const current = Number(row.price);
    const next = escalatedRent(current, Number(lease.escalationPercent));
    const unit = row.title || row.unitNumber || 'your unit';
    const tenantRef = lease.tenantEmail.toLowerCase();

    if (date > today) {
      if (lease.escalationNoticeSentFor && String(lease.escalationNoticeSentFor) === date) continue;
      const message = `Notice: rent for ${unit} changes from ${kes(current)} to ${kes(next)} from ${date}, as agreed in your lease.`;
      await Promise.allSettled([
        insertNotification({recipientEmail: tenantRef, platformId: lease.platformId, type: 'reminder', title: 'Upcoming rent change', message, propertyId: lease.propertyId}),
        smsTenant(lease.landlordId, tenantRef, `MyBoma: ${message}`),
      ]);
      await db.update(schema.leases).set({escalationNoticeSentFor: date}).where(eq(schema.leases.id, lease.id));
      noticed += 1;
      continue;
    }

    // Due: apply once, guarded on the date so a re-run never compounds the increase.
    const [updated] = await db
      .update(schema.leases)
      .set({rentAmount: String(next), nextEscalationDate: nextEscalationAfter(date, lease.escalationIntervalMonths)})
      .where(and(eq(schema.leases.id, lease.id), eq(schema.leases.nextEscalationDate, date)))
      .returning({id: schema.leases.id});
    if (!updated) continue;
    await db.update(schema.properties).set({price: String(next)}).where(eq(schema.properties.id, lease.propertyId));
    applied += 1;
    await insertNotification({
      recipientEmail: tenantRef,
      platformId: lease.platformId,
      type: 'reminder',
      title: 'Rent updated',
      message: `Rent for ${unit} is now ${kes(next)} per month, starting with your next invoice.`,
      propertyId: lease.propertyId,
    }).catch((error) => Sentry.captureException(error));
  }
  return {noticed, applied};
};
