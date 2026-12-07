import {and, desc, eq, ne} from 'drizzle-orm';
import {type Router} from 'express';
import {z} from 'zod';
import {db, schema} from '../../db/client.ts';
import {canManageProperty} from '../../db/authz.ts';
import {manualRentPaidSchema, rejectManualRentSchema} from '../adminHandlers.ts';
import {invoiceBalance, roundMoney} from '../../../shared/billing.ts';
import {extractMpesaCodeFromText} from '../../../shared/depositSettlement.ts';
import {invoiceStatusForDueDate} from '../../../shared/rentInvoices.ts';
import {applyReceivedPayment} from '../services/ledger.ts';
import {withSystemAccess} from '../../db/requestContext.ts';
import {
  activateFreeLandlordPlan,
  formatSubscriptionPlanLabel,
  landlordFreePlanSchema,
  extraUnitsCheckoutSchema,
  landlordSubscriptionCheckoutSchema,
} from '../landlordSubscriptionHandlers.ts';
import {insertNotification} from '../services/notify.ts';
import {toActor, type RentPaymentRecord} from '../types.ts';
import {asyncHandler, getValidatedBody, paymentLimiter, recordAudit, requireAuth, validateBody} from '../http/middleware.ts';
import {
  assertTenantCanPay,
  createPesapalRentCheckout,
  createStripeCheckout,
  fetchPaymentContext,
  getTenantProfileForPayment,
  initiateExtraUnitsCheckout,
  initiateLandlordSubscriptionCheckout,
  initiateMpesaRent,
  markRentPaid,
  mpesaRentSchema,
  pesapalCheckoutSchema,
  stripeCheckoutSchema,
} from '../services/payments.ts';

