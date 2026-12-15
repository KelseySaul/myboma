import {and, gte, inArray, lte, or, sql} from 'drizzle-orm';
import {type Router} from 'express';
import {db, schema} from '../../db/client.ts';
import {
  AGING_BUCKETS,
  agingBucket,
  invoiceBalance,
  invoiceLines,
  nonDepositBilled,
  nonDepositCollected,
  roundMoney,
  toCsv,
  type AgingBucket,
} from '../../../shared/billing.ts';
import {billingToday, daysUntilDueDate} from '../../../shared/rentInvoices.ts';
import {asyncHandler, requireAuth} from '../http/middleware.ts';
import {hasLivePlanPerk} from '../services/subscriptionPlans.ts';
import type {UserProfileRecord} from '../types.ts';
import {billingScope} from './billing.ts';

const NO_ID = '00000000-0000-0000-0000-000000000000';
const isoDate = (value: unknown, fallback: string) => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : fallback);

/** Everything a report needs for the caller's portfolio, in four queries. */
const loadPortfolio = async (profile: UserProfileRecord, query: Record<string, unknown>) => {
  const today = billingToday();
  const from = isoDate(query.from, `${today.slice(0, 4)}-01-01`);
  const to = isoDate(query.to, today);
  const {landlordIds, managedPropertyIds} = await billingScope(profile, query.accountIds);
  const ids = landlordIds.length ? landlordIds : [NO_ID];

  const properties = await db
    .select()
    .from(schema.properties)
    .where(managedPropertyIds.length ? or(inArray(schema.properties.landlordId, ids), inArray(schema.properties.id, managedPropertyIds)) : inArray(schema.properties.landlordId, ids));
  const propertyIds = properties.length ? properties.map((p) => p.id) : [NO_ID];
  const buildingIds = [...new Set(properties.map((p) => p.buildingId).filter((id): id is string => Boolean(id)))];

  const [buildings, invoices, expenses, owners] = await Promise.all([
    buildingIds.length ? db.select().from(schema.buildings).where(inArray(schema.buildings.id, buildingIds)) : Promise.resolve([]),
    db.select().from(schema.rentPayments).where(inArray(schema.rentPayments.propertyId, propertyIds)),
    db
      .select()
      .from(schema.expenses)
      .where(and(or(inArray(schema.expenses.landlordId, ids), inArray(schema.expenses.propertyId, propertyIds)), gte(schema.expenses.expenseDate, from), lte(schema.expenses.expenseDate, to))),
    db
      .select({uid: schema.users.uid, displayName: schema.users.displayName, email: schema.users.email})
      .from(schema.users)
      .where(inArray(schema.users.uid, [...new Set(properties.map((p) => p.landlordId))].concat(NO_ID))),
  ]);

  const tenantRefs = [...new Set(invoices.map((i) => i.tenantId.toLowerCase()).concat(properties.map((p) => p.tenantId?.toLowerCase() ?? '').filter(Boolean)))];
  const tenants = tenantRefs.length
    ? await db
        .select({uid: schema.users.uid, email: schema.users.email, displayName: schema.users.displayName, phone: schema.users.phone})
        .from(schema.users)
        .where(or(inArray(sql`lower(${schema.users.email})`, tenantRefs), inArray(schema.users.uid, tenantRefs.filter((ref) => /^[0-9a-f-]{36}$/.test(ref)).concat(NO_ID))))
    : [];

  const propertyById = new Map(properties.map((p) => [p.id, p]));
  const buildingById = new Map(buildings.map((b) => [b.id, b]));
  const ownerById = new Map(owners.map((o) => [o.uid, o]));
  const tenantName = (ref: string | null | undefined) => {
    const key = (ref ?? '').toLowerCase();
    const tenant = tenants.find((t) => t.email.toLowerCase() === key || t.uid === key);
    return tenant?.displayName && tenant.displayName !== 'User' ? tenant.displayName : tenant?.email || ref || '';
  };
  const unitLabel = (propertyId: string) => {
    const property = propertyById.get(propertyId);
    if (!property) return '';
    const building = property.buildingId ? buildingById.get(property.buildingId) : null;
    return [building?.name, property.unitNumber || property.title].filter(Boolean).join(' · ');
  };

  return {today, from, to, properties, invoices, expenses, propertyById, ownerById, tenantName, unitLabel};
};

