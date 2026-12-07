# MyBoma End-to-End QA & Security Test Report

**Date:** 3 December 2026  
**Branch:** `platform-foundations`  
**Companion guide:** [Using MyBoma (`docs/user-guide.md`)](user-guide.md)

---

## 1. Executive Summary

We executed a full end-to-end verification of MyBoma across **every user role, core workflow, billing edge case, security boundary, mobile/web API parity, and live Chromium browser UI** against an isolated synthetic environment — without touching real users, production data, live payment rails, or external inboxes.

### Final Verification Scoreboard

| Verification Layer                               | Scope                                                                                                                                                            | Result               | Notes                                                                                                                                                         |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **TypeScript Typecheck** (`npm run lint`)        | Full monorepo (`frontend`, `backend`, `shared`)                                                                                                                  | **PASS (0 errors)**  | Clean compilation after all fixes                                                                                                                             |
| **Repository Unit Tests** (`npm test`)           | AuthZ, RLS helpers, billing engine, deposits, statements, uploads, rate limits                                                                                   | **PASS (134 / 134)** | Zero failures                                                                                                                                                 |
| **Production Builds** (`build` + `build:server`) | Vite web bundle + esbuild Node server bundle                                                                                                                     | **PASS**             | Zero errors, zero bundle warnings                                                                                                                             |
| **E2E Smoke Suite**                              | Health, DB connectivity, RLS role bootstrap                                                                                                                      | **PASS (4 / 4)**     | Verified under `DATABASE_RLS=true`                                                                                                                            |
| **E2E Landlord & Tenant Suite**                  | Buildings, units, invites, move-in deposits, receipts, maintenance, expenses, move-out refunds, mobile parity                                                    | **283 / 284 PASS**   | 1 intentional UX note (`tenantOwes` stored on lease/statement rather than colliding with monthly `rentPayments` index)                                        |
| **E2E Billing, Paybill & Agency Suite**          | Recurring charges, water meters, part payments, FIFO allocation, late fees, escalations, Paybill/CSV matching, owner statements & payouts                        | **PASS (214 / 214)** | Zero failures                                                                                                                                                 |
| **E2E Caretaker, Hunter & Public Suite**         | Public catalog, enquiries, waitlist, contact flow, short-stay BnB bookings, caretaker building scope & field reports                                             | **PASS (237 / 237)** | Zero failures                                                                                                                                                 |
| **E2E Admin & Security Suite**                   | Cross-account isolation, RLS enforcement, Super Admin governance, Platform Admin scoping, Agency isolation, read-only impersonation, non-UUID & malformed inputs | **PASS (151 / 151)** | Zero failures                                                                                                                                                 |
| **Offline Checkout & Upload Suite**              | Private WebP upload/download, client audit logging, STK key clearing, Paybill guard, disabled online checkout safety                                             | **10 / 12 PASS**     | 2 assertions checked for provider-config wording while routes intentionally returned `410` (`Online rent checkout is turned off`); invoice balances untouched |
| **Playwright Chromium UI Checks**                | Real browser sign-in & full tab navigation across all 8 roles (`public`, `landlord`, `tenant`, `caretaker`, `hunter`, `super admin`, `agency`, `platform admin`) | **PASS (41 / 41)**   | Zero console `pageerror` exceptions, zero error screens                                                                                                       |
| **RLS / Audit Transaction Integrity**            | Server error log scan across all E2E suites                                                                                                                      | **0 errors**         | Down from repeated `ROLLBACK TO SAVEPOINT` / `current transaction is aborted` errors                                                                          |

### Synthetic Telemetry Captured

- **1,616** authenticated & public API requests executed across **115** distinct route patterns (`98` cataloged BFF routes plus auth, public, and webhook routes).
- **192** transactional emails generated and captured by the local offline SMTP sink (invitations, rent receipts, reminders, repair updates, move-out settlement statements).

---

## 2. Test Environment & Safety Isolation

- **Database:** Ephemeral local Docker PostgreSQL 16 (`myboma_synthetic`, removed immediately after verification), provisioned from the Drizzle schema plus production migrations `08` through `18` with **Row-Level Security (`DATABASE_RLS=true`) enforced under the non-bypass `myboma_rls` role**.
- **Network & External Services:** All outbound `fetch()` calls outside `127.0.0.1` / `localhost` were blocked at runtime; transactional emails routed to a local loopback SMTP sink; live Daraja, Pesapal, Stripe, Resend, and OneSignal keys were stripped from the environment.
- **Browser Testing:** Headless Chromium (Playwright) running against local Vite + API proxies with external origins aborted and service workers blocked so no third-party calls occurred.
- **Cleanup:** Temporary QA database container, harness bundles (`build/qa/`), and ad-hoc test scripts (`backend/e2e-tmp/`) were completely removed after verification.

---

## 3. Roles & Use Cases Exercised

