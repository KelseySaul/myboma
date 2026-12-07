import {and, desc, eq, inArray} from 'drizzle-orm';
import {type Router} from 'express';
import {z} from 'zod';
import {db, schema} from '../../db/client.ts';
import {withSystemAccess} from '../../db/requestContext.ts';
import {canAdministerBuilding, canAdministerProperty, isAgencyManagerOfLandlord, isSuperAdmin} from '../../db/authz.ts';
import {matchPaybillReference, toCsv} from '../../../shared/billing.ts';
import {matchNarration} from '../../../shared/ownerStatement.ts';
import {billingToday, clampDueDay} from '../../../shared/rentInvoices.ts';
import {asyncHandler, getValidatedBody, recordAudit, requireAuth, validateBody} from '../http/middleware.ts';
import {uuidSchema} from '../http/schemas.ts';
import {loadOwnerStatements, notifyOwnerPayout} from '../services/agency.ts';
import {paybillCandidates, reconcilePaybillTransaction, recordMpesaReceipt} from '../services/paybill.ts';
import {toActor, type UserProfileRecord} from '../types.ts';
import {billingScope} from './billing.ts';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const percent = z.coerce.number().finite().min(0).max(100);
const dateParam = (value: unknown, fallback: string) => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : fallback);

const feeSchema = z.object({percent});
const buildingFeeSchema = z.object({percent: percent.nullable()});

const payoutSchema = z.object({
  landlordId: uuidSchema,
  amount: z.coerce.number().finite().positive().max(1_000_000_000),
  paidOn: isoDate,
  method: z.enum(['bank', 'mpesa', 'cash', 'cheque']),
  reference: z.string().trim().max(60).optional(),
  notes: z.string().trim().max(300).optional(),
});

const leaseTermsSchema = z.object({
  dueDay: z.coerce.number().int().min(1).max(28).optional(),
  escalationPercent: percent.optional(),
  escalationIntervalMonths: z.coerce.number().int().min(1).max(60).optional(),
  nextEscalationDate: isoDate.nullable().optional(),
});

const importSchema = z.object({
  source: z.enum(['mpesa_statement', 'bank']),
  rows: z
    .array(
      z.object({
        reference: z.string().trim().min(4).max(40),
        date: isoDate.nullable(),
        amount: z.coerce.number().finite().positive().max(100_000_000),
        accountRef: z.string().trim().max(100).nullable(),
        payerName: z.string().trim().max(120).nullable(),
        narration: z.string().trim().max(300),
      }),
    )
    .min(1)
    .max(2000),
});

/** An agency (or super admin) acting for a landlord it manages. */
const canActForLandlord = async (profile: UserProfileRecord, landlordId: string) =>
  isSuperAdmin(toActor(profile)) || (await isAgencyManagerOfLandlord(toActor(profile), landlordId));

