import {and, desc, eq, inArray, or} from 'drizzle-orm';
import {type Router} from 'express';
import {z} from 'zod';
import {db, schema} from '../../db/client.ts';
import {withSystemAccess} from '../../db/requestContext.ts';
import {canAdministerBuilding, canAdministerProperty, canManageProperty, isAgencyManagerOfLandlord, isCaretakerOfLandlord, isSuperAdmin} from '../../db/authz.ts';
import {extractMpesaCodeFromText} from '../../../shared/depositSettlement.ts';
import {
  CHARGE_KINDS,
  CHARGE_LABELS,
  LATE_FEE_TYPES,
  RECURRING_CHARGE_KINDS,
  meterCharge,
  normalizeAccountRef,
  type ChargeKind,
} from '../../../shared/billing.ts';
import {billingToday, type RentableProperty} from '../../../shared/rentInvoices.ts';
import {asyncHandler, getValidatedBody, isAgencyAdmin, recordAudit, requireAuth, validateBody} from '../http/middleware.ts';
import {parseAccountIdsParam, uuidSchema} from '../http/schemas.ts';
import {addLineToInvoice, applyReceivedPayment, chargeableInvoiceFor} from '../services/ledger.ts';
import {reconcilePaybillTransaction, registerPaybillMatching} from '../services/paybill.ts';
import {resolveRentRecipient} from '../services/landlordMpesa.ts';
import {toActor, type UserProfileRecord} from '../types.ts';
import {resolveCaretakerScope} from './caretaker.ts';
import {landlordReachMany} from './landlord.ts';

const money = z.coerce.number().finite().min(0).max(100_000_000);

const recurringChargeSchema = z.object({
  kind: z.enum(RECURRING_CHARGE_KINDS),
  description: z.string().trim().max(80).optional(),
  amount: money,
});

const propertyBillingSchema = z.object({
  recurringCharges: z.array(recurringChargeSchema).max(12).optional(),
  accountRef: z.string().trim().max(20).nullable().optional(),
});

const buildingBillingSchema = z.object({waterRatePerUnit: money.nullable()});

const billingSettingsSchema = z.object({
  lateFeeType: z.enum(LATE_FEE_TYPES).optional(),
  lateFeeValue: money.optional(),
  lateFeeGraceDays: z.coerce.number().int().min(0).max(60).optional(),
  smsNotificationsEnabled: z.boolean().optional(),
});

const meterReadingsSchema = z.object({
  readings: z
    .array(
      z.object({
        propertyId: uuidSchema,
        utility: z.enum(['water', 'electricity']).default('water'),
        currentReading: z.coerce.number().finite().min(0),
        previousReading: z.coerce.number().finite().min(0).optional(),
        ratePerUnit: money.optional(),
        readingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      }),
    )
    .min(1)
    .max(500),
});

const chargeSchema = z.object({
  kind: z.enum(CHARGE_KINDS).refine((kind) => kind !== 'rent', 'Use the unit rent for rent'),
  description: z.string().trim().max(80).optional(),
  amount: money.refine((value) => value > 0, 'Amount must be more than zero'),
});

const recordPaymentSchema = z.object({
  amount: money.refine((value) => value > 0, 'Amount must be more than zero'),
  method: z.enum(['cash', 'bank', 'mpesa']),
  reference: z.string().trim().max(60).optional(),
});

const assignTransactionSchema = z.object({propertyId: uuidSchema});

/** Landlord accounts the caller acts for: themselves, landlords their agency manages, or a super admin's selection. */
export const billingScope = async (profile: UserProfileRecord, accountIdsParam?: unknown) => {
  let landlordIds = [profile.uid];
  if (isSuperAdmin(toActor(profile)) && accountIdsParam !== undefined) {
    landlordIds = parseAccountIdsParam(accountIdsParam);
  } else if (isAgencyAdmin(profile)) {
    const managed = await db.select({uid: schema.users.uid}).from(schema.users).where(eq(schema.users.managedByAdminId, profile.uid));
    landlordIds = [...new Set([...landlordIds, ...managed.map((row) => row.uid)])];
  }
  const {managedPropertyIds} = await landlordReachMany(landlordIds);
  return {landlordIds, managedPropertyIds};
};