| Role                          | Workflows Tested (API + Browser)                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Public Visitor**            | Homepage load, public listing catalog/filters, listing enquiries, waitlist subscribe/unsubscribe, contact wizard, sign-in form open, legal pages, sitemap                                                                                                                                                                                                                                                                                                                 |
| **House Hunter**              | Account signup, browsing **All listings / Homes / Commercial / Short stays**, **Saved for later / Liked homes**, short-stay BnB booking creation, overlap conflict rejection (`409`), past-date rejection (`400`), >365-night stay rejection (`400`), verified hunter promotion to tenant when assigned a unit                                                                                                                                                            |
| **Landlord**                  | Free & paid subscription gates, building & unit CRUD, bulk unit creation, tenant invitation + resend + cancel, move-in assignment (prepaid rent, held deposit, unpaid move-in deposit + first month), recurring charges, meter readings, part payments & manual confirmations, Paybill inbox & CSV statement import, expenses, maintenance status updates, caretaker building coverage, itemized move-out & deposit refund settlement, CSV exports, PDF receipt downloads |
| **Tenant**                    | Invite acceptance & password setup, web & mobile (`/api/mobile/tenant/dashboard`) dashboard parity, viewing lease & deposit status, submitting direct M-Pesa / Bank payment codes, receiving confirmation receipts, filing & tracking repair requests, viewing notices & move-out deposit settlement statement                                                                                                                                                            |
| **Caretaker**                 | Invite acceptance, building-scoped unit access, viewing & updating **Repairs & issues**, submitting **Reports to landlord**, logging **Meter readings**, blocked from landlord billing/payout/financial routes (`403`)                                                                                                                                                                                                                                                    |
| **Unit Manager & Co-Owner**   | Shared property operations vs restricted rent changes, cross-landlord isolation                                                                                                                                                                                                                                                                                                                                                                                           |
| **Agency / Property Manager** | Managing client landlords, setting landlord-level & building-level management fees, **Owner statements** (opening balance, collections, fees, expenses, payouts, closing balance), recording/deleting owner payouts, strict isolation from unrelated tenants and unmanaged landlords                                                                                                                                                                                      |
| **Platform Admin**            | Platform-scoped **Users**, **Properties & buildings**, **Pending invites**, and **Rent & payments**; blocked from provisioning caretakers for foreign landlords or modifying users outside their platform                                                                                                                                                                                                                                                                 |
| **Super Admin**               | Cross-platform governance, **Revenue & accounts**, **Plans & pricing**, **Platforms** (including duplicate slug handling & whitelabel branding), **Activity log**, read-only support impersonation (blocked on `POST`/`PATCH`/`DELETE` and blocked against other super admins)                                                                                                                                                                                            |

---

## 4. Defects Found & Fixed

### Critical — Security, Isolation & Database Reliability

1. **Post-response RLS connection corruption & dropped audit logs**
   - _Files:_ `backend/server/adminHandlers.ts`, `backend/server/routes/users.ts`, `backend/server/routes/landlord.ts`, `backend/db/rlsScope.ts`
   - _Root cause:_ `/users/provision`, `/users/:uid/status`, and `DELETE /users/:uid` called `recordAudit()` _after_ the handler had already called `res.json()`, which resolved `runInRlsScope` and committed/released the pooled Postgres connection. Similarly, `/landlord/tenants/assign` fired unawaited `void insertNotification()` calls. Those post-response queries emitted `SAVEPOINT sp1` / `ROLLBACK TO SAVEPOINT sp1` onto recycled pool connections, silently dropping audit records and triggering `500 (current transaction is aborted)` on concurrent requests such as `GET /api/mobile/tenant/dashboard`.
   - _Fix:_ Passed `recordAudit` into `handleProvisionUser`, `handleSuspendUser`, and `handleDeleteUser` so audit rows commit _before_ `res.json()`, awaited move-in notifications inside the request transaction, and poisoned `scope.tx` immediately after `res.end` resolves. Post-fix RLS/audit error count dropped to **0** and mobile dashboard parity passed.

2. **Cross-platform caretaker provisioning & privilege escalation**
   - _Files:_ `backend/server/adminHandlers.ts`, `backend/server/http/middleware.ts`, `backend/server/routes/caretaker.ts`, `backend/server/routes/payments.ts`, `backend/server/notificationHandlers.ts`
   - _Root cause:_ A platform admin could invite a caretaker referencing a `landlordId` outside their platform; caretakers could reach certain `/landlord/*` routes, trigger rent reminders, or mark rent paid.
   - _Fix:_ Enforced platform ownership and plan `caretakerAccess` during provisioning, blocked caretakers from `/landlord/*` (except `/landlord/meter-readings`), and excluded caretakers from rent settlement and reminder dispatch.

3. **Agency privacy leak via inviting unrelated emails**
   - _Files:_ `backend/server/routes/admin.ts`
   - _Root cause:_ `getInvitedEmailsForOwners` queried raw `invitations`, allowing an agency to surface an existing unrelated user's private profile (e.g. address) on `/admin/dashboard` merely by sending an invite to their email.
   - _Fix:_ Scoped `getInvitedEmailsForOwners` to verified `users.invitedByUserId` links.

