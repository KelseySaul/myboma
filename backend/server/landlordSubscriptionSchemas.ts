import {z} from 'zod';
import {MAX_EXTRA_UNITS, PLAN_SLUG_RE, type RentPayoutMethod} from '../../shared/landlordSubscription.ts';

const tierSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(PLAN_SLUG_RE, 'Invalid plan tier')
  .refine((t) => t !== 'free', {message: 'Use free plan activation for the free tier.'});

const billingSchema = z.enum(['monthly', 'quarterly', 'yearly']);
const paymentMethodSchema = z.enum(['stripe', 'mpesa', 'pesapal', 'paystack']);
const rentPayoutMethodSchema = z.enum(['cash', 'mpesa', 'bank']);

export const rentPayoutFields = {
  rentPayoutMethod: rentPayoutMethodSchema,
  mpesaSettlementPhone: z.string().max(20).optional(),
  bankName: z.string().max(120).optional(),
  bankAccountNumber: z.string().max(40).optional(),
  bankAccountName: z.string().max(120).optional(),
  cashPayoutNotes: z.string().max(280).optional(),
};

export type RentPayoutInput = {
  rentPayoutMethod?: RentPayoutMethod;
  mpesaSettlementPhone?: string;
  bankName?: string;
  bankAccountNumber?: string;
  bankAccountName?: string;
  cashPayoutNotes?: string;
  preserveExistingDetails?: boolean;
};

export const refineRentPayout = (body: RentPayoutInput, ctx: z.RefinementCtx) => {
  if (body.preserveExistingDetails) return;
  if (!body.rentPayoutMethod) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Choose how you receive rent (M-Pesa, bank, or cash).',
      path: ['rentPayoutMethod'],
    });
    return;
  }
  if (body.rentPayoutMethod === 'mpesa' && !body.mpesaSettlementPhone?.trim()) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'M-Pesa phone is required to receive rent via M-Pesa.',
      path: ['mpesaSettlementPhone'],
    });
  }
  if (body.rentPayoutMethod === 'bank') {
    if (!body.bankName?.trim()) {
      ctx.addIssue({code: z.ZodIssueCode.custom, message: 'Bank name is required.', path: ['bankName']});
    }
    if (!body.bankAccountNumber?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Bank account number is required.',
        path: ['bankAccountNumber'],
      });
    }
    if (!body.bankAccountName?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Account holder name is required.',
        path: ['bankAccountName'],
      });
    }
  }
};

export const landlordSubscriptionCheckoutSchema = z
  .object({
    tier: tierSchema,
    billing: billingSchema,
    paymentMethod: paymentMethodSchema,
    /** Extra units to keep for the new period; defaults to the account's current extra units. */
    extraUnits: z.number().int().min(0).max(MAX_EXTRA_UNITS).optional(),
    phone: z.string().max(20).optional(),
    successUrl: z.string().url().optional(),
    cancelUrl: z.string().url().optional(),
    preserveExistingDetails: z.boolean().optional(),
    rentPayoutMethod: rentPayoutMethodSchema.optional(),
    mpesaSettlementPhone: z.string().max(20).optional(),
    bankName: z.string().max(120).optional(),
    bankAccountNumber: z.string().max(40).optional(),
    bankAccountName: z.string().max(120).optional(),
    cashPayoutNotes: z.string().max(280).optional(),
  })
  .superRefine(refineRentPayout);

/** Buy extra units mid-period on the current paid plan. */
export const extraUnitsCheckoutSchema = z
  .object({
    units: z.number().int().min(1).max(MAX_EXTRA_UNITS),
    paymentMethod: paymentMethodSchema,
    phone: z.string().max(20).optional(),
    successUrl: z.string().url().optional(),
    cancelUrl: z.string().url().optional(),
  })
  .strict();

/** The free plan only records how the landlord receives rent; there is nothing to pay. */
export const landlordFreePlanSchema = z.object(rentPayoutFields).superRefine(refineRentPayout);