const loadAdministerableProperty = async (profile: UserProfileRecord, propertyId: string) => {
  const property = await db.query.properties.findFirst({where: eq(schema.properties.id, propertyId)});
  if (!property) return null;
  const actor = toActor(profile);
  if (await canAdministerProperty(actor, property)) return property;
  if (isAgencyAdmin(profile) && (await isAgencyManagerOfLandlord(actor, property.landlordId))) return property;
  return null;
};

const loadManageableProperty = async (profile: UserProfileRecord, propertyId: string, allowCaretaker = false) => {
  const property = await db.query.properties.findFirst({where: eq(schema.properties.id, propertyId)});
  if (!property) return null;
  const actor = toActor(profile);
  if (profile.role === 'caretaker') {
    if (!allowCaretaker || !isCaretakerOfLandlord(actor, property.landlordId)) return null;
    const {assignedPropertyIds} = await resolveCaretakerScope(profile.uid, profile.managedByAdminId);
    return !assignedPropertyIds.length || assignedPropertyIds.includes(property.id) ? property : null;
  }
  if (await canManageProperty(actor, property)) return property;
  return null;
};

export function registerBillingRoutes(bffRouter: Router) {
  /** Late fees and SMS preferences for the landlord's own account. */
  bffRouter.patch(
    '/landlord/billing-settings',
    requireAuth,
    validateBody(billingSettingsSchema),
    asyncHandler(async (req, res) => {
      const body = getValidatedBody<z.infer<typeof billingSettingsSchema>>(req);
      const [updated] = await db
        .update(schema.users)
        .set({
          ...(body.lateFeeType !== undefined ? {lateFeeType: body.lateFeeType} : {}),
          ...(body.lateFeeValue !== undefined ? {lateFeeValue: String(body.lateFeeValue)} : {}),
          ...(body.lateFeeGraceDays !== undefined ? {lateFeeGraceDays: body.lateFeeGraceDays} : {}),
          ...(body.smsNotificationsEnabled !== undefined ? {smsNotificationsEnabled: body.smsNotificationsEnabled} : {}),
        })
        .where(eq(schema.users.uid, req.profile!.uid))
        .returning({
          lateFeeType: schema.users.lateFeeType,
          lateFeeValue: schema.users.lateFeeValue,
          lateFeeGraceDays: schema.users.lateFeeGraceDays,
          smsNotificationsEnabled: schema.users.smsNotificationsEnabled,
        });
      await recordAudit(req.profile!, 'BILLING_SETTINGS_UPDATED', 'user', req.profile!.uid, body);
      res.json({...updated, lateFeeValue: Number(updated?.lateFeeValue ?? 0)});
    }),
  );

  /** A unit's fixed monthly charges and the account number tenants use on the Paybill. */
  bffRouter.patch(
    '/landlord/properties/:id/billing',
    requireAuth,
    validateBody(propertyBillingSchema),
    asyncHandler(async (req, res) => {
      const property = await loadAdministerableProperty(req.profile!, String(req.params.id));
      if (!property) {
        res.status(403).json({error: 'Only the property owner or co-owner can change unit billing settings'});
        return;
      }
      const body = getValidatedBody<z.infer<typeof propertyBillingSchema>>(req);
      if (body.accountRef) {
        const wanted = normalizeAccountRef(body.accountRef);
        const siblings = await db
          .select({id: schema.properties.id, accountRef: schema.properties.accountRef, unitNumber: schema.properties.unitNumber})
          .from(schema.properties)
          .where(eq(schema.properties.landlordId, property.landlordId));
        const clash = siblings.find((row) => row.id !== property.id && normalizeAccountRef(row.accountRef) === wanted);
        if (clash) {
          res.status(409).json({error: `Account number ${body.accountRef} is already used by unit ${clash.unitNumber || clash.id.slice(0, 8)}`});
          return;
        }
      }
      const [updated] = await db
        .update(schema.properties)
        .set({
          ...(body.recurringCharges !== undefined ? {recurringCharges: body.recurringCharges} : {}),
          ...(body.accountRef !== undefined ? {accountRef: body.accountRef ? body.accountRef.toUpperCase() : null} : {}),
        })
        .where(eq(schema.properties.id, property.id))
        .returning();
      res.json(updated);
    }),
  );

  bffRouter.patch(
    '/landlord/buildings/:id/billing',
    requireAuth,
    validateBody(buildingBillingSchema),
    asyncHandler(async (req, res) => {
      const building = await db.query.buildings.findFirst({where: eq(schema.buildings.id, String(req.params.id))});
      if (!building || !(canAdministerBuilding(toActor(req.profile!), building) || (isAgencyAdmin(req.profile!) && await isAgencyManagerOfLandlord(toActor(req.profile!), building.landlordId)))) {
        res.status(403).json({error: 'You can only change billing on your own buildings'});
        return;
      }
      const {waterRatePerUnit} = getValidatedBody<z.infer<typeof buildingBillingSchema>>(req);
      const [updated] = await db
        .update(schema.buildings)
        .set({waterRatePerUnit: waterRatePerUnit === null ? null : String(waterRatePerUnit)})
        .where(eq(schema.buildings.id, building.id))
        .returning();
      res.json(updated);
    }),
  );

  /** Latest reading per unit and utility, used to pre-fill "previous reading". */
  bffRouter.get(
    '/landlord/meter-readings',
    requireAuth,
    asyncHandler(async (req, res) => {
      const {landlordIds, managedPropertyIds} = await billingScope(req.profile!, req.query.accountIds);
      const caretakerLandlord = req.profile!.role === 'caretaker' ? req.profile!.managedByAdminId : null;
      const caretakerScope = caretakerLandlord ? await resolveCaretakerScope(req.profile!.uid, caretakerLandlord) : null;
      const owners = caretakerLandlord ? [caretakerLandlord] : landlordIds;
      const rows = await db
        .select()
        .from(schema.meterReadings)
        .where(
          caretakerScope?.assignedPropertyIds.length ? inArray(schema.meterReadings.propertyId, caretakerScope.assignedPropertyIds) : managedPropertyIds.length && !caretakerLandlord
            ? or(inArray(schema.meterReadings.landlordId, owners), inArray(schema.meterReadings.propertyId, managedPropertyIds))
            : inArray(schema.meterReadings.landlordId, owners.length ? owners : ['00000000-0000-0000-0000-000000000000']),
        )
        .orderBy(desc(schema.meterReadings.readingDate), desc(schema.meterReadings.createdAt))
        .limit(2000);
      res.json(rows.map((row) => ({...row, previousReading: Number(row.previousReading), currentReading: Number(row.currentReading), units: Number(row.units), ratePerUnit: Number(row.ratePerUnit), amount: Number(row.amount)})));
    }),
  );

  /**
   * Bulk meter entry (a whole building at once). Each reading bills consumption × rate onto
   * the tenant's open invoice. Caretakers can submit readings for their landlord's units.
   */
  bffRouter.post(
    '/landlord/meter-readings',
    requireAuth,
    validateBody(meterReadingsSchema),
    asyncHandler(async (req, res) => {
      const {readings} = getValidatedBody<z.infer<typeof meterReadingsSchema>>(req);
      const profile = req.profile!;
      const results: Array<{propertyId: string; ok: boolean; error?: string; amount?: number; units?: number; invoiceId?: string | null}> = [];

      for (const reading of readings) {
        const property = await loadManageableProperty(profile, reading.propertyId, true);
        if (!property) {
          results.push({propertyId: reading.propertyId, ok: false, error: 'Not your unit'});
          continue;
        }
        const previous = await db.query.meterReadings.findFirst({
          where: and(eq(schema.meterReadings.propertyId, property.id), eq(schema.meterReadings.utility, reading.utility)),
          orderBy: [desc(schema.meterReadings.readingDate), desc(schema.meterReadings.createdAt)],
        });
        const previousReading = reading.previousReading ?? (previous ? Number(previous.currentReading) : undefined);
        if (previousReading === undefined) {
          results.push({propertyId: property.id, ok: false, error: 'First reading for this unit: enter the previous reading too'});
          continue;
        }
        const building = property.buildingId ? await db.query.buildings.findFirst({where: eq(schema.buildings.id, property.buildingId)}) : null;
        const rate = reading.ratePerUnit ?? (reading.utility === 'water' && building?.waterRatePerUnit ? Number(building.waterRatePerUnit) : undefined);
        if (rate === undefined) {
          results.push({propertyId: property.id, ok: false, error: 'Set a rate per unit (or the building water rate) first'});
          continue;
        }
        let charge: {units: number; amount: number};
        try {
          charge = meterCharge(previousReading, reading.currentReading, rate);
        } catch (error) {
          results.push({propertyId: property.id, ok: false, error: (error as Error).message});
          continue;
        }

        const [saved] = await db
          .insert(schema.meterReadings)
          .values({
            platformId: property.platformId,
            landlordId: property.landlordId,
            propertyId: property.id,
            utility: reading.utility,
            readingDate: reading.readingDate ?? billingToday(),
            previousReading: String(previousReading),
            currentReading: String(reading.currentReading),
            units: String(charge.units),
            ratePerUnit: String(rate),
            amount: String(charge.amount),
            recordedById: profile.uid,
          })
          .returning();

        let invoiceId: string | null = null;
        if (charge.amount > 0 && property.status === 'rented' && property.tenantId) {
          // Authorised above; caretakers can't write invoices under RLS, so bill as system code.
          invoiceId = await withSystemAccess(async () => {
            const invoice = await chargeableInvoiceFor(property as unknown as RentableProperty, property.tenantId!);
            if (!invoice) return null;
            const label = reading.utility === 'water' ? 'Water' : 'Electricity';
            await addLineToInvoice(invoice.id, {
              kind: reading.utility,
              description: `${label}: ${charge.units} units × KES ${rate} (${previousReading} → ${reading.currentReading})`,
              amount: charge.amount,
              meterReadingId: saved.id,
            });
            await db.update(schema.meterReadings).set({rentPaymentId: invoice.id}).where(eq(schema.meterReadings.id, saved.id));
            return invoice.id;
          });
        }
        results.push({propertyId: property.id, ok: true, amount: charge.amount, units: charge.units, invoiceId});
      }

      await recordAudit(profile, 'METER_READINGS_RECORDED', 'meterReading', null, {count: results.filter((r) => r.ok).length});
      res.json({results});
    }),
  );

  /** One-off charge (repairs, replacement key, etc.) added to an open invoice. */
  bffRouter.post(
    '/landlord/rent-payments/:id/charges',
    requireAuth,
    validateBody(chargeSchema),
    asyncHandler(async (req, res) => {
      const invoice = await db.query.rentPayments.findFirst({where: eq(schema.rentPayments.id, String(req.params.id))});
      const property = invoice ? await loadAdministerableProperty(req.profile!, invoice.propertyId) : null;
      if (!invoice || !property) {
        res.status(403).json({error: 'Only the property owner or co-owner can add charges to invoices'});
        return;
      }
      const body = getValidatedBody<z.infer<typeof chargeSchema>>(req);
      const updated = await addLineToInvoice(invoice.id, {
        kind: body.kind as ChargeKind,
        description: body.description || CHARGE_LABELS[body.kind as ChargeKind],
        amount: body.amount,
      });
      if (!updated) {
        res.status(409).json({error: 'This invoice is already paid. Add the charge to the next invoice.'});
        return;
      }
      await recordAudit(req.profile!, 'INVOICE_CHARGE_ADDED', 'rentPayment', invoice.id, body);
      res.json({...updated, amount: Number(updated.amount), amountPaid: Number(updated.amountPaid)});
    }),
  );

  /** Cash, bank or M-Pesa money the landlord received directly; part payments & overpayments supported. */
  bffRouter.post(
    '/landlord/rent-payments/:id/record-payment',
    requireAuth,
    validateBody(recordPaymentSchema),
    asyncHandler(async (req, res) => {
      const invoice = await db.query.rentPayments.findFirst({where: eq(schema.rentPayments.id, String(req.params.id))});
      const property = invoice ? await loadManageableProperty(req.profile!, invoice.propertyId) : null;
      if (!invoice || !property) {
        res.status(403).json({error: 'You can only record payments for units you manage'});
        return;
      }
      if (invoice.status === 'paid') {
        res.status(409).json({error: 'This invoice is already paid'});
        return;
      }
      const body = getValidatedBody<z.infer<typeof recordPaymentSchema>>(req);
      const idempotencyKey =
        typeof req.headers['idempotency-key'] === 'string' ? req.headers['idempotency-key'].trim().slice(0, 128) : '';
      const existingMeta = (invoice.paymentMetadata as Record<string, unknown>) || {};
      const priorKeys = Array.isArray(existingMeta.idempotencyKeys)
        ? (existingMeta.idempotencyKeys as string[])
        : [];
      if (idempotencyKey && priorKeys.includes(idempotencyKey)) {
        res.json({allocations: [], credit: 0, deduplicated: true});
        return;
      }

      const extractedMpesa = body.reference ? extractMpesaCodeFromText(body.reference) : null;
      const reference = extractedMpesa || body.reference || `${body.method.toUpperCase()}-${Date.now()}`;
      const provider = body.method === 'mpesa' ? ('mpesa' as const) : ('manual' as const);
      const metaPayload: Record<string, unknown> = {
        markedBy: req.profile!.uid,
        paymentMethod: body.method,
        method: body.method,
        note: `Recorded ${body.method} payment`,
        ...(extractedMpesa ? {mpesaReceiptNumber: extractedMpesa} : {}),
        ...(idempotencyKey ? {idempotencyKeys: [...priorKeys.slice(-19), idempotencyKey]} : {}),
      };

      // Dedupe confirmed M-Pesa codes into paybill_transactions so later CSV imports never double-credit.
      if (extractedMpesa) {
        await withSystemAccess(() =>
          db
            .insert(schema.paybillTransactions)
            .values({
              source: 'mpesa',
              landlordId: invoice.landlordId,
              platformId: invoice.platformId ?? null,
              propertyId: invoice.propertyId,
              tenantRef: invoice.tenantId.toLowerCase(),
              transId: extractedMpesa,
              amount: String(body.amount),
              status: 'matched',
              transTime: new Date(),
              allocations: [{invoiceId: invoice.id, applied: body.amount}],
              resolvedById: req.profile!.uid,
              resolvedAt: new Date(),
            })
            .onConflictDoNothing(),
        ).catch(() => {});
      }

      const first = await applyReceivedPayment({
        propertyId: invoice.propertyId,
        tenantRef: invoice.tenantId,
        amount: body.amount,
        provider,
        providerReference: reference,
        preferredInvoiceId: invoice.id,
        metadata: metaPayload,
      });

      const allocations = [...first.allocations];
      let credit = first.credit;

      // Carry overpayment credit forward onto upcoming invoices instead of discarding it (HIGH-07).
      for (let month = 0; credit > 0 && month < 3; month += 1) {
        const next = await withSystemAccess(() =>
          chargeableInvoiceFor(property as unknown as RentableProperty, invoice.tenantId),
        );
        if (!next) break;
        const carried = await applyReceivedPayment({
          propertyId: invoice.propertyId,
          tenantRef: invoice.tenantId,
          amount: credit,
          provider,
          providerReference: reference,
          preferredInvoiceId: next.id,
          metadata: {...metaPayload, carriedForward: true},
        });
        if (carried.allocations.length === 0) break;
        allocations.push(...carried.allocations);
        credit = carried.credit;
      }

      await recordAudit(req.profile!, 'RENT_PAYMENT_RECORDED', 'rentPayment', invoice.id, {
        ...body,
        reference,
        allocations,
        credit,
      });
      res.json({allocations, credit});
    }),
  );

  /** Turns on automatic Paybill/Till matching (Safaricom C2B URL registration). */
  bffRouter.post(
    '/landlord/paybill-matching/enable',
    requireAuth,
    asyncHandler(async (req, res) => {
      try {
        const result = await registerPaybillMatching(req.profile!.uid);
        await recordAudit(req.profile!, 'PAYBILL_MATCHING_ENABLED', 'user', req.profile!.uid, result);
        res.json({enabled: true, ...result});
      } catch (error) {
        const status = (error as {status?: number}).status ?? 500;
        res.status(status).json({error: (error as Error).message});
      }
    }),
  );

  bffRouter.get(
    '/landlord/paybill-transactions',
    requireAuth,
    asyncHandler(async (req, res) => {
      const {landlordIds} = await billingScope(req.profile!, req.query.accountIds);
      // Rent for these landlords may be paid into a designated recipient's Paybill.
      const recipients = await Promise.all(landlordIds.map((id) => resolveRentRecipient(id).catch(() => null)));
      const owners = [...new Set([...landlordIds, ...recipients.map((r) => r?.uid).filter((id): id is string => Boolean(id))])];
      const status = z.enum(['matched', 'unmatched', 'ignored']).optional().safeParse(req.query.status);
      const rows = await db
        .select()
        .from(schema.paybillTransactions)
        .where(
          and(
            inArray(schema.paybillTransactions.landlordId, owners.length ? owners : ['00000000-0000-0000-0000-000000000000']),
            status.success && status.data ? eq(schema.paybillTransactions.status, status.data) : undefined,
          ),
        )
        .orderBy(desc(schema.paybillTransactions.createdAt))
        .limit(500);
      res.json(rows.map((row) => ({...row, amount: Number(row.amount), creditAmount: Number(row.creditAmount)})));
    }),
  );

  bffRouter.post(
    '/landlord/paybill-transactions/:id/assign',
    requireAuth,
    validateBody(assignTransactionSchema),
    asyncHandler(async (req, res) => {
      const {landlordIds} = await billingScope(req.profile!, req.query.accountIds);
      const recipients = await Promise.all(landlordIds.map((id) => resolveRentRecipient(id).catch(() => null)));
      const allowedOwners = new Set([
        ...landlordIds,
        ...recipients.map((r) => r?.uid).filter((id): id is string => Boolean(id)),
      ]);

      const transaction = await db.query.paybillTransactions.findFirst({
        where: eq(schema.paybillTransactions.id, String(req.params.id)),
      });
      // Security (CRIT-05): Verify caller owns/manages the transaction AND it is strictly 'unmatched'
      if (!transaction || (!req.profile!.isSuperAdmin && !allowedOwners.has(transaction.landlordId))) {
        res.status(404).json({error: 'Payment not found'});
        return;
      }
      if (transaction.status !== 'unmatched') {
        res.status(409).json({
          error: transaction.status === 'matched' ? 'This payment is already matched' : 'Only unmatched payments can be assigned',
        });
        return;
      }
      const {propertyId} = getValidatedBody<z.infer<typeof assignTransactionSchema>>(req);
      const property = await loadManageableProperty(req.profile!, propertyId);
      if (!property || !property.tenantId) {
        res.status(400).json({error: 'Choose a let unit you manage'});
        return;
      }
      // Authorised above. The row moves to the unit's landlord, which the paybill owner (a
      // rent recipient) can't write under RLS, so the reconciliation runs as system code.
      const result = await withSystemAccess(() =>
        reconcilePaybillTransaction(transaction, {propertyId, resolvedById: req.profile!.uid, metadata: {source: 'manual_match'}}),
      );
      if (result.status === 'already_matched') {
        res.status(409).json({error: 'This payment was already matched by another request'});
        return;
      }
      await recordAudit(req.profile!, 'PAYBILL_TRANSACTION_ASSIGNED', 'paybillTransaction', transaction.id, {propertyId});
      res.json(result);
    }),
  );

  bffRouter.post(
    '/landlord/paybill-transactions/:id/ignore',
    requireAuth,
    asyncHandler(async (req, res) => {
      const {landlordIds} = await billingScope(req.profile!, req.query.accountIds);
      const recipients = await Promise.all(landlordIds.map((id) => resolveRentRecipient(id).catch(() => null)));
      const owners = [
        ...new Set([...landlordIds, ...recipients.map((r) => r?.uid).filter((id): id is string => Boolean(id))]),
      ];
      const [updated] = await db
        .update(schema.paybillTransactions)
        .set({status: 'ignored', resolvedById: req.profile!.uid, resolvedAt: new Date()})
        .where(
          and(
            eq(schema.paybillTransactions.id, String(req.params.id)),
            eq(schema.paybillTransactions.status, 'unmatched'),
            req.profile!.isSuperAdmin
              ? undefined
              : inArray(
                  schema.paybillTransactions.landlordId,
                  owners.length ? owners : ['00000000-0000-0000-0000-000000000000'],
                ),
          ),
        )
        .returning({id: schema.paybillTransactions.id});
      if (!updated) {
        res.status(404).json({error: 'Unmatched payment not found'});
        return;
      }
      await recordAudit(req.profile!, 'PAYBILL_TRANSACTION_IGNORED', 'paybillTransaction', updated.id);
      res.json({status: 'ignored'});
    }),
  );
}