type Portfolio = Awaited<ReturnType<typeof loadPortfolio>>;

const arrearsRows = (p: Portfolio) =>
  p.invoices
    .filter((invoice) => invoice.status !== 'paid' && invoiceBalance(invoice) > 0)
    .map((invoice) => {
      const daysOverdue = Math.max(0, -daysUntilDueDate(String(invoice.dueDate), p.today));
      return {
        invoiceId: invoice.id,
        propertyId: invoice.propertyId,
        unit: p.unitLabel(invoice.propertyId),
        tenant: p.tenantName(invoice.tenantId),
        dueDate: String(invoice.dueDate),
        billed: Number(invoice.amount),
        paid: Number(invoice.amountPaid),
        balance: invoiceBalance(invoice),
        daysOverdue,
        bucket: agingBucket(daysOverdue),
      };
    })
    .sort((a, b) => b.daysOverdue - a.daysOverdue);

/** Billed vs collected per month for invoices due in the period (excluding refundable deposits). */
const collectionRows = (p: Portfolio) => {
  const byMonth = new Map<string, {month: string; billed: number; collected: number; invoices: number}>();
  for (const invoice of p.invoices) {
    const due = String(invoice.dueDate);
    if (due < p.from || due > p.to) continue;
    const month = due.slice(0, 7);
    const row = byMonth.get(month) ?? {month, billed: 0, collected: 0, invoices: 0};
    row.billed = roundMoney(row.billed + nonDepositBilled(invoice));
    row.collected = roundMoney(row.collected + nonDepositCollected(invoice));
    row.invoices += 1;
    byMonth.set(month, row);
  }
  return [...byMonth.values()]
    .sort((a, b) => a.month.localeCompare(b.month))
    .map((row) => ({...row, outstanding: roundMoney(row.billed - row.collected), rate: row.billed > 0 ? Math.round((row.collected / row.billed) * 1000) / 10 : 0}));
};

/** Owner statement: per unit, what was billed and collected in the period (excluding refundable deposits), less expenses. */
const statementRows = (p: Portfolio) => {
  const rows = new Map<string, {propertyId: string; owner: string; unit: string; billed: number; collected: number; expenses: number}>();
  const rowFor = (propertyId: string) => {
    const property = p.propertyById.get(propertyId);
    const owner = property ? p.ownerById.get(property.landlordId) : null;
    const existing = rows.get(propertyId);
    if (existing) return existing;
    const created = {propertyId, owner: owner?.displayName || owner?.email || '', unit: p.unitLabel(propertyId), billed: 0, collected: 0, expenses: 0};
    rows.set(propertyId, created);
    return created;
  };
  for (const invoice of p.invoices) {
    const due = String(invoice.dueDate);
    if (due < p.from || due > p.to) continue;
    const row = rowFor(invoice.propertyId);
    row.billed = roundMoney(row.billed + nonDepositBilled(invoice));
    row.collected = roundMoney(row.collected + nonDepositCollected(invoice));
  }
  let unallocatedExpenses = 0;
  for (const expense of p.expenses) {
    if (expense.propertyId && p.propertyById.has(expense.propertyId)) {
      const row = rowFor(expense.propertyId);
      row.expenses = roundMoney(row.expenses + Number(expense.amount));
    } else {
      unallocatedExpenses = roundMoney(unallocatedExpenses + Number(expense.amount));
    }
  }
  return {
    rows: [...rows.values()].map((row) => ({...row, net: roundMoney(row.collected - row.expenses)})).sort((a, b) => a.owner.localeCompare(b.owner) || a.unit.localeCompare(b.unit)),
    unallocatedExpenses,
  };
};