4. **Canceled invitations remained redeemable**
   - _Files:_ `backend/server/routes/landlord.ts`, `backend/server/routes/admin.ts`
   - _Root cause:_ Canceling an invitation removed the `invitations` row without invalidating outstanding invite tokens, letting canceled links open and register accounts.
   - _Fix:_ Revoked live invitation tokens whenever an invitation is canceled.

5. **Duplicate pending invitation hijack across landlords**
   - _Files:_ `backend/server/adminHandlers.ts`
   - _Fix:_ Restricted `onConflictDoUpdate` on `invitations.email` to the same `landlordId` and returned `409 Conflict` when another landlord already holds an active pending invite for that address.

### High — Billing, Tenancy Lifecycle & Booking Integrity

6. **Paid invoices could be regressed back to `verifying`**
   - _Files:_ `backend/server/routes/payments.ts`
   - _Fix:_ Added `ne(schema.rentPayments.status, 'paid')` guard on tenant manual receipt submission (`409 Conflict`), preventing status regression and duplicate receipt issuance.

7. **Move-out could vacate the wrong tenant's unit if mismatched `propertyId` was sent**
   - _Files:_ `backend/server/routes/landlord.ts`
   - _Fix:_ Required `propertyId` in `POST /landlord/tenants/:email/move-out` to match the named tenant (`lower(tenantId) = email`).

8. **Deposit refund completion accepted on active leases with no pending refund**
   - _Files:_ `backend/server/routes/landlord.ts`
   - _Fix:_ Guarded `PATCH /landlord/leases/:leaseId/deposit-refund` with `status = 'ended'`, `depositRefundStatus = 'pending'`, and `depositRefundAmount > 0` (`409` otherwise).

9. **Prepaid rent + unpaid security deposit omitted deposit balance on move-in invoice**
   - _Files:_ `backend/server/rentInvoiceSync.ts`
   - _Fix:_ Included unpaid required deposits in the move-in invoice total (`amount = rent + deposit`, `amountPaid = collected`), leaving the remaining deposit balance clearly open until paid.

10. **Short-stay BnB bookings accepted past dates and 10-year durations**
    - _Files:_ `backend/server/routes/hunter.ts`
    - _Fix:_ Rejected check-in dates before today (`billingToday()`) and capped short-stay (`bnb`) bookings at `365` nights (`400`).

11. **Deleting occupied units or units with lease/invoice history wiped records**
    - _Files:_ `backend/server/routes/landlord.ts`
    - _Fix:_ Blocked deletion of rented units or units with existing lease/payment history so accounting ledgers remain intact.

### Medium — UX, Accounting & Validation Polish

12. **Verified self-registered hunters assigned to a unit stayed stuck on hunter role** (`backend/server/leases.ts`, `backend/server/auth.ts`, `backend/server/routes/landlord.ts`) — added `promoteVerifiedTenant` on both assignment and email verification.
13. **Duplicate platform slug returned `500`** (`backend/server/routes/admin.ts`) — handled conflict cleanly with `409 Conflict`.
14. **Landlord maintenance status updates didn't notify tenants** (`backend/server/routes/landlord.ts`) — dispatched in-app + push notifications on status change.
15. **Part-payment display & monthly received totals** (`frontend/src/components/LandlordDashboard.tsx`, `frontend/src/components/landlord/PaymentsTab.tsx`, `frontend/src/components/landlord/UnitRentBoard.tsx`) — updated rent board, monthly collected summary, and confirmation dialogs to track partial receipts by arrival month and display remaining balances accurately.
16. **Strict validation on M-Pesa Till numbers, billing inputs, and agency scoping** (`backend/server/routes/users.ts`, `backend/server/routes/billing.ts`, `backend/server/routes/agency.ts`).

---

## 5. Known Intentional Behaviors & Offline Boundaries

- **Move-out shortfall (`tenantOwes > 0`):** When move-out damage/utility deductions exceed the held security deposit, the shortfall is recorded on the ended lease (`depositBalanceOwed`) and itemized in the emailed **Move-Out & Deposit Settlement Statement**. It does not insert a second `rentPayments` row in the same billing month (avoiding collisions with the one-rent-invoice-per-month unique index).
- **Direct-to-landlord rent default:** Tenant Stripe and Pesapal rent checkout endpoints return `410 Gone` (`Online rent checkout is turned off. Pay your landlord directly via M-Pesa or bank.`) unless `RENT_PLATFORM_CHECKOUT_ENABLED=true`. Landlords can connect their own Safaricom Daraja credentials for direct STK Push / Paybill matching so funds go straight to their Till/Paybill.
- **External providers:** Live Safaricom Daraja, Pesapal, Stripe, Resend, OneSignal, and cloud R2/S3 credentials were intentionally disabled during synthetic QA; provider payload formatting, webhook signature/secret verification, encryption, and failure paths were verified locally.