export function registerAgencyRoutes(bffRouter: Router) {
  /** Per-owner statement: opening balance, collections, fee, expenses, payouts, balance due. */
  bffRouter.get(
    '/landlord/owner-statements',
    requireAuth,
    asyncHandler(async (req, res) => {
      const today = billingToday();
      const from = dateParam(req.query.from, `${today.slice(0, 7)}-01`);
      const to = dateParam(req.query.to, today);
      const {landlordIds} = await billingScope(req.profile!, req.query.accountIds);
      const rows = await loadOwnerStatements(landlordIds, from, to);
      res.json({from, to, rows, canRecordPayouts: rows.some((r) => r.landlordId !== req.profile!.uid)});
    }),
  );

  bffRouter.get(
    '/landlord/owner-statements.csv',
    requireAuth,
    asyncHandler(async (req, res) => {
      const today = billingToday();
      const from = dateParam(req.query.from, `${today.slice(0, 7)}-01`);
      const to = dateParam(req.query.to, today);
      const {landlordIds} = await billingScope(req.profile!, req.query.accountIds);
      const rows = await loadOwnerStatements(landlordIds, from, to);
      const csv = toCsv(
        ['Owner', 'Email', 'Units', 'Fee %', 'Opening balance', 'Billed', 'Collected', 'Management fee', 'Expenses', 'Net', 'Paid out', 'Balance due'],
        rows.map((r) => [r.name, r.email, r.units, r.managementFeePercent, r.opening, r.billed, r.collected, r.commission, r.expenses, r.net, r.payouts, r.closing]),
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="myboma-owner-statements-${from}-to-${to}.csv"`);
      res.send(`﻿${csv}`);
    }),
  );

  bffRouter.patch(
    '/landlord/managed-landlords/:uid/management-fee',
    requireAuth,
    validateBody(feeSchema),
    asyncHandler(async (req, res) => {
      const landlordId = String(req.params.uid);
      if (!(await canActForLandlord(req.profile!, landlordId))) {
        res.status(403).json({error: 'Only the agency managing this landlord can set their fee'});
        return;
      }
      const {percent: fee} = getValidatedBody<z.infer<typeof feeSchema>>(req);
      // Landlords can't edit their own row's fee under RLS; the agency was authorised above.
      await withSystemAccess(() => db.update(schema.users).set({managementFeePercent: String(fee)}).where(eq(schema.users.uid, landlordId)));
      await recordAudit(req.profile!, 'MANAGEMENT_FEE_SET', 'user', landlordId, {percent: fee});
      res.json({landlordId, managementFeePercent: fee});
    }),
  );

  bffRouter.patch(
    '/landlord/buildings/:id/management-fee',
    requireAuth,
    validateBody(buildingFeeSchema),
    asyncHandler(async (req, res) => {
      const building = await db.query.buildings.findFirst({where: eq(schema.buildings.id, String(req.params.id))});
      if (!building || !(canAdministerBuilding(toActor(req.profile!), building) || await canActForLandlord(req.profile!, building.landlordId)) || building.landlordId === req.profile!.uid && !isSuperAdmin(toActor(req.profile!))) {
        res.status(403).json({error: 'Only the managing agency can set a building fee'});
        return;
      }
      const {percent: fee} = getValidatedBody<z.infer<typeof buildingFeeSchema>>(req);
      await db.update(schema.buildings).set({managementFeePercent: fee === null ? null : String(fee)}).where(eq(schema.buildings.id, building.id));
      await recordAudit(req.profile!, 'BUILDING_MANAGEMENT_FEE_SET', 'building', building.id, {percent: fee});
      res.json({buildingId: building.id, managementFeePercent: fee});
    }),
  );

  bffRouter.get(
    '/landlord/owner-payouts',
    requireAuth,
    asyncHandler(async (req, res) => {
      const {landlordIds} = await billingScope(req.profile!, req.query.accountIds);
      const filter = typeof req.query.landlordId === 'string' && landlordIds.includes(req.query.landlordId) ? [req.query.landlordId] : landlordIds;
      const rows = filter.length
        ? await db.select().from(schema.ownerPayouts).where(inArray(schema.ownerPayouts.landlordId, filter)).orderBy(desc(schema.ownerPayouts.paidOn)).limit(500)
        : [];
      res.json(rows.map((r) => ({...r, amount: Number(r.amount)})));
    }),
  );

  bffRouter.post(
    '/landlord/owner-payouts',
    requireAuth,
    validateBody(payoutSchema),
    asyncHandler(async (req, res) => {
      const body = getValidatedBody<z.infer<typeof payoutSchema>>(req);
      if (!(await canActForLandlord(req.profile!, body.landlordId))) {
        res.status(403).json({error: 'Only the agency managing this landlord can record payouts to them'});
        return;
      }
      const landlord = await db.query.users.findFirst({where: eq(schema.users.uid, body.landlordId), columns: {platformId: true}});
      const [payout] = await db
        .insert(schema.ownerPayouts)
        .values({
          platformId: landlord?.platformId ?? null,
          landlordId: body.landlordId,
          paidById: req.profile!.uid,
          amount: String(body.amount),
          paidOn: body.paidOn,
          method: body.method,
          reference: body.reference || null,
          notes: body.notes || null,
        })
        .returning();
      await recordAudit(req.profile!, 'OWNER_PAYOUT_RECORDED', 'ownerPayout', payout.id, body);
      await notifyOwnerPayout({...body, agencyName: req.profile!.displayName || req.profile!.email});
      res.status(201).json({...payout, amount: Number(payout.amount)});
    }),
  );

  bffRouter.delete(
    '/landlord/owner-payouts/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      const payout = await db.query.ownerPayouts.findFirst({where: eq(schema.ownerPayouts.id, String(req.params.id))});
      if (!payout || !(await canActForLandlord(req.profile!, payout.landlordId))) {
        res.status(404).json({error: 'Payout not found'});
        return;
      }
      await db.delete(schema.ownerPayouts).where(eq(schema.ownerPayouts.id, payout.id));
      await recordAudit(req.profile!, 'OWNER_PAYOUT_DELETED', 'ownerPayout', payout.id, {amount: Number(payout.amount), landlordId: payout.landlordId});
      res.json({deleted: true});
    }),
  );

  /** Due day and scheduled rent increases for a tenancy. */
  bffRouter.patch(
    '/landlord/leases/:id/terms',
    requireAuth,
    validateBody(leaseTermsSchema),
    asyncHandler(async (req, res) => {
      const lease = await db.query.leases.findFirst({where: eq(schema.leases.id, String(req.params.id))});
      const actor = toActor(req.profile!);
      const canEditTerms =
        Boolean(lease && lease.status === 'active') &&
        ((await canAdministerProperty(actor, {id: lease!.propertyId, landlordId: lease!.landlordId, platformId: lease!.platformId})) ||
          (await isAgencyManagerOfLandlord(actor, lease!.landlordId)));
      if (!lease || !canEditTerms) {
        res.status(403).json({error: 'Only the property owner, co-owner, or agency admin can change lease terms'});
        return;
      }
      const body = getValidatedBody<z.infer<typeof leaseTermsSchema>>(req);
      if (body.nextEscalationDate && body.nextEscalationDate <= billingToday()) {
        res.status(400).json({error: 'The next rent change must be a future date'});
        return;
      }
      const [updated] = await db
        .update(schema.leases)
        .set({
          ...(body.dueDay !== undefined ? {dueDay: clampDueDay(body.dueDay)} : {}),
          ...(body.escalationPercent !== undefined ? {escalationPercent: String(body.escalationPercent)} : {}),
          ...(body.escalationIntervalMonths !== undefined ? {escalationIntervalMonths: body.escalationIntervalMonths} : {}),
          ...(body.nextEscalationDate !== undefined ? {nextEscalationDate: body.nextEscalationDate, escalationNoticeSentFor: null} : {}),
        })
        .where(eq(schema.leases.id, lease.id))
        .returning();
      await recordAudit(req.profile!, 'LEASE_TERMS_UPDATED', 'lease', lease.id, body);
      res.json({
        ...updated,
        rentAmount: Number(updated.rentAmount),
        escalationPercent: Number(updated.escalationPercent),
      });
    }),
  );

  /**
   * Imported M-Pesa organisation or bank statement (parsed in the browser). Each money-in row
   * goes through the receipt ledger: rows already seen (by STK, Paybill or an earlier import)
   * are skipped, the rest are matched to units and applied, or queued in the Paybill inbox.
   */
  bffRouter.post(
    '/landlord/statement-import',
    requireAuth,
    validateBody(importSchema),
    asyncHandler(async (req, res) => {
      const {source, rows} = getValidatedBody<z.infer<typeof importSchema>>(req);
      const owner = req.profile!;
      const summary = {imported: 0, duplicates: 0, matched: 0, unmatched: 0, amountApplied: 0};

      // The caller's own account: authorisation is the ownership itself. Matching and applying
      // touch managed landlords' invoices, so it runs as system code like the C2B webhook.
      await withSystemAccess(async () => {
        const {candidates} = await paybillCandidates(owner.uid);
        for (const row of rows) {
          // M-Pesa receipt codes are globally unique and shared with STK/C2B; bank refs are namespaced.
          if (source === 'bank') {
            const legacy = await db.query.paybillTransactions.findFirst({
              where: and(eq(schema.paybillTransactions.landlordId, owner.uid), eq(schema.paybillTransactions.transId, `BANK-${row.reference}`.slice(0, 40))),
              columns: {id: true},
            });
            if (legacy) {
              summary.duplicates++;
              continue;
            }
          }
          const transId = source === 'bank' ? `BANK-${owner.uid}-${row.reference}` : row.reference.toUpperCase();
          const recorded = await recordMpesaReceipt({
            landlordId: owner.uid,
            platformId: owner.platformId ?? null,
            transId,
            amount: row.amount,
            transTime: row.date ? new Date(`${row.date}T12:00:00+03:00`) : null,
            billRefNumber: row.accountRef || null,
            payerName: row.payerName,
            source,
          });
          if (!recorded) {
            summary.duplicates += 1;
            continue;
          }
          summary.imported += 1;
          let match = matchPaybillReference(row.accountRef, candidates);
          if (match.kind === 'unmatched' && row.narration) match = matchNarration(row.narration, candidates, matchPaybillReference);
          const result = await reconcilePaybillTransaction(recorded, {
            ...(match.kind === 'matched' ? {propertyId: match.propertyId} : {}),
            resolvedById: owner.uid,
            metadata: {source: `import_${source}`},
            // One summary toast instead of a notification per unmatched row.
            silent: true,
          });
          if (result.status === 'matched') {
            summary.matched += 1;
            summary.amountApplied += row.amount;
          } else summary.unmatched += 1;
        }
      });

      await recordAudit(owner, 'STATEMENT_IMPORTED', 'paybillTransaction', null, {source, ...summary});
      res.json(summary);
    }),
  );
}