const rentRollRows = (p: Portfolio) =>
  p.properties
    .filter((property) => property.type !== 'bnb')
    .map((property) => {
      const open = p.invoices.filter((i) => i.propertyId === property.id && i.status !== 'paid');
      return {
        propertyId: property.id,
        unit: p.unitLabel(property.id),
        accountRef: property.accountRef ?? property.unitNumber ?? '',
        status: property.status,
        tenant: property.status === 'rented' ? p.tenantName(property.tenantId) : '',
        rent: Number(property.price),
        recurringCharges: roundMoney((property.recurringCharges ?? []).reduce((sum, c) => sum + Number(c.amount), 0)),
        balance: roundMoney(open.reduce((sum, i) => sum + invoiceBalance(i), 0)),
      };
    })
    .sort((a, b) => a.unit.localeCompare(b.unit));

/** Arrears aging per tenant and unit: each open balance sits in the bucket of its own age. */
const agingByTenant = (p: Portfolio) => {
  const emptyBuckets = () => Object.fromEntries(AGING_BUCKETS.map((bucket) => [bucket, 0])) as Record<AgingBucket, number>;
  const rows = new Map<string, {propertyId: string; unit: string; tenant: string; buckets: Record<AgingBucket, number>; total: number; invoices: number; oldestDaysOverdue: number}>();
  const totals = emptyBuckets();
  for (const invoice of p.invoices) {
    if (invoice.status === 'paid') continue;
    const balance = invoiceBalance(invoice);
    if (balance <= 0) continue;
    const daysOverdue = Math.max(0, -daysUntilDueDate(String(invoice.dueDate), p.today));
    const bucket = agingBucket(daysOverdue);
    const key = `${invoice.propertyId}|${invoice.tenantId.toLowerCase()}`;
    const row = rows.get(key) ?? {
      propertyId: invoice.propertyId,
      unit: p.unitLabel(invoice.propertyId),
      tenant: p.tenantName(invoice.tenantId),
      buckets: emptyBuckets(),
      total: 0,
      invoices: 0,
      oldestDaysOverdue: 0,
    };
    row.buckets[bucket] = roundMoney(row.buckets[bucket] + balance);
    row.total = roundMoney(row.total + balance);
    row.invoices += 1;
    row.oldestDaysOverdue = Math.max(row.oldestDaysOverdue, daysOverdue);
    rows.set(key, row);
    totals[bucket] = roundMoney(totals[bucket] + balance);
  }
  return {
    asOf: p.today,
    buckets: AGING_BUCKETS,
    totals: {...totals, total: roundMoney(Object.values(totals).reduce((s, v) => s + v, 0))},
    rows: [...rows.values()].sort((a, b) => b.oldestDaysOverdue - a.oldestDaysOverdue || b.total - a.total),
  };
};

