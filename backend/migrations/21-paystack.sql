-- Paystack as an extra checkout next to Pesapal for landlord plan and extra-unit payments.
-- Idempotent. Matches backend/db/schema/app.ts.
ALTER TYPE public.landlord_sub_payment_channel ADD VALUE IF NOT EXISTS 'paystack';