/** Authenticated payment initiation (rent + landlord subscription) and manual rent settlement. */
export function registerPaymentRoutes(bffRouter: Router) {
  bffRouter.post(
    '/payments/stripe/checkout-session',
    paymentLimiter,
    requireAuth,
    validateBody(stripeCheckoutSchema),
    createStripeCheckout,
  );
  bffRouter.post('/payments/mpesa/rent', paymentLimiter, requireAuth, validateBody(mpesaRentSchema), initiateMpesaRent);
  bffRouter.post(
    '/payments/pesapal/rent',
    paymentLimiter,
    requireAuth,
    validateBody(pesapalCheckoutSchema),
    createPesapalRentCheckout,
  );

  bffRouter.post(
    '/landlord/subscription/checkout',
    requireAuth,
    paymentLimiter,
    asyncHandler(async (req, res, next) => {
      const role = req.profile?.role;
      if (role === 'tenant' || role === 'caretaker') {
        res.status(403).json({error: 'Only landlord or property manager accounts can purchase a landlord subscription.'});
        return;
      }
      next();
    }),
    validateBody(landlordSubscriptionCheckoutSchema),
    initiateLandlordSubscriptionCheckout,
  );

  /** Landlord or property manager pays for extra units on top of their current plan. */
  bffRouter.post(
    '/landlord/subscription/extra-units/checkout',
    requireAuth,
    paymentLimiter,
    asyncHandler(async (req, res, next) => {
      const role = req.profile?.role;
      if (role === 'tenant' || role === 'caretaker') {
        res.status(403).json({error: 'Only landlord or property manager accounts can buy extra units.'});
        return;
      }
      next();
    }),
    validateBody(extraUnitsCheckoutSchema),
    initiateExtraUnitsCheckout,
  );

  /** Signed-in landlord or property manager views their own confirmed subscription receipts. */
  bffRouter.get(
    '/landlord/subscription/receipts',
    requireAuth,
    asyncHandler(async (req, res) => {
      const actor = req.profile!;
      const rows = await db
        .select()
        .from(schema.landlordSubscriptionPayments)
        .where(
          and(
            eq(schema.landlordSubscriptionPayments.landlordId, actor.uid),
            eq(schema.landlordSubscriptionPayments.status, 'confirmed'),
          ),
        )
        .orderBy(desc(schema.landlordSubscriptionPayments.createdAt))
        .limit(100);

      res.json(
        rows.map((row) => ({
          id: row.id,
          plan: row.plan,
          planLabel: formatSubscriptionPlanLabel(row.plan),
          amount: Number(row.amount),
          paymentChannel: row.paymentChannel,
          paymentReference: row.paymentReference,
          status: row.status,
          receiptNumber: row.receiptNumber,
          receiptText: row.receiptText,
          periodStart: row.periodStart,
          periodEnd: row.periodEnd,
          createdAt: row.createdAt,
        })),
      );
    }),
  );

  /** Free plan: no payment, so it activates immediately. Never touches an active paid plan. */
  bffRouter.post(
    '/landlord/subscription/free',
    requireAuth,
    paymentLimiter,
    asyncHandler(async (req, res, next) => {
      const role = req.profile?.role;
      if (role === 'tenant' || role === 'caretaker') {
        res.status(403).json({error: 'Only landlord or property manager accounts can activate a landlord plan.'});
        return;
      }
      next();
    }),
    validateBody(landlordFreePlanSchema),
    asyncHandler(async (req, res) => {
      const body = getValidatedBody<z.infer<typeof landlordFreePlanSchema>>(req);
      const actor = req.profile!;
      const result = await activateFreeLandlordPlan(actor.uid, body);
      if (result.activated) {
        await recordAudit(actor, 'LANDLORD_FREE_PLAN_ACTIVATED', 'user', actor.uid);
      }
      res.json(result);
    }),
  );

  bffRouter.post(
    '/rent-payments/:paymentId/mark-manual',
    requireAuth,
    validateBody(manualRentPaidSchema),
    asyncHandler(async (req, res) => {
      const paymentId = req.params.paymentId;
      const {note, amount, method} = getValidatedBody<z.infer<typeof manualRentPaidSchema>>(req);
      const actor = req.profile!;

      console.log(`[Manual Payment] Attempt by ${actor.email} for payment ${paymentId}`);

      const payment = await db.query.rentPayments.findFirst({where: eq(schema.rentPayments.id, paymentId)});

      if (!payment) {
        console.warn(`[Manual Payment] Payment ${paymentId} not found.`);
        res.status(404).json({error: 'Rent payment not found'});
        return;
      }

      const rentPayment = payment as unknown as RentPaymentRecord;
      const isOwner = rentPayment.landlordId === actor.uid;
      const isTenant = assertTenantCanPay(actor, rentPayment);
      // A platform admin is scoped to their own (non-null) platform; only super admins
      // reach across platforms. Property managers can also record/confirm rent for units they manage.
      const isPlatformAdmin =
        Boolean(actor.isSuperAdmin) ||
        (Boolean(actor.isAdmin) && Boolean(actor.platformId) && rentPayment.platformId === actor.platformId);
      const isPropertyManager =
        !isOwner &&
        !isPlatformAdmin &&
        (await canManageProperty(toActor(actor), {
          id: rentPayment.propertyId,
          landlordId: rentPayment.landlordId,
          platformId: rentPayment.platformId ?? null,
        }));
      const canSettle = actor.role !== 'caretaker' && (isOwner || isPlatformAdmin || isPropertyManager);

      if (!canSettle && !isTenant) {
        console.warn(`[Manual Payment] Unauthorized attempt by ${actor.email} to mark payment ${paymentId} as paid.`);
        res.status(403).json({error: 'You cannot access this payment'});
        return;
      }

      const existingMeta = (payment.paymentMetadata as Record<string, unknown>) || {};
      const balance = invoiceBalance(rentPayment);

      if (isTenant && !canSettle) {
        // Tenant submits proof of a direct payment made to their landlord (M-Pesa, bank, or cash).
        const extractedCode = note ? extractMpesaCodeFromText(note) : null;
        const inferredMethod =
          method ??
          (extractedCode
            ? 'mpesa'
            : note && /bank transfer/i.test(note)
              ? 'bank'
              : note && /cash/i.test(note)
                ? 'cash'
                : null);
        const submittedAmount = amount !== undefined ? roundMoney(amount) : balance;

        const [submitted] = await db
          .update(schema.rentPayments)
          .set({
            status: 'verifying',
            paymentMetadata: {
              ...existingMeta,
              submittedReceipt: note ?? null,
              submittedCode: extractedCode ?? null,
              submittedMethod: inferredMethod,
              submittedAmount,
              submittedAt: new Date().toISOString(),
            },
          })
          .where(and(eq(schema.rentPayments.id, paymentId), ne(schema.rentPayments.status, 'paid')))
          .returning({id: schema.rentPayments.id});
        if (!submitted) {
          res.status(409).json({error: 'This invoice is already paid.'});
          return;
        }

        // Notify landlord so they can confirm or reject the direct payment immediately from their dashboard
        try {
          const {landlord, property} = await fetchPaymentContext(rentPayment.id);
          if (landlord?.email) {
            const amountLabel = `KES ${submittedAmount.toLocaleString('en-KE')}`;
            const partialTag = submittedAmount < balance ? ` (partial of KES ${balance.toLocaleString('en-KE')} balance)` : '';
            await insertNotification({
              recipientEmail: landlord.email.toLowerCase(),
              platformId: rentPayment.platformId ?? null,
              type: 'payment',
              title: 'Direct rent payment awaiting confirmation',
              message: `${actor.displayName || actor.email} submitted ${note || 'a payment reference'} for ${amountLabel}${partialTag} (${property?.title || 'unit'}). Open Rent & payments to confirm.`,
              propertyId: rentPayment.propertyId,
              read: false,
            });
          }
        } catch {
          // Notification failure should never block receipt submission
        }

        console.log(`[Manual Payment] Tenant ${actor.email} submitted payment ${paymentId} for verification`);
        res.json({status: 'verifying', paymentId: rentPayment.id, submittedAmount});
        return;
      }

      const rawSubmitted = typeof existingMeta.submittedReceipt === 'string' ? existingMeta.submittedReceipt : '';
      const rawSubmittedCode = typeof existingMeta.submittedCode === 'string' ? existingMeta.submittedCode : null;
      const extractedMpesa =
        (note ? extractMpesaCodeFromText(note) : null) ||
        rawSubmittedCode ||
        (rawSubmitted ? extractMpesaCodeFromText(rawSubmitted) : null);
      const bankMatch = (note || rawSubmitted).match(/Bank transfer ref \(([^)]*)\):\s*(.+)$/i);
      const resolvedMethod: 'mpesa' | 'bank' | 'cash' =
        method ??
        (existingMeta.submittedMethod === 'mpesa' || existingMeta.submittedMethod === 'bank' || existingMeta.submittedMethod === 'cash'
          ? existingMeta.submittedMethod
          : extractedMpesa
            ? 'mpesa'
            : bankMatch
              ? 'bank'
              : 'cash');
      const resolvedProvider: 'mpesa' | 'manual' = resolvedMethod === 'mpesa' ? 'mpesa' : 'manual';
      const resolvedReference =
        extractedMpesa ||
        (bankMatch?.[2]?.trim() ? `BANK-${bankMatch[2].trim().slice(0, 48)}` : null) ||
        `MANUAL-${Date.now()}`;
      const submittedAmountMeta = Number(existingMeta.submittedAmount);
      const confirmAmount =
        amount !== undefined
          ? roundMoney(amount)
          : payment.status === 'verifying' && Number.isFinite(submittedAmountMeta) && submittedAmountMeta > 0 && submittedAmountMeta < balance
            ? roundMoney(submittedAmountMeta)
            : balance;

      // Record confirmed M-Pesa transaction code in paybill_transactions so a later M-Pesa statement
      // CSV import won't double-credit the same transaction code.
      if (extractedMpesa) {
        await withSystemAccess(() =>
          db
            .insert(schema.paybillTransactions)
            .values({
              source: 'mpesa',
              landlordId: rentPayment.landlordId,
              platformId: rentPayment.platformId ?? null,
              propertyId: rentPayment.propertyId,
              tenantRef: rentPayment.tenantId.toLowerCase(),
              transId: extractedMpesa,
              amount: String(confirmAmount),
              status: 'matched',
              transTime: new Date(),
              allocations: [{invoiceId: rentPayment.id, applied: confirmAmount}],
              resolvedById: actor.uid,
              resolvedAt: new Date(),
            })
            .onConflictDoNothing(),
        ).catch(() => {});
      }

      // If confirming a partial amount less than the remaining balance, apply it via ledger allocation.
      if (confirmAmount > 0 && confirmAmount < balance) {
        const result = await applyReceivedPayment({
          propertyId: rentPayment.propertyId,
          tenantRef: rentPayment.tenantId,
          amount: confirmAmount,
          provider: resolvedProvider,
          providerReference: resolvedReference,
          preferredInvoiceId: rentPayment.id,
          metadata: {
            markedBy: actor.uid,
            note: note ?? rawSubmitted ?? null,
            method: resolvedMethod,
            ...(extractedMpesa ? {mpesaReceiptNumber: extractedMpesa} : {}),
          },
        });
        await recordAudit(actor, 'RENT_PARTIAL_CONFIRMED_MANUAL', 'rentPayment', rentPayment.id, {
          amount: confirmAmount,
          method: resolvedMethod,
          reference: resolvedReference,
          note: note ?? null,
        });
        res.json({status: 'partial', paymentId: rentPayment.id, applied: confirmAmount, allocations: result.allocations});
        return;
      }

      const {landlord, property} = await fetchPaymentContext(rentPayment.id);
      const tenant = await getTenantProfileForPayment(rentPayment);

      await markRentPaid({
        payment: rentPayment,
        tenant,
        landlord,
        property,
        provider: resolvedProvider,
        providerReference: resolvedReference,
        metadata: {
          markedBy: actor.uid,
          note: note ?? (rawSubmitted || null),
          method: resolvedMethod,
          ...(extractedMpesa ? {mpesaReceiptNumber: extractedMpesa} : {}),
        },
      });
      await recordAudit(actor, 'RENT_MARKED_PAID_MANUAL', 'rentPayment', rentPayment.id, {
        amount: rentPayment.amount,
        method: resolvedMethod,
        reference: resolvedReference,
        note: note ?? null,
      });

      console.log(`[Manual Payment] Successfully marked payment ${paymentId} as paid by ${actor.email}`);
      res.json({status: 'paid', paymentId: rentPayment.id});
    }),
  );

  /** Landlord / property manager rejects an unverified tenant payment proof (e.g. invalid M-Pesa code). */
  bffRouter.post(
    '/rent-payments/:paymentId/reject-manual',
    requireAuth,
    validateBody(rejectManualRentSchema),
    asyncHandler(async (req, res) => {
      const paymentId = req.params.paymentId;
      const {reason} = getValidatedBody<z.infer<typeof rejectManualRentSchema>>(req);
      const actor = req.profile!;

      const payment = await db.query.rentPayments.findFirst({where: eq(schema.rentPayments.id, paymentId)});
      if (!payment) {
        res.status(404).json({error: 'Rent payment not found'});
        return;
      }

      const rentPayment = payment as unknown as RentPaymentRecord;
      const isOwner = rentPayment.landlordId === actor.uid;
      const isPlatformAdmin =
        Boolean(actor.isSuperAdmin) ||
        (Boolean(actor.isAdmin) && Boolean(actor.platformId) && rentPayment.platformId === actor.platformId);
      const isPropertyManager =
        !isOwner &&
        !isPlatformAdmin &&
        (await canManageProperty(toActor(actor), {
          id: rentPayment.propertyId,
          landlordId: rentPayment.landlordId,
          platformId: rentPayment.platformId ?? null,
        }));
      const canSettle = actor.role !== 'caretaker' && (isOwner || isPlatformAdmin || isPropertyManager);

      if (!canSettle) {
        res.status(403).json({error: 'Only the landlord or property manager can reject a payment submission.'});
        return;
      }
      if (payment.status !== 'verifying') {
        res.status(409).json({error: 'Only payments awaiting verification can be rejected.'});
        return;
      }

      const existingMeta = (payment.paymentMetadata as Record<string, unknown>) || {};
      const priorRejections = Array.isArray(existingMeta.rejectedSubmissions)
        ? (existingMeta.rejectedSubmissions as unknown[])
        : [];
      const rejectedEntry = {
        submittedReceipt: existingMeta.submittedReceipt ?? null,
        submittedAmount: existingMeta.submittedAmount ?? null,
        submittedMethod: existingMeta.submittedMethod ?? null,
        submittedAt: existingMeta.submittedAt ?? null,
        rejectedAt: new Date().toISOString(),
        rejectedBy: actor.uid,
        reason: reason || 'Payment could not be verified',
      };
      const nextStatus = invoiceStatusForDueDate(String(payment.dueDate));
      const {
        submittedReceipt: _sr,
        submittedCode: _sc,
        submittedAmount: _sa,
        submittedMethod: _sm,
        submittedAt: _sat,
        ...restMeta
      } = existingMeta;

      const [updated] = await db
        .update(schema.rentPayments)
        .set({
          status: nextStatus,
          paymentMetadata: {
            ...restMeta,
            rejectedSubmissions: [...priorRejections.slice(-9), rejectedEntry],
            lastRejectionReason: rejectedEntry.reason,
          },
        })
        .where(and(eq(schema.rentPayments.id, paymentId), eq(schema.rentPayments.status, 'verifying')))
        .returning({id: schema.rentPayments.id, status: schema.rentPayments.status});

      if (!updated) {
        res.status(409).json({error: 'Payment status changed before it could be rejected.'});
        return;
      }

      try {
        const tenant = await getTenantProfileForPayment(rentPayment);
        const tenantEmail = (tenant?.email || rentPayment.tenantId).toLowerCase();
        if (tenantEmail.includes('@')) {
          await insertNotification({
            recipientEmail: tenantEmail,
            platformId: rentPayment.platformId ?? null,
            type: 'payment',
            title: 'Payment reference could not be verified',
            message: `${actor.displayName || 'Your landlord'} could not confirm your submitted payment reference${reason ? `: ${reason}` : ''}. Please double-check the code or transfer details and submit again.`,
            propertyId: rentPayment.propertyId,
            read: false,
          });
        }
      } catch {
        // Non-blocking
      }

      await recordAudit(actor, 'RENT_MANUAL_SUBMISSION_REJECTED', 'rentPayment', rentPayment.id, {
        reason: rejectedEntry.reason,
        nextStatus,
      });

      res.json({status: updated.status, paymentId: rentPayment.id});
    }),
  );
}
