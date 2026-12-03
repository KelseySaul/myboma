# MyBoma - Property OS

## PWA

The app is configured as an installable Progressive Web App with a generated manifest, service worker, and app icons.

```bash
npm install
npm run build
npm run preview -- --host 0.0.0.0 --port 4173
```

Open `http://localhost:4173/` to test the built PWA locally. Phone installs require HTTPS in production; `localhost` is accepted for local desktop testing.

## Android and iPhone Apps

This project uses Capacitor to package the same Vite app for Android and iOS.

```bash
npm run mobile:sync
```

Android:

```bash
npm run mobile:open:android
npm run mobile:android
```

The Android debug APK builds to `frontend/android/app/build/outputs/apk/debug/app-debug.apk`.

iPhone:

```bash
npm run mobile:open:ios
npm run mobile:ios
```

iOS builds must be run on macOS with Xcode. The generated iOS project is in `frontend/ios/App`.

Set `VITE_API_BASE_URL` to your deployed HTTPS gateway URL before building Android/iOS so BFF calls can reach `/api/mobile` from a phone.

## API Gateway and BFF

The Express gateway exposes separate BFF prefixes for web and mobile:

```bash
npm run server
```

- Web BFF: `/api/web`
- Mobile BFF: `/api/mobile`
- Legal documents: `/api/legal`
- Public listing enquiry: `POST /api/public/enquiries`
- Waitlist signup: `POST /api/waitlist`
- Waitlist unsubscribe: `POST /api/waitlist/unsubscribe`
- Stripe webhook: `/api/webhooks/stripe`
- Pesapal callback: `/api/payments/pesapal/callback`
- Pesapal IPN listener: `/api/webhooks/pesapal/ipn`
- M-Pesa STK callback: `/api/webhooks/mpesa/stk`
- Daily jobs (Vercel Cron): `GET /api/cron/daily` — expires lapsed plans, generates rent invoices, sends reminders

All public API routes and webhooks are rate limited. BFF routes require a Better-Auth session (cookie on web, bearer token on mobile), validate request bodies with Zod, sanitize string input, and keep provider secrets on the server.

Before enabling payments in production:

1. Copy `.env.example` to `.env` and fill the server-only keys.
2. Apply the schema to Neon with `npm run db:push` (Drizzle schema in `backend/db/schema/`). On an existing database run `backend/migrations/05-indexes-and-invoice-dedupe.sql` first so duplicate invoices don't block the new unique index. `backend/supabase-setup.sql` is historical only.
3. Configure Stripe webhook events for `checkout.session.completed` and `checkout.session.async_payment_succeeded`.
4. Configure Pesapal API 3.0:
   - Website URL: `https://myboma.org`
   - Callback URL: `https://myboma.org/api/payments/pesapal/callback`
   - IPN listener URL: `https://myboma.org/api/webhooks/pesapal/ipn`
   - Register the IPN listener in Pesapal and set the returned IPN ID as `PESAPAL_NOTIFICATION_ID`.
5. Set `MPESA_CALLBACK_URL` to `https://your-domain/api/webhooks/mpesa/stk` and set `MPESA_CALLBACK_SECRET` (required in every environment). The server appends `?secret=` to the URL it sends Safaricom; callbacks without it are rejected, and the paid amount is checked against the invoice.
6. Set `SUPER_ADMIN_EMAILS` (comma-separated). An address is promoted only after its owner verifies it (email link or Google sign-in).
7. Set `CRON_SECRET` in Vercel so the daily cron in `vercel.json` can call `/api/cron/daily`.
8. Configure Resend with `RESEND_API_KEY` and `RESEND_FROM="MyBoma Support <support@myboma.org>"`. Resend now sends verification, waitlist, payment, reminder and public-listing enquiry emails. `support@myboma.org` is also the reply-to address, so `myboma.org` must stay verified in Resend. SMTP remains an optional fallback. Keep the API key only in the host's server environment variables.
9. Add each landlord payout configuration:
   - Stripe: `users.stripeAccountId` must be a Stripe Connect account ID.
   - M-Pesa: `users.mpesaSettlementPhone` is used for optional B2C settlement after successful STK confirmation.

10. Apply `backend/migrations/17-billing-engine.sql` (itemised invoices, part payments, meter readings, Paybill transactions, late fees) or run `npm run db:push`.
11. Optional SMS: set `AT_USERNAME`, `AT_API_KEY` and `AT_SENDER_ID` (Africa's Talking). Landlords can turn SMS off in Billing setup.

### Billing engine

- **Itemised invoices**: rent plus each unit's monthly charges (service charge, garbage, security, parking), metered water/electricity, one-off charges and late fees, all as line items on the month's invoice.
- **Part payments**: invoices track `amountPaid`; money is applied to the chosen invoice first, then oldest arrears; overpayments prepay the next months.
- **Automatic Paybill matching (C2B)**: a landlord with Daraja keys clicks *Turn on* in Rent & payments → Billing setup. MyBoma registers a per-landlord secret confirmation URL with Safaricom (`/api/hooks/c2b/:token/confirmation`). Payments are matched by the unit's account number (or unit number / tenant phone); anything ambiguous lands in the *Paybill inbox* to assign. STK and C2B share one receipt ledger keyed by the M-Pesa code, so a payment reported both ways is applied once.
- **Late fees**: flat or percentage, once per invoice after a grace period, applied by the daily cron.
- **Reports**: arrears ageing, billed vs collected, owner statement, rent roll; CSV exports at `/landlord/reports/:kind.csv`.
- **Agencies**: management fee per managed landlord (optional per-building override), owner statements (opening balance, collections, fee, expenses, payouts, balance due) and recorded owner payouts, with the landlord notified by email.
- **Lease terms**: invoices fall due on the lease's due day (1–28); scheduled rent increases give tenants 30 days' notice and then update the rent automatically (daily cron).
- **Statement import**: upload an M-Pesa organisation-portal or bank CSV from the Paybill inbox; rows go through the same receipt ledger (duplicates of STK/Paybill payments are skipped) and are matched by account number or narration.
- **Caretakers** can record meter readings from their own dashboard.

Check which migrations a database has with `npx tsx backend/scripts/migration-status.ts`, and apply one with `npx tsx backend/scripts/apply-migration.ts <file.sql> --apply` (omit `--apply` for a dry run).

M-Pesa STK Push collects to the configured business shortcode. To move funds onward to landlords automatically, enable and configure the B2C settlement env vars.

## Legal and Monitoring

Signup requires acceptance of the current Terms and Conditions and Privacy Policy versions before account creation. Copies live in:

- `docs/terms-of-use.md`
- `docs/privacy-policy.md`

Sentry is optional and enabled by setting `VITE_SENTRY_DSN` for the app and `SENTRY_DSN` for the gateway. The config disables default PII collection.

Admin Dashboard:
![Admin Dashboard](screenshots/admin_dashboard.png)

Landing page:
![Landing Page](screenshots/landingpage.png)

Landlord:
![Landlord Dashboard](screenshots/landlord.png)
