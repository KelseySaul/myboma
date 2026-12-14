import {and, gt, lte, ne, sql, type SQL} from 'drizzle-orm';
import {db, schema} from '../../db/client.ts';

/**
 * Safely cleans up open invoices on move-out, unassign, invite cancellation, or account deletion (CRIT-08).
 * - Completely unpaid invoices (amountPaid <= 0) are deleted.
 * - Partially paid invoices (amountPaid > 0) are NEVER deleted: they are closed at amount = amountPaid
 *   with status = 'paid' so collected cash and financial history remain intact in the ledger.
 */
export const cancelOrCloseOpenInvoicesOnMoveOut = async (
  executor: Pick<typeof db, 'delete' | 'update'>,
  scopeWhere: SQL | undefined,
  reason: string,
) => {
  await executor
    .delete(schema.rentPayments)
    .where(and(scopeWhere, ne(schema.rentPayments.status, 'paid'), lte(schema.rentPayments.amountPaid, '0')));

  await executor
    .update(schema.rentPayments)
    .set({
      amount: sql`${schema.rentPayments.amountPaid}`,
      status: 'paid',
      paidAt: sql`coalesce(${schema.rentPayments.paidAt}, now())`,
      // Bound values need explicit casts: jsonb_build_object takes "any", so Postgres cannot infer them.
      paymentMetadata: sql`coalesce(${schema.rentPayments.paymentMetadata}, '{}'::jsonb) || jsonb_build_object(
        'closedOnMoveOut', true,
        'closedOnMoveOutReason', ${reason}::text,
        'writtenOffBalance', greatest(0, ${schema.rentPayments.amount} - ${schema.rentPayments.amountPaid}),
        'closedOnMoveOutAt', ${new Date().toISOString()}::text
      )`,
    })
    .where(and(scopeWhere, ne(schema.rentPayments.status, 'paid'), gt(schema.rentPayments.amountPaid, '0')));
};