export function registerReportRoutes(bffRouter: Router) {
  // Arrears aging report (Pro and up; platform admins always).
  bffRouter.get(
    '/landlord/reports/arrears-aging',
    requireAuth,
    asyncHandler(async (req, res) => {
      if (!(await hasLivePlanPerk(req.profile!, 'arrearsReports'))) {
        res.status(403).json({error: 'The arrears aging report comes with the Pro plan.', code: 'plan_upgrade_required', perk: 'arrearsReports'});
        return;
      }
      const portfolio = await loadPortfolio(req.profile!, req.query as Record<string, unknown>);
      res.json(agingByTenant(portfolio));
    }),
  );

  bffRouter.get(
    '/landlord/reports/summary',
    requireAuth,
    asyncHandler(async (req, res) => {
      const portfolio = await loadPortfolio(req.profile!, req.query as Record<string, unknown>);
      const arrears = arrearsRows(portfolio);
      const aging = Object.fromEntries(AGING_BUCKETS.map((bucket) => [bucket, 0])) as Record<AgingBucket, number>;
      for (const row of arrears) aging[row.bucket] = roundMoney(aging[row.bucket] + row.balance);
      const collections = collectionRows(portfolio);
      const statement = statementRows(portfolio);
      const rentRoll = rentRollRows(portfolio);
      const billed = roundMoney(collections.reduce((s, r) => s + r.billed, 0));
      const collected = roundMoney(collections.reduce((s, r) => s + r.collected, 0));
      const expenses = roundMoney(portfolio.expenses.reduce((s, e) => s + Number(e.amount), 0));
      const letUnits = rentRoll.filter((r) => r.status === 'rented').length;
      // Arrears today strictly counts past-due invoices (daysOverdue > 0), excluding future pre-issued bills.
      const overdueOnly = arrears.filter((row) => row.daysOverdue > 0);
      res.json({
        period: {from: portfolio.from, to: portfolio.to},
        totals: {
          billed,
          collected,
          collectionRate: billed > 0 ? Math.round((collected / billed) * 1000) / 10 : 0,
          arrears: roundMoney(overdueOnly.reduce((s, r) => s + r.balance, 0)),
          expenses,
          net: roundMoney(collected - expenses),
          units: rentRoll.length,
          occupancy: rentRoll.length ? Math.round((letUnits / rentRoll.length) * 1000) / 10 : 0,
        },
        aging,
        arrears: overdueOnly.slice(0, 200),
        collections,
        statement,
      });
    }),
  );

  bffRouter.get(
    '/landlord/reports/:kind.csv',
    requireAuth,
    asyncHandler(async (req, res) => {
      const portfolio = await loadPortfolio(req.profile!, req.query as Record<string, unknown>);
      const kind = String(req.params.kind);
      let csv: string;
      if (kind === 'arrears') {
        csv = toCsv(
          ['Unit', 'Tenant', 'Due date', 'Billed (KES)', 'Paid (KES)', 'Balance (KES)', 'Days overdue', 'Age'],
          arrearsRows(portfolio).map((r) => [r.unit, r.tenant, r.dueDate, r.billed, r.paid, r.balance, r.daysOverdue, r.bucket]),
        );
      } else if (kind === 'collections') {
        csv = toCsv(
          ['Due date', 'Unit', 'Tenant', 'Charge', 'Description', 'Amount (KES)', 'Invoice total (KES)', 'Paid (KES)', 'Status'],
          portfolio.invoices
            .filter((i) => String(i.dueDate) >= portfolio.from && String(i.dueDate) <= portfolio.to)
            .sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)))
            .flatMap((invoice) =>
              invoiceLines(invoice).map((line) => [
                String(invoice.dueDate),
                portfolio.unitLabel(invoice.propertyId),
                portfolio.tenantName(invoice.tenantId),
                line.kind,
                line.description,
                line.amount,
                Number(invoice.amount),
                Number(invoice.amountPaid),
                invoice.status,
              ]),
            ),
        );
      } else if (kind === 'statement') {
        const {rows, unallocatedExpenses} = statementRows(portfolio);
        csv = toCsv(
          ['Owner', 'Unit', 'Billed (KES)', 'Collected (KES)', 'Expenses (KES)', 'Net (KES)'],
          [
            ...rows.map((r) => [r.owner, r.unit, r.billed, r.collected, r.expenses, r.net]),
            ...(unallocatedExpenses > 0 ? [['', 'General expenses (no unit)', '', '', unallocatedExpenses, -unallocatedExpenses]] : []),
          ],
        );
      } else if (kind === 'rent-roll') {
        csv = toCsv(
          ['Unit', 'Paybill account', 'Status', 'Tenant', 'Rent (KES)', 'Other monthly charges (KES)', 'Balance owed (KES)'],
          rentRollRows(portfolio).map((r) => [r.unit, r.accountRef, r.status, r.tenant, r.rent, r.recurringCharges, r.balance]),
        );
      } else {
        res.status(404).json({error: 'Unknown report'});
        return;
      }
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="myboma-${kind}-${portfolio.from}-to-${portfolio.to}.csv"`);
      // BOM so Excel opens UTF-8 (KES, names with accents) correctly.
      res.send(`﻿${csv}`);
    }),
  );
}
