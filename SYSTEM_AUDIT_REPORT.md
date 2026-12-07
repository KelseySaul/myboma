# MyBoma System Audit Report — Functional, Security, Payments & UI/UX

**Target Codebase:** `myboma` (Branch: `platform-foundations`, Commit: `3abc13d`, Live Domain: `https://myboma.org`)  
**Audit Date:** December 4, 2026  
**Audit Scope:** Full-stack Phase 1 (Role-by-Role Functional & IDOR/RBAC Security), Phase 2 (Payments, Webhooks, Multi-Currency & Ledger Integrity), and Phase 3 (Inner-Page UI/UX & Mobile `375px–430px` Cognitive Load) across both the **Kenyan** and **International** markets.  
**Verification Methodology:**

- Complete static source audit across `backend/` (Express BFF, Drizzle schema, SQL RLS migrations, RBAC/authz, payment webhooks, cron/billing services), `shared/` (billing, ledger, subscriptions, owner statements), and `frontend/` (all 15 inner-page workspaces + shared app shell).
- Automated baseline check: `tsc --noEmit` (**0 errors**) and `npm test` (**134/134 unit tests passing**).
- Live headless Chromium **Playwright** execution against the compiled production bundle (`frontend/dist` served via `vite preview`) using synthetic isolated fixtures (zero live database or live gateway calls) at **Desktop (`1440×900`)** and **Mobile (`390×844`)** across Superadmin, Landlord, Tenant, Caretaker, and House Hunter roles.

---

## 1. Executive Verdict & Launch Readiness Score

| Market                   | Readiness Score | Launch Verdict                                               | Summary Rationale                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------ | --------------: | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Kenya Market**         |    **54 / 100** | **NO-GO (Conditional Go after P0 Patch Sprint)**             | Strong core domain model (leases, line-item billing, Daraja AES-256-GCM vault, Paybill C2B matching, move-out settlements, caretaker reports, 134 passing unit tests). **Blocked from unrestricted production scale by 10 P0 security/payment/ledger defects** — including a free PesaPal Pro Plus subscription exploit, global `MPESA_CALLBACK_SECRET` leakage via landlord Daraja callback URLs, unverified phone-number account takeover (including Superadmins), two cross-landlord IDORs, a silent Superadmin read-only impersonation bypass, and concurrent partial-payment ledger corruption. Patching the 10 P0 items lifts Kenya readiness above **82 / 100**. |
| **International Market** |    **22 / 100** | **HARD NO-GO (Requires Multi-Currency & Rail Architecture)** | The entire platform is structurally locked to Kenya: **zero `currency` columns** across the entire PostgreSQL schema, `KES`/`KSh` hardcoded in **51+ source files**, `en-KE` in **30+ files**, `Africa/Nairobi` (`+03:00`) in 6 core billing/cron modules, Nominatim address search locked to `countrycodes=ke`, SMS silently dropping all non-`+254` numbers, bank settings lacking IBAN/SWIFT/ACH/Sort Code, Stripe carrying a **100× FX / zero-decimal overcharge bug** + dead Stripe Connect + unreachable frontend checkout, and international phone formats (`+1 (555)...`, `+44-20-...`) failing `400` on invites & settings.                                    |

### Key Executive Takeaways

1. **Passing Unit Tests Hide Production-Breaking Exploits & Races:** All `134/134` backend unit tests and `tsc --noEmit` pass, yet static+runtime verification uncovered **10 Critical (P0)** and **16 High (P1)** defects spanning authentication, payment verification, multi-tenant isolation, financial math, and mobile ergonomics.
2. **Five Competing Financial Truths on Screen Simultaneously:** Live Playwright verification proved that on the exact same landlord account (with a 50% partially paid overdue invoice and 1 booked short-stay unit), **Landlord Overview KPI** displays `Collected: KES 0` / `Late rent: KES 25,500`, **`UnitRentBoard` 100px below it** displays `Collected: KES 12,750 of KES 50,000` / `Overdue: KES 12,750`, **`Rent & payments`** displays `Received: KES 12,750`, and **`Properties & units`** simultaneously counts the booked short-stay unit as **Occupied** on Overview (`3 of 4`), **omitted** in Properties header (`2 occupied · 1 vacant`), and **Vacant** on its own building card (`2 occupied · 2 vacant`).
3. **Security Deposits Inflate Rent Revenue & Agency Commissions:** Move-in invoices bundle refundable deposits into `rentPayments.amount` / `amountPaid`, and every aggregation — including `shared/ownerStatement.ts:55` — charges **agency management commission % on refundable tenant security deposits**.
4. **Superadmin & Mobile Ergonomics Need Simplification:** Superadmin Overview hits a full-page account-gate wall on every login, renders uncapped **`+2249900%`** MoM badges when prior month had a `KES 1` test payment, consumes **450px of vertical height** on mobile before showing a single KPI, and ships **657px–860px wide horizontal-scroll tables** on 390px smartphones. Meanwhile, signed-in mobile **House Hunters** have **no Settings or Sign Out button anywhere**.

---

## 2. Critical & High-Severity Bugs (Code-Level)

### A. Critical-Severity Bugs (`P0` — Must Fix Before Live Scaling)

#### `CRIT-01` — Free PesaPal Subscription Exploit via Untrusted `OrderMerchantReference` & Missing Amount/Currency Validation

- **Category:** Payment Security / Revenue Bypass
- **Location:** `backend/server/services/payments.ts:676-692, 707-755`
- **Root Cause:**
  1. Line `709` computes `const resolvedMerchantReference = merchantReference || status.merchant_reference;` — trusting attacker-supplied query/body `OrderMerchantReference` **ahead of** PesaPal's verified `status.merchant_reference`.
  2. When `orderTrackingId` is not found in `landlordSubscriptionPayments` (e.g., it belongs to a cheap completed KES 1–100 order), `findSubscriptionPaymentByPesapalReference` (`687-691`) falls back to matching `landlordSubscriptionPayments.paymentReference = resolvedMerchantReference`.
  3. Lines `718-742` activate the subscription **without verifying** `status.merchant_reference === subPayment.paymentReference`, `Number(status.amount) >= Number(subPayment.amount)`, or `status.currency`.
  4. Conversely, passing a failed `OrderTrackingId` + a victim's `OrderMerchantReference` flips the victim's pending subscription to `'rejected'` (`743-752`).
- **Reproduction Steps:**
  1. Initiate a `proplus:yearly` (`KES 100,000`) PesaPal checkout to obtain your pending `paymentReference` (`SUB-...`).
  2. Obtain any previously completed low-value PesaPal `OrderTrackingId` on the same merchant account.
  3. Request `GET /api/payments/pesapal/callback?OrderTrackingId=<CHEAP_COMPLETED_ID>&OrderMerchantReference=<PENDING_SUB_REF>` (or POST to `/api/webhooks/pesapal/ipn`).
  4. Observe `activateLandlordSubscription` confirms the `KES 100,000` annual Agency subscription immediately without paying.
- **Recommended Code Fix:**

  ```ts
  // backend/server/services/payments.ts (around line 707)
  const status = await getPesapalTransactionStatus(orderTrackingId);
  // NEVER prefer untrusted request params over PesaPal's verified response:
  const verifiedMerchantRef = status.merchant_reference;
  const subPayment = await findSubscriptionPaymentByPesapalReference(
    orderTrackingId,
    verifiedMerchantRef,
  );

  if (subPayment && completed && subPayment.status !== "confirmed") {
    const paidAmount = Number(status.amount);
    const expectedAmount = Number(subPayment.amount);
    const refMatches =
      subPayment.providerCheckoutRequestId === orderTrackingId ||
      (Boolean(verifiedMerchantRef) &&
        verifiedMerchantRef === subPayment.paymentReference);
    const currencyMatches =
      String(status.currency || "").toUpperCase() === "KES"; // or subPayment.currency
    if (
      !refMatches ||
      !Number.isFinite(paidAmount) ||
      paidAmount + 0.5 < expectedAmount ||
      !currencyMatches
    ) {
      Sentry.captureMessage(
        `Pesapal subscription mismatch for ${subPayment.id}`,
      );
      return {
        kind: "subscription" as const,
        completed: false,
        rejected: false,
        status,
      };
    }
    // ...activateLandlordSubscription
  }
  ```

---

#### `CRIT-02` — Global `MPESA_CALLBACK_SECRET` Leaked to Any Landlord with Daraja Credentials (STK & B2C Forgery)

- **Category:** Payment Security / Cross-Tenant Auth Bypass
- **Location:** `backend/server/services/payments.ts:943-949, 1051, 1550`, `backend/server/helpers.ts:49-71`, `backend/server/routes/public.ts:394-405`
- **Root Cause:** `initiateMpesaRent` uses the **landlord's own Daraja API credentials** (`payments.ts:998-1055`), but sends MyBoma's single global `MPESA_CALLBACK_SECRET` in `CallBackURL` (`payments.ts:1051`). Any landlord can inspect their Safaricom Daraja portal transaction logs to read `CallBackURL` and extract `MPESA_CALLBACK_SECRET`. Because `/api/webhooks/mpesa/stk` processes **both** rent AND `landlordSubscriptionPayments` (`1131-1175`) using the same global secret (and `/api/webhooks/mpesa/b2c-result` uses it at `public.ts:404-405`), any landlord with Daraja access can forge `ResultCode: 0` callbacks to activate free subscriptions or mark other landlords' rent invoices paid.
- **Reproduction Steps:**
  1. Configure a landlord's own Daraja app in Settings → Rent Collection and initiate one rent STK push.
  2. Read the outbound `CallBackURL` (`.../api/webhooks/mpesa/stk?secret=<SECRET>`) in Safaricom Daraja logs.
  3. Start a `proplus:yearly` M-Pesa subscription checkout to generate a pending `providerCheckoutRequestId`.
  4. POST a forged Safaricom `stkCallback` JSON with `ResultCode: 0` and that `CheckoutRequestID` to `/api/webhooks/mpesa/stk?secret=<SECRET>`.
- **Recommended Code Fix:**
  1. Issue a per-landlord random `stkCallbackTokenHash` (identical to C2B's `c2bTokenHash` in `landlordMpesa.ts`) and route landlord rent STK callbacks to `/api/webhooks/mpesa/rent-stk/:token`.
  2. Isolate platform subscription STK callbacks onto `/api/webhooks/mpesa/subscription-stk` with a separate `MPESA_SUBSCRIPTION_CALLBACK_SECRET` that is only ever sent with MyBoma's own Daraja app.
  3. Cross-verify `CheckoutRequestID` via Daraja `stkpushquery` before activating subscriptions.

---

#### `CRIT-03` — Account Takeover (Including Superadmin) via Unverified `users.phone` Lookup in Firebase Phone Auth

- **Category:** Authentication / Account Takeover (ATO)
- **Location:** `backend/server/routes/firebaseAuth.ts:132-172`, `backend/db/schema/app.ts:82, 124`, `backend/server/routes/users.ts:218-228`
- **Root Cause:** When no `firebase-phone` link exists in `authAccount`, `POST /api/auth/firebase-phone` (`134-136`) queries `users` by unverified, non-unique `users.phone`, permanently binds the attacker's Firebase UID to that `users` row (`145-154`), and mints a full Better-Auth session (`162`) — with **no block on `isAdmin`/`isSuperAdmin`** and no prior phone-verification check. In Kenya, telco SIM recycling is routine, and `users.phone` can also be pre-populated via unverified invites or profile edits.
- **Reproduction Steps:**
  1. Have an existing Superadmin, Admin, or Landlord account with `users.phone = '+254712345678'` and no linked `firebase-phone` `authAccount`.
  2. Authenticate via Firebase Phone OTP with that phone number (e.g., recycled SIM or typo-entered number on victim profile).
  3. `POST /api/auth/firebase-phone` silently links the Firebase UID to the victim's `users` row and returns a valid session cookie/bearer token as the victim.
- **Recommended Code Fix:**
  ```ts
  // backend/server/routes/firebaseAuth.ts (lines 132-145)
  // 1) Require verified phone ownership before auto-linking, and NEVER allow implicit phone login to admin/superadmin accounts:
  if (existingUser && !existingLinkedAccount) {
    if (
      existingUser.isSuperAdmin ||
      existingUser.isAdmin ||
      !existingUser.phoneVerifiedAt
    ) {
      res.status(409).json({
        error:
          "An account with this phone number already exists. Sign in with email and link your phone from Settings.",
      });
      return;
    }
  }
  ```
  Additionally, add a unique partial index on verified E.164 `users.phone` (`WHERE "phoneVerifiedAt" IS NOT NULL`).

---

#### `CRIT-04` — Cross-Landlord IDOR via Unvalidated `propertyIds` on Caretaker Invite + Google OAuth

- **Category:** Authorization / Multi-Tenant Isolation (IDOR)
- **Location:** `backend/server/adminHandlers.ts:142`, `backend/server/routes/firebaseAuth.ts:437-452`, `backend/server/routes/caretaker.ts:33-63`, `backend/migrations/13-strict-rls-hardening.sql:45-51`
- **Root Cause:** `handleProvisionUser` (`adminHandlers.ts:142`) stores caller-supplied `body.propertyIds` in the caretaker invite token without verifying those UUIDs belong to `landlordId`. While `inviteService.ts:118-124` filters `propertyIds` by ownership on link acceptance, **`POST /api/auth/google` (`firebaseAuth.ts:437-452`) inserts all `inviteProfile.propertyIds` directly into `property_managers` without ownership validation**. `resolveCaretakerScope` (`caretaker.ts:46-60`) then expands any linked unit to **all sibling units in that building**, and RLS `app_manages_property` checks only `pm."propertyId" = prop AND pm."userId" = app_ctx('user_id')`.
- **Reproduction Steps:**
  1. As Landlord A, call `POST /api/web/users/provision` with `{ role: 'caretaker', email: 'accomplice@gmail.com', propertyIds: ['<LANDLORD_B_PROPERTY_UUID>'] }`.
  2. Have `accomplice@gmail.com` sign up using Google OAuth (`POST /api/auth/google`).
  3. Call `GET /api/web/caretaker/dashboard` as `accomplice@gmail.com` — receives Landlord B's entire building, units, tenant names/emails/phones, and open maintenance tickets (and can mutate Landlord B's repair tickets).
- **Recommended Code Fix:**
  1. Validate `propertyIds` against `eq(schema.properties.landlordId, landlordId)` inside `handleProvisionUser` (`adminHandlers.ts:142`).
  2. Replicate the ownership check in `firebaseAuth.ts:437-452`:
     ```ts
     const owned = await tx
       .select({ id: schema.properties.id })
       .from(schema.properties)
       .where(
         and(
           eq(schema.properties.landlordId, managerOwnerId),
           inArray(schema.properties.id, inviteProfile.propertyIds),
         ),
       );
     ```
  3. Tighten `app_manages_property` in SQL RLS to require `pm."landlordId" = p."landlordId"`.

---

#### `CRIT-05` — Cross-Landlord IDOR & Double-Credit Race on Paybill Transaction Assignment (`withSystemAccess`)

- **Category:** Authorization (IDOR) & Payment Concurrency
- **Location:** `backend/server/routes/billing.ts:394-418`, `backend/server/services/paybill.ts:139-230`
- **Root Cause:**
  1. **Cross-Landlord IDOR:** `POST /landlord/paybill-transactions/:id/assign` loads `paybillTransactions` by `req.params.id` (`billing.ts:399`) and verifies ownership of the target `propertyId`, **but NEVER verifies `transaction.landlordId` belongs to the caller**! It then executes `reconcilePaybillTransaction` inside `withSystemAccess(...)`, bypassing RLS and overwriting `paybill_transactions.landlordId` (`paybill.ts:219`). When `DATABASE_RLS=false` (the `.env.example:107` default), Landlord A can steal Landlord B's unmatched Paybill payment and credit it to Landlord A's own tenant.
  2. **TOCTOU Double-Credit Race:** `reconcilePaybillTransaction` allocates money (`applyReceivedPayment` + up to 3 months credit carry-forward) **before** setting `status = 'matched'` (`paybill.ts:215-225`) with no row lock or `WHERE status = 'unmatched'` claim. Two simultaneous `/assign` clicks double-credit the tenant.
  3. **Ignored-Row Re-Assign:** `billing.ts:400` only checks `status === 'matched'`, permitting `'ignored'` rows to be assigned.
- **Reproduction Steps:**
  1. With an unmatched `paybill_transactions` row `id = X` (`KES 20,000`), send two concurrent `POST /api/web/landlord/paybill-transactions/X/assign` requests (or send one from another landlord with their own `propertyId` when `DATABASE_RLS=false`).
  2. Both pass line `400` (`status !== 'matched'`) and run `applyReceivedPayment`, crediting `KES 40,000` from a single `KES 20,000` receipt.
- **Recommended Code Fix:**
  - Verify `transaction.status === 'unmatched'` AND verify `transaction.landlordId` is inside the caller's authorized scope (`billingScope` + `rentRecipientId` owners).
  - Atomically claim the row inside `db.transaction()`: `UPDATE paybill_transactions SET status = 'matched', resolved_by_id = $1, resolved_at = now() WHERE id = $2 AND status = 'unmatched' RETURNING *` before calling `applyReceivedPayment` inside the same transaction.

---

#### `CRIT-06` — Superadmin "Read-Only" Impersonation Bypassed by Frontend Client (Silent Mutations as Superadmin)

- **Category:** Access Control / Operational Safety
- **Location:** `frontend/src/lib/api.ts:58-60`, `frontend/src/App.tsx:325-343`, `backend/server/http/middleware.ts:169-190`
- **Root Cause:** Backend `requireAuth` (`middleware.ts:175-178`) blocks non-`GET` requests carrying `X-Impersonate-User` with `403 Impersonation is read-only`. However, `frontend/src/lib/api.ts:58-60` **only attaches `X-Impersonate-User` on `GET` requests**:
  ```ts
  ...(impersonatedUserId && path !== '/session' && (!options.method || options.method === 'GET')
    ? {'X-Impersonate-User': impersonatedUserId} : {}),
  ```
  Every `POST`/`PATCH`/`PUT`/`DELETE` clicked while impersonating is sent **without** the header — executing silently with full **Superadmin privileges** (and `PATCH /me` overwrites the **Superadmin's own profile**!). Additionally, `App.tsx:325-343` never calls `clearQueryCache()` on impersonation enter/exit.
- **Reproduction Steps:**
  1. As Superadmin, impersonate any Landlord from Users → Impersonate.
  2. While the amber read-only banner is displayed, open Settings and click Save (or mark an invoice paid).
  3. Notice the `PATCH /api/web/me` request omits `X-Impersonate-User`, returns `200 OK`, and overwrites the Superadmin's own profile instead of returning `403`.
- **Recommended Code Fix:**
  ```ts
  // frontend/src/lib/api.ts:57-60
  const isImpersonationControl =
    path === "/session" || path.startsWith("/admin/impersonation/");
  if (
    impersonatedUserId &&
    !isImpersonationControl &&
    options.method &&
    options.method !== "GET"
  ) {
    throw new Error(
      "Impersonation is read-only. Exit impersonation to make changes.",
    );
  }
  // Also always send X-Impersonate-User when impersonatedUserId is set (except /session & /admin/impersonation/)
  // so backend middleware enforces the 403 fail-safe too.
  ```
  Call `clearQueryCache()` inside both `handleImpersonate` and `handleExitImpersonation` (`App.tsx:325-343`).

---

#### `CRIT-07` — Concurrent Partial Payments Corrupt Invoice Status & Silently Destroy Tenant Funds (`applyReceivedPayment`)

- **Category:** Ledger Integrity / Financial Concurrency
- **Location:** `backend/server/services/ledger.ts:72-124`, `backend/server/routes/billing.ts:323-352`
- **Root Cause:** `applyReceivedPayment` reads `openInvoicesForTenancy` outside any database transaction or `FOR UPDATE` lock (`ledger.ts:81`). When two partial payments (e.g., two `KES 6,000` M-Pesa transfers or manual recordings against a `KES 10,000` invoice) arrive concurrently:
  1. Both read `amountPaid = 0`, both compute `settles = false` (`6000 < 10000`).
  2. Both run `UPDATE rentPayments SET amountPaid = least(amount, amountPaid + 6000), status = invoiceStatusForDueDate(dueDate) WHERE id = $1 AND status <> 'paid'` (`108-117`).
  3. **Outcome:** `amountPaid` becomes `10,000` (`balance = 0`), **`status` remains `'pending'`/`'overdue'` permanently** (no `paidAt`, no receipt, deposit stays unpaid), and **`KES 2,000` of real tenant cash silently vanishes** into `least()` instead of rolling over as credit!
  4. Worse, `POST /landlord/rent-payments/:id/record-payment` has **no idempotency key** (uses `MANUAL-${Date.now()}`), so double-clicking creates duplicate partial credits.
- **Reproduction Steps:**
  1. Create an open invoice for `KES 10,000` (`amountPaid = 0`).
  2. Dispatch two simultaneous `POST /api/web/landlord/rent-payments/:id/record-payment` calls of `KES 6,000` each.
  3. Query `rentPayments`: `amount = 10000`, `amountPaid = 10000`, `status = 'pending'`/`'overdue'`, `paidAt = NULL`, and the `KES 2,000` overpayment is lost.
- **Recommended Code Fix:**
  - Wrap `applyReceivedPayment` in `db.transaction()` with `SELECT ... FROM "rentPayments" WHERE "propertyId" = $1 AND lower("tenantId") = $2 AND status <> 'paid' ORDER BY "dueDate" ASC FOR UPDATE`.
  - Compute `newAmountPaid = currentPaid + applied` inside the locked transaction, call `markRentPaid` on the locked `tx` whenever `newAmountPaid >= amount`, and accept an `Idempotency-Key` header on `record-payment`.

---

#### `CRIT-08` — Move-Out, Unassign & Delete-Tenant Hard-Delete Partially Paid Invoices (Erasing Collected Cash)

- **Category:** Ledger Integrity / Audit Trail Destruction
- **Location:** `backend/server/routes/landlord.ts:609-611, 1139-1147, 1299-1301, 1326-1328`, `backend/server/adminHandlers.ts:344-351`
- **Root Cause:** Every tenancy cleanup path runs `DELETE FROM rentPayments WHERE status <> 'paid'`. Because partial payments keep `status = 'pending' | 'overdue'` with `amountPaid > 0` (`schema/app.ts:235`), unassigning a tenant, finalizing move-out, canceling an invite, or deleting a user **permanently deletes invoices that already hold real collected M-Pesa/cash payments**, corrupting historical revenue, tax/financial reports, and agency owner statements.
- **Reproduction Steps:**
  1. Record a partial payment of `KES 12,750` against a `KES 25,500` invoice (`status` stays `'overdue'`, `amountPaid = 12750`).
  2. Move the tenant out or click Unassign (`POST /api/web/landlord/tenants/:email/unassign`).
  3. Query `rentPayments` and financial reports: the `KES 12,750` collected cash has disappeared from the database.
- **Recommended Code Fix:**
  - Never `DELETE` rows with `amountPaid > 0`. Only delete completely untouched rows (`status <> 'paid' AND amountPaid = 0`). For rows with `amountPaid > 0`, add a `'voided'`/`'written_off'` status (or adjust `amount = amountPaid`, add a negative write-off line item, and close the invoice while preserving `amountPaid` and receipt metadata).

---

#### `CRIT-09` — Systemic Security Deposit Double-Counting & Agency Commission Charged on Refundable Deposits

- **Category:** Financial Math / Accounting Compliance
- **Location:** `shared/ownerStatement.ts:55, 68-69`, `backend/server/services/agency.ts:42, 60-73`, `backend/server/rentInvoiceSync.ts:177-183, 204-218`, `backend/server/routes/admin.ts:545-556`, `backend/server/routes/reports.ts:105-106`, `frontend/src/components/landlord/PaymentsTab.tsx:78, 120-124`
- **Root Cause:** Move-in invoices bundle `rent + depositPortion` into `rentPayments.amount` and `amountPaid` (`rentInvoiceSync.ts:177-183`). However, **zero revenue/commission queries subtract `depositPortion`**:
  - **`ownerStatement.ts:55`:** `const fee = (invoice) => (Number(invoice.amountPaid) * feePercent) / 100;` — charges a 10% agency management fee on a tenant's **refundable security deposit** (a trust liability, not rental income!).
  - **`PaymentsTab.tsx:78, 120-124`:** Displays the exact same deposit KES in **both** `"Received this month"` AND `"Deposits held (refundable)"` simultaneously.
  - **`admin.ts:545-556`, `OverviewTab.tsx:41-42`, `reports.ts:105-106`:** Inflate collected rent, net income, and 6-month charts with refundable deposit liabilities.
- **Reproduction Steps:**
  1. Assign a tenant to a `KES 25,000` unit with a `KES 25,000` deposit billed on the first invoice (`amount = 50,000`, `depositPortion = 25,000`) under an agency charging `10%` management fee.
  2. Mark the invoice paid and open **Owner statements** and **Rent & payments**.
  3. Observe agency commission is **`KES 5,000`** (10% of `50,000` including deposit) instead of **`KES 2,500`**, and `PaymentsTab` reports `KES 50,000` received PLUS `KES 25,000` deposits held.
- **Recommended Code Fix:**
  - Compute `rentCollected = Math.max(0, Number(invoice.amountPaid) - Math.min(Number(invoice.depositPortion || 0), Number(invoice.amountPaid)))` (or allocate deposit portion cleanly via `lineItems` where `kind !== 'deposit'`) for all rent revenue aggregations, P&L reports, and agency commission calculations.

---

#### `CRIT-10` — Unauthenticated Private File Disclosure via Path Normalization Bypass (Local Disk Storage)

- **Category:** Security / Sensitive Data Exposure
- **Location:** `backend/server/routes/public.ts:295-309`, `backend/server/storage.ts:34-44`
- **Root Cause:** `GET /api/files/*` (`public.ts:301`) blocks private files via `if (key.split('/')[1] === 'private') return 404;`. However, `resolveLocalPath` (`storage.ts:35-40`) later normalizes backslashes and strips leading slashes (`key.replace(/\\/g, '/').replace(/^\/+/, '')`), and checks `!target.startsWith(LOCAL_UPLOAD_ROOT)` without `+ path.sep`. Requesting `/api/files//<uid>/private/receipt.webp`, `/api/files/<uid>//private/receipt.webp`, or `/api/files/<uid>\private\receipt.webp` shifts the `'private'` segment away from index `[1]`, bypassing the guard and streaming private receipts/IDs publicly with `Cache-Control: public, max-age=31536000, immutable`.
- **Reproduction Steps:**
  1. Upload a private receipt under `<uid>/private/receipt.webp` on a deployment using local disk storage.
  2. Request `GET /api/files/<uid>//private/receipt.webp` without authentication.
  3. Receive `200 OK` with the private document and a 1-year public cache header.
- **Recommended Code Fix:**
  ```ts
  // backend/server/routes/public.ts:296-304
  const rawKey = (req.params as unknown as string[])[0] || "";
  const normalized = rawKey
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\/+/, "");
  const segments = normalized.split("/");
  if (
    !normalized ||
    segments.some(
      (s) => !s || s === "." || s === ".." || s.toLowerCase() === "private",
    )
  ) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  ```
  In `storage.ts:40`, enforce `if (target !== LOCAL_UPLOAD_ROOT && !target.startsWith(LOCAL_UPLOAD_ROOT + path.sep))`.

---

### B. High-Severity Bugs (`P1` — Security, Payments, RBAC, Data Integrity & UX)

| ID            | Category                                                                      | Exact Location                                                                                                                                                                                                                                                           | Root Cause & Impact                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Concrete Fix                                                                                                                                                                                                                                                                                                                                  |
| ------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`HIGH-01`** | RBAC / Payment DoS                                                            | `backend/server/http/middleware.ts:192-196`, `routes/agency.ts:228-267`, `db/schema/app.ts:557`, `services/payments.ts:1401`                                                                                                                                             | `requireAuth` only blocks `caretaker` from `/landlord/*`, NOT `tenant`/`hunter`. Any Tenant/Hunter can call `POST /landlord/statement-import` (`withSystemAccess`) to pre-insert arbitrary M-Pesa `transId` values into globally unique `paybill_transactions.transId`, causing real landlords' C2B/STK confirmations to be dropped by `onConflictDoNothing()`. Also `POST /landlord/subscription/checkout` does not block `tenant`, letting a tenant checkout overwrite their `role` to `'landlord'`/`'admin'` (`landlordSubscriptionHandlers.ts:159`).                                                                                                                                                                                                                 | Add `requireLandlordOrAdmin` middleware to `/landlord/*` (keeping explicit allowlist for `/landlord/meter-readings` & hunter onboarding); block `tenant`/`caretaker` on `/landlord/subscription/checkout`; change `paybill_transactions` uniqueness to `(landlordId, transId)` for imported rows.                                             |
| **`HIGH-02`** | RBAC / Privilege Escalation                                                   | `backend/server/routes/agency.ts:189-221`, `routes/billing.ts:133-166, 296-320`, `routes/landlord.ts:1072-1279`                                                                                                                                                          | Plain Unit Managers (`property_managers.role = 'manager'`) are blocked from editing `properties.price`, **but** `PATCH /landlord/leases/:id/terms` (`agency.ts:195`), `PATCH /landlord/properties/:id/billing`, `POST /landlord/rent-payments/:id/charges`, and move-out/deposit refund endpoints only check `canManageProperty` instead of `canAdministerProperty`. A manager can schedule `escalationPercent: 100` for tomorrow to double `properties.price`, add arbitrary recurring charges, change Paybill `accountRef`, or finalize deposit payouts.                                                                                                                                                                                                               | Require `canAdministerProperty` on lease terms, billing config, invoice charge mutations, and deposit refund disbursement.                                                                                                                                                                                                                    |
| **`HIGH-03`** | RBAC / Multi-Tenant Isolation                                                 | `backend/server/routes/landlord.ts:817-827`, `routes/admin.ts:78-95, 126-127, 522-524, 577-590`, `adminHandlers.ts:206-215`                                                                                                                                              | (1) White-label Platform Admin can reassign a property (`PATCH /landlord/properties/:id` with `landlordId`) to a landlord in a **foreign platform** (`newOwner.platformId` never checked). (2) Any `isAdmin` whose platform has `ownerEmail IS NULL` (including `/admin/init-platform` at `admin.ts:984`) silently escalates to global `staff_admin` running `withSystemAccess` across all platforms, and `GET /admin/overview` exposes **global Superadmin `audit_logs`** (`activityWhere = undefined`).                                                                                                                                                                                                                                                                | Verify `newOwner.platformId === property.platformId && !newOwner.isSuperAdmin`; replace `ownerEmail == null` heuristic with an explicit `isGlobalStaffAdmin` boolean; exclude Superadmin/foreign-platform rows from non-superadmin `/admin/overview` activity.                                                                                |
| **`HIGH-04`** | Security / Rate Limit Bypass                                                  | `backend/server/http/rateLimits.ts:10-14`                                                                                                                                                                                                                                | `clientIp(req)` unconditionally trusts `req.headers['cf-connecting-ip']` before `req.ip`. On any deployment reachable without Cloudflare (direct Render/Vercel/staging URLs), attackers can spoof `CF-Connecting-IP` to bypass login/OTP/invite rate limits or lock out victim IPs.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Gate `cf-connecting-ip` behind explicit `TRUST_CLOUDFLARE_PROXY === 'true'` env flag.                                                                                                                                                                                                                                                         |
| **`HIGH-05`** | Payments / C2B Throttling & Till 0% Match                                     | `backend/server/http/middleware.ts:274`, `services/paybill.ts:114-166`                                                                                                                                                                                                   | (1) `isProviderCallback` regex `/^\/(webhooks\/\|payments\/pesapal\/callback)/` omits `/hooks/c2b/`, so global `apiLimiter` (300/min) throttles Safaricom C2B webhooks despite 1,200/min `paybillLimiter`. (2) `reconcilePaybillTransaction` matches only `billRefNumber`, never `msisdn` — **100% of Buy Goods Till C2B payments go unmatched** despite UI promising automatic Till reconciliation (`BillingSetup.tsx:145`).                                                                                                                                                                                                                                                                                                                                            | Add `hooks\/c2b\/` to `isProviderCallback`; fall back to matching `transaction.msisdn` against tenant/invite phones when `billRefNumber` is blank on Till transactions; validate `BusinessShortCode` against `owner.shortcode`.                                                                                                               |
| **`HIGH-06`** | Intl Payments / Stripe 100× Overcharge & Dead Connect                         | `backend/server/services/payments.ts:78, 297-335, 361-434, 1393-1398, 1446-1447`, `frontend/src/components/LandlordSubscriptionPay.tsx:24-38`                                                                                                                            | (1) `STRIPE_CURRENCY` has zero FX conversion — setting `usd` charges `KES 10,000` as **`USD $10,000.00`** (~130× overcharge), and `amountInMinorUnits` unconditionally multiplies by `100` (100× overcharge on zero-decimal currencies `UGX`, `RWF`, `JPY`). (2) `createStripeCheckout` requires `landlord.stripeAccountId`, but **no Stripe Connect onboarding route exists** (dead code). (3) `LandlordSubscriptionPay.tsx` hardcodes `paymentMethod: 'pesapal'`, making Stripe unreachable in UI. (4) `fulfillStripeCheckout` skips `amount_total`/`currency` verification and ignores `charge.refunded`, `charge.dispute.created`, and `async_payment_failed`.                                                                                                       | Implement ISO-4217 currency-aware minor-unit map + per-entity currency; verify `session.amount_total` & `session.currency`; handle refund/dispute/async-failure webhooks; expose Stripe option in `LandlordSubscriptionPay.tsx` and build Stripe Connect onboarding (or disable non-Connect Stripe rent cleanly).                             |
| **`HIGH-07`** | Ledger / Revenue Spike & CSV Double-Credit                                    | `backend/server/routes/billing.ts:323-352`, `routes/payments.ts:199-207`, `routes/agency.ts:259`, `services/payments.ts:238`, `services/paybill.ts:197-226`                                                                                                              | (1) `POST /landlord/rent-payments/:id/record-payment` **discards `result.credit`** on overpayment (losing extra funds despite dialog copy at `InvoiceActionsDialog.tsx:89`). (2) Manual M-Pesa confirmations write `paymentProvider: 'manual'` and no `paybill_transactions` row → rendered as `"by Cash"` and **double-credited** if M-Pesa CSV is imported later. (3) Historical statement imports ignore `transTime` and stamp `paidAt = new Date()`, dumping months of historical receipts into **this month's** chart. (4) Credits beyond 3 months remain stranded forever in `paybill_transactions.creditAmount`.                                                                                                                                                  | Persist a `tenant_credits` balance table applied automatically by `rentInvoiceSync`; record manual M-Pesa refs in `paybill_transactions` and keep actual `method` (`mpesa`/`bank`/`cash`); pass `receivedAt: transTime` into `markRentPaid` and `applyReceivedPayment`.                                                                       |
| **`HIGH-08`** | Data Integrity / Silent Revenue Truncation                                    | `backend/server/routes/admin.ts:1061-1104`                                                                                                                                                                                                                               | `GET /admin/superadmin/revenue` fetches `.from(landlordSubscriptionPayments).limit(500)` (including abandoned `pending`/`rejected` rows!) and sums `totalRevenueKes`, `thisMonthKes`, and per-user totals in JS. Once total checkout attempts exceed 500, **Superadmin permanently loses historical earnings**.                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Compute `summary` and per-user confirmed totals using SQL `SUM(...) FILTER (WHERE status = 'confirmed')` aggregations; paginate the receipts table server-side.                                                                                                                                                                               |
| **`HIGH-09`** | Data Integrity / `+2249900%` & 5-Way Dashboard Math Drift                     | `frontend/src/components/admin/AdminOverview.tsx:155-157, 252-263`, `landlord/OverviewTab.tsx:39-72`, `landlord/PropertiesTab.tsx:73, 165, 190`, `landlord/UnitRentBoard.tsx:134-146, 254-259`, `backend/server/routes/admin.ts:123, 544-566`, `routes/reports.ts:78-79` | **Confirmed live via Playwright:** (1) `AdminOverview` renders uncapped `+2249900%` when `collectedLastMonth = 1` and `collectedThisMonth = 22,500`. (2) Same landlord shows `Collected: KES 0` / `Late: KES 25,500` on Overview KPI vs `Collected: KES 12,750 of KES 50,000` / `Overdue: KES 12,750` on `UnitRentBoard` directly below. (3) `PropertiesTab` counts `booked` BnB as **vacant** on building cards (`2 occupied · 2 vacant`) while Overview counts it **occupied** (`3 of 4`). (4) `admin.ts:545` uses Postgres **UTC** instead of Nairobi time and ignores `amountPaid`; `/admin/dashboard` truncates at `.limit(200)`. (5) `reports.ts:78` includes future pre-issued `pending` invoices in `"Arrears today"`.                                           | Unify financial & occupancy math into one shared selector/SQL view using `invoiceBalance(p)`, Nairobi/platform timezone, excluding `depositPortion` from rent and `current` future bills from arrears; separate `rented` / `booked` / `vacant`; cap/suppress MoM % when `collectedLastMonth < 1000`.                                          |
| **`HIGH-10`** | Data Integrity / Cross-Landlord Account Deletion & Broken Landlord/Agency Ops | `backend/server/routes/users.ts:175-185, 427-434`, `adminHandlers.ts:287-356`, `routes/landlord.ts:533, 593, 624, 1298, 1321, 1407, 1461, 1511, 1551`                                                                                                                    | (1) Agency `DELETE /users/:uid` deletes the shared `authUser` across **all unrelated landlords**. (2) Standard Landlords get `403` on `DELETE /users/:uid` and `404` viewing their own tenants' private receipts (`/files/*`). (3) Agency Admins hit `403`/`404`/silent no-ops across 9 operational routes for managed landlords (caretaker reports, caretaker assignments, invite resend/cancel, Paybill ignore, rent sync, tenant unassign/delete, expenses misattributed to `agency.uid`).                                                                                                                                                                                                                                                                            | Scope deletion to tenancy unlinking when a user belongs to other landlords; authorize landlord/agency on `/files/*` via tenancy/expense reference; add `isAgencyManagerOfLandlord` to all managed-landlord operational routes and write `property.landlordId` on expenses.                                                                    |
| **`HIGH-11`** | Functional / Phone Formatting & Mixed BnB Corruption                          | `backend/server/provisionPolicy.ts:10`, `routes/invites.ts:29`, `services/firebaseAuth.ts:85`, `routes/landlord.ts:943-1067`, `routes/hunter.ts:51-136`, `frontend/src/components/SettingsPage.tsx:79`                                                                   | (1) Invite modal placeholder shows `+254 7xx xxx xxx` (`dialogs.tsx:376`), yet `phoneSchema` (`/^\+?\d+$/`) rejects spaces/dashes/parens → **400 error** for Kenyan & international phones (`+1 (555)...`, `+44-20-...`). (2) `services/firebaseAuth.ts:85` turns 9-digit Kenyan `712345678` into `+712345678` (Russia!). (3) Assigning a monthly tenant to a `bnb` unit creates an active monthly lease at the nightly rate with zero invoices ever generated. (4) `POST /hunter/bookings` has no confirm/cancel/expiry endpoints and no lock — allowing permanent 365-night DoS date blocks.                                                                                                                                                                           | Strip `[\s\-().]` before E.164 normalization across all endpoints; reject `property.type === 'bnb'` on `/landlord/tenants/assign` (and block type-switching occupied/booked units); add booking confirm/cancel/auto-expiry workflow with locking.                                                                                             |
| **`HIGH-12`** | Shell & Mobile UX Blockers                                                    | `frontend/src/components/ImpersonationBanner.tsx:20`, `App.tsx:918-922, 1038-1555`, `HunterDashboard.tsx:375-404`, `TenantDashboard.tsx:760, 774-798, 844-863`, `AdminDashboard.tsx:1042, 1533, 2682`, `SettingsPage.tsx:698`                                            | (1) Fixed `ImpersonationBanner` overlaps the top ~48px of Sidebar/Admin header (no `padding-top`). (2) `Navbar` is unmounted, so mobile (`<640px`) has **no `AccountMenu`** (`View as` unreachable; **House Hunters have zero Settings or Sign Out buttons anywhere**). (3) Tenant `Payments` tab `"Pay"` renders checkout **off-screen below the list**, and `Repairs` tab **never shows `resolutionNotes`** (`hasResolutionNote: false` proven live). (4) `SettingsPage.tsx:698` forcibly resets `rentOnlineCheckoutEnabled: false` on save, killing online card checkout. (5) Admin Users `"Export CSV"` exports **0 rows** if nothing checked; Activity Log `log.userEmail.charAt(0)` crashes if null; `AdminDashboard` `pb-12` clips content under 60px mobile nav. | Add spacer/padding for `ImpersonationBanner`; mount compact mobile top bar with `AccountMenu` + unread dots; move Tenant Payments `Pay` flow into `<Dialog>` & display `resolutionNotes`; add online checkout toggle in Settings; fix `AdminDashboard` `pb-24 sm:pb-12`, null-guard `userEmail`, and default CSV export to all filtered rows. |

---

### C. Medium-Severity (`P2`) Findings Summary (Verified on Disk)

1. **25+ Endpoints Missing UUID Path/Query Validation (`22P02` → HTTP 500):** Only 2 routes (`admin.ts:851, 1550`) validate UUIDs; invalid IDs in `req.params.*`, `req.query.platformId`, `req.query.userId`, or `X-Impersonate-User` throw unhandled Postgres `22P02` 500s.
2. **Daraja `mpesaTimestamp()` Uses Host UTC Instead of EAT (`payments.ts:976-982`):** On Render/Vercel (UTC), timestamps are 3 hours behind Nairobi (`UTC+3`), risking Safaricom clock-skew rejections.
3. **STK Lockout Race, Sticky 2-Min Lockout on Cancel/Timeout & No `stkpushquery` (`payments.ts:1009-1100, 1250-1266`):** `stkInitiatedAt` is written _after_ Safaricom responds and is never cleared on `ResultCode: 1032` (user cancel) or `1037` (timeout); dropped callbacks leave `payment_attempts` stuck `'pending'` forever.
4. **Delayed PesaPal Failed IPN Clobbers Paid Invoice (`payments.ts:790-808`):** `else if (rejected)` lacks `rentPayment.status !== 'paid'` guard; error callback redirects to `/?pesapal_payment=processing` which `App.tsx:491-555` ignores.
5. **Subscription Upgrade Return-URL Polling Short-Circuits (`App.tsx:514`):** Already-active landlords upgrading plans pass `status === 'active' && expiresAt` on poll #1, dismissing before IPN updates the plan/expiry.
6. **SMS Opt-Out Ignored on Full Rent Receipts (`payments.ts:114` → `notify.ts:257`):** `fetchPaymentContext` omits `smsNotificationsEnabled`, so `!== false` always evaluates `true`.
7. **Case-Sensitive `rentPayments.tenantId` Lookup (`routes/tenant.ts:38-39, 100`):** Mixed-case legacy emails vanish from Tenant Dashboard.
8. **Frontend Ignores Superadmin Custom/Edited Plan Limits (`LandlordDashboard.tsx:125`, `Sidebar.tsx:65`, `shared/landlordSubscription.ts:277-322`):** Calls `getSubscriptionFeatures(profile)` without passing live `plans`, falling back to hardcoded defaults (and granting custom plan slugs `unlimited` units/buildings in UI!).
9. **Caretaker Phone Signup Drops `propertyIds` (`firebaseAuth.ts:183-251`):** Invited caretakers signing up via Phone OTP never load `inviteProfile.propertyIds`, granting unrestricted access to all landlord buildings instead of assigned units.
10. **Subscription Activation Overwrites Caretaker Rows (`landlordSubscriptionHandlers.ts:172-178`):** `WHERE managedByAdminId = landlordId` lacks `AND role = 'landlord'`, stamping landlord subscription fields onto caretakers.
11. **`POST /admin/platforms` Never Sends Owner Invite Email (`admin.ts:750-780`):** Inserts an `invitations` row directly without calling `createAndSendInvite(...)`.
12. **Late-Fee Evasion via Bogus `verifying` Submission & Deposit Penalty (`services/ledger.ts:228`, `shared/billing.ts:170-183`):** Submitting a fake M-Pesa code sets `status = 'verifying'` (skipping late fees indefinitely with **no Landlord "Reject" button** in UI); percent late fees on move-in invoices also penalize the refundable deposit.
13. **PDF Receipt Diverges from Email Receipt & Hides Line Items (`frontend/src/components/tenant/helpers.ts:169-225`):** Uses `providerReference`/UUID instead of `MB-RENT-*` and omits `lineItems` (water, garbage, penalties).
14. **`MPESA_CREDENTIALS_KEY` Falls Back to `BETTER_AUTH_SECRET` (`landlordMpesa.ts:80, 155-158`):** Rotating auth secret silently breaks all landlord Daraja decryption (`catch { return null }` with no Sentry alert).
15. **CSV Statement Import Breaks European/US Formats (`shared/ownerStatement.ts:133-148`):** `"850,00"` becomes `85000` (100× inflation); US `MM/DD/YYYY` produces invalid dates (`2026-15-04`).

---

## 3. Role-by-Role Test Matrix

### A. Six-Role Functional & Security Matrix

| Role                                                              | What Works (Verified)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Broken / High Friction                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Security & RBAC Gaps                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1. Tenant**                                                     | • Invite link acceptance with password & spaces in Kenyan phone (`InvitePage.tsx`).<br>• Clean Home hero `RentCard` showing exact balance, itemized charges, lease details, deposit badge, and copyable M-Pesa Paybill/Till/Bank details.<br>• Manual receipt submission sets `verifying` (never `paid`).<br>• PDF receipt download, maintenance ticket creation, and move-out statement card.<br>• Strict server-side ownership checks on maintenance creation (`tenant.ts:174`) and payment initiation (`payments.ts:100`). | • **Payments tab `Pay` button** renders checkout card off-screen below invoice list (`TenantDashboard.tsx:760, 774`).<br>• **Repairs tab** hides caretaker/landlord `resolutionNotes` (`hasResolutionNote: false` verified live) and lacks photo upload.<br>• Cannot submit partial-payment amounts in manual pay dialogs.<br>• Online card/Stripe checkout silently disabled when landlord saves Settings (`SettingsPage.tsx:698`).<br>• Case-sensitive `rentPayments.tenantId` query (`tenant.ts:39`).<br>• PDF receipt ignores `lineItems` and receipt # mismatches email.<br>• International phones fail invite acceptance with hyphens/parens and drop SMS reminders silently.                                                                                                                                                                   | • **HIGH (`HIGH-01`):** Missing role guard on `/landlord/*` lets Tenants call `POST /landlord/statement-import` (poisoning global M-Pesa `transId` across all landlords!), write orphan `expenses`, and call `POST /landlord/subscription/checkout` to overwrite their own `role` to `'landlord'`/`'admin'`.<br>• **MEDIUM:** `POST /tenant/maintenance-requests` does not enforce landlord's `maintenanceHub` plan gate server-side.<br>• **MEDIUM:** Submitting fake M-Pesa receipt (`verifying`) permanently evades automated late fees.                                                                                                                                                                                                   |
| **2. Landlord / Property Owner**                                  | • Creating buildings, single units, and bulk units with live DB plan-limit enforcement (`landlord.ts:653, 745`).<br>• Tenant assignment with deposit/prepaid rent, automated monthly invoice sync, move-out settlement with itemized deductions, and deposit refund tracking.<br>• AES-256-GCM encrypted Daraja vault (HKDF + `landlordId` AAD + RLS revoked).<br>• Atomic `markRentPaid`, CSV formula-injection neutralization, unit-delete protection, and 1-tap rent reminders.                                            | • **Overview contradicts itself on screen** (`KES 0` vs `KES 12,750`; `Late KES 25,500` vs `KES 12,750`; `UnitRentBoard` duplicated by `Who needs to pay`).<br>• **Inviting tenant/caretaker with formatted phone** (`+254 7xx xxx xxx` per placeholder!) returns **`400`**. <br>• **No "Reject" button** for fake `verifying` M-Pesa receipts.<br>• **Cannot view tenant-uploaded private receipts** (`/files/*` returns `404`).<br>• **Cannot delete users** (`DELETE /users/:uid` returns `403`).<br>• **No `resolutionNotes` input** on MaintenanceTab; no confirm/cancel endpoints for BnB bookings; `booked` units counted as vacant on building cards; `record-payment` drops overpayment credit; Free-plan mobile drawer Maintenance link silently bounces to Home; Overview says `"no buildings"` on Free plan despite 1-building allowance. | • **CRITICAL (`CRIT-02`):** Global `MPESA_CALLBACK_SECRET` exposed via landlord's own Daraja callback logs → can forge free subscriptions or other landlords' rent.<br>• **CRITICAL (`CRIT-04`):** Can pass foreign `propertyIds` in caretaker invite → accomplice gains access to Landlord B's entire building via Google OAuth.<br>• **CRITICAL (`CRIT-05`):** Can assign another landlord's unmatched Paybill transaction to own tenant when `DATABASE_RLS=false`.<br>• **CRITICAL (`CRIT-07`/`08`):** Concurrent partial payments corrupt status/drop cash; unassign/move-out hard-deletes partially paid invoices.<br>• **HIGH (`HIGH-02`):** Unit managers can bypass rent-change prohibition via lease escalation & billing mutations. |
| **3. Property Manager / Caretaker** _(+ Unit Manager / Co-Owner)_ | • Caretaker blocked from `/landlord/*` routes (except `/landlord/meter-readings`) by `middleware.ts:193` and from marking rent paid / sending rent reminders (`payments.ts:145`, `notificationHandlers.ts:62`).<br>• Assigned-building scoping enforced on `PATCH /caretaker/maintenance-requests/:id` and `POST /caretaker/reports`.<br>• Clean mobile Overview & camera-enabled incident reporting (`CaretakerDashboard.tsx`).<br>• Co-owners blocked from building deletes and payout/Daraja settings.                     | • **6-item mobile bottom nav** crammed into 390px (`navTabCount: 6`).<br>• **Meter readings** renders a `640px` horizontal-scroll table showing raw tenant emails (`tenantName={(ref) => ref}`) and an editable rate box despite read-only copy.<br>• Cannot save an update note on an `in-progress` repair without closing it.<br>• Overview `Respond` button jumps to Repairs tab without focusing the ticket; tenant phone is plain text (not `tel:`).<br>• **Unit Manager** unassign/delete silently no-ops (`200` updating 0 rows).                                                                                                                                                                                                                                                                                                              | • **CRITICAL (`CRIT-04`):** Caretaker invite accepted via Google OAuth trusts unvalidated `propertyIds` → cross-landlord building access.<br>• **MEDIUM:** Caretaker invite accepted via Phone OTP drops `propertyIds` → unrestricted access to all landlord buildings; Postgres RLS `app_is_caretaker_of` also lacks per-building filter.<br>• **HIGH (`HIGH-02`):** Unit Manager (`property_managers.role = 'manager'`) can double rent via `PATCH /landlord/leases/:id/terms` escalation, mutate recurring/one-off charges, change Paybill `accountRef`, and settle deposits.                                                                                                                                                              |
| **4. Agency / Multi-Portfolio Manager**                           | • `isAgencyAdmin` strictly checks active, unexpired paid `proplus` plan (`middleware.ts:100-105`); daily cron demotes expired agencies.<br>• Scoped `GET /admin/dashboard`, `GET /admin/overview`, `GET /admin/pending-invites`, `GET /landlord/owner-statements`, and `GET /landlord/owner-payouts` cleanly aggregate `[actor.id, ...managedLandlordIds]`.<br>• Management fee % and owner payout CRUD verify `isAgencyManagerOfLandlord`.                                                                                   | • **9 broken operational flows (`403`/`404`/no-op)** for managed landlords: caretaker reports update (`403`), caretaker assignment/removal (`403`), invite resend/cancel (`403`), Paybill ignore (`404`), rent invoice sync (misses managed landlords), tenant unassign/delete (silent no-op), user suspend (`403`), expenses attributed to `agency.uid` instead of `property.landlordId`, private receipts (`404`).<br>• **`Caretakers & reports` missing** from Agency desktop sidebar (`Sidebar.tsx:151`) and mobile menu (`App.tsx:1140`), and `View as` is hidden (`AccountMenu.tsx:86`).                                                                                                                                                                                                                                                        | • **CRITICAL (`CRIT-09`):** `ownerStatement.ts:55` charges agency management fee % on **refundable security deposits**.<br>• **HIGH (`HIGH-10`):** `DELETE /users/:uid` (`adminHandlers.ts:326`) runs in `withSystemAccess` and deletes a shared `authUser` across unrelated landlords.<br>• **CRITICAL (`CRIT-05`):** Shares Paybill `/assign` IDOR & race risk.                                                                                                                                                                                                                                                                                                                                                                             |
| **5. Admin** _(White-Label Platform Admin & Staff Admin)_         | • Strictly blocked from all `requireSuperAdmin` endpoints (plans, platforms, revenue, audit logs, impersonation, whitelabeling).<br>• Cannot create admins or suspend/delete/edit admins or superadmins.<br>• `platformMatches` prevents `null === null` cross-tenant matching (`authz.ts:46`).                                                                                                                                                                                                                               | • Clicking `Rent & payments`, `Tenants`, `Maintenance`, or `Notifications` unmounts `AdminDashboard` and mounts `LandlordDashboard` scoped ONLY to `actor.id` (showing empty/personal units instead of platform data!).<br>• **Staff Admin (`platformId: null`)** gets `403` on `PATCH /admin/users/:uid/role`, `DELETE /admin/buildings/:id`, and `404` on `/files/*`.<br>• Clicking `"View as -> Caretaker"` gets **`403`** (`caretaker.ts:72`).<br>• Admin Users `Export CSV` exports 0 rows if nothing checked; Pending Invites hides email on mobile and has no Cancel button; `Add property` fails on submit if `All platforms` selected.                                                                                                                                                                                                       | • **HIGH (`HIGH-03`):** White-label Platform Admin can reassign a property (plus unpaid invoices & active lease) to a landlord in a **foreign platform** (`landlord.ts:817`).<br>• **HIGH (`HIGH-03`):** Any `isAdmin` whose platform has `ownerEmail IS NULL` silently escalates to global `staff_admin` running `withSystemAccess` across all platforms, and `GET /admin/overview` leaks **global Superadmin `audit_logs`** (`admin.ts:524, 577`).                                                                                                                                                                                                                                                                                          |
| **6. Superadmin**                                                 | • Promotion from `SUPER_ADMIN_EMAILS` requires `emailVerified`.<br>• Superadmin accounts protected from suspension, deletion, role edits, impersonation, and whitelabeling.<br>• Multi-account filter (`?accountIds=`) strictly superadmin-only and fails closed (empty filter → empty result).<br>• Full governance UI for dynamic Plans, Whitelabeling (with live preview), Revenue funnel, and Audit logs.                                                                                                                 | • **Overview blocked by `SuperAdminAccountGate` on every login** (no `"All accounts"` button).<br>• **`+2249900%` uncapped MoM badge** & outlier-crushed 6-month chart.<br>• `Revenue & accounts` drops earnings after 500 checkout rows (`.limit(500)`).<br>• Two unsynced scope bars (`All platforms` vs `Account filter`); `AccountMenu` still says `"Super admin"` during `View as`; `ImpersonationBanner` overlaps header; `All platforms` stays pinned on global tabs.<br>• `POST /admin/platforms` never emails owner invite; `Activity log` (`657px`) & `Revenue` (`709px`) force horizontal scroll on mobile; `userEmail.charAt(0)` crash risk.                                                                                                                                                                                              | • **CRITICAL (`CRIT-06`):** `frontend/src/lib/api.ts:58-60` omits `X-Impersonate-User` on non-`GET` requests — bypassing backend read-only impersonation and silently mutating data (or Superadmin's own profile) with Superadmin privileges!<br>• **CRITICAL (`CRIT-03`):** Unverified `users.phone` lookup in `/api/auth/firebase-phone` allows Phone OTP takeover of a Superadmin account if `users.phone` is populated without a `firebase-phone` link.<br>• **MEDIUM:** 25+ endpoints lack UUID validation → unhandled 500s.                                                                                                                                                                                                             |

---

### B. Security & Isolation Verification Summary (IDOR, RBAC & UI Role Switching)

- **Does UI role switching (`activeView`) enforce backend authorization?** **Yes — server-side authorization never trusts `activeView`**; `requireAuth` always loads `req.profile` from Postgres. Non-admins also have `activeView` forcibly reset on session polling (`App.tsx:453`). However:
  1. Direct API calls to `/landlord/*` lack a role gate against `tenant`/`hunter` (`HIGH-01`).
  2. Platform Admins switching `View as → Caretaker` hit `403` on `/caretaker/dashboard` (`caretaker.ts:72`).
  3. Superadmin impersonation (`impersonatedProfile`) **fails its read-only guarantee** because `api.ts:58-60` drops `X-Impersonate-User` on non-`GET` calls (`CRIT-06`).
- **Phone & Email Formatting (Kenyan vs International):**
  - Invites (`provisionPolicy.ts:10`) reject **spaces/dashes/parens** (`/^\+?\d+$/`), breaking even the app's own `+254 7xx xxx xxx` placeholder and all international formats (`+1 (555)...`, `+44-20-...`).
  - Invite acceptance (`invites.ts:29`) and Settings (`SettingsPage.tsx:79`) reject hyphens/parentheses and numbers >16 chars with spaces.
  - Firebase phone backend (`services/firebaseAuth.ts:85`) turns 9-digit Kenyan `712345678` into `+712345678` (Russia!).
  - Outbound SMS (`services/sms.ts:13-25`) silently drops **100% of non-Kenyan numbers**.
- **Mixed Rental Types (Monthly Leases vs Nightly Short-Stays):**
  - `bookings` table has creation (`POST /hunter/bookings`) and read (`GET /landlord/dashboard`), **but zero confirm/reject/cancel/expiry endpoints and zero checkout flow** (public `ListingDialog.tsx:178` only sends email enquiries).
  - Unauthenticated-to-cancel `pending` bookings allow a **365-night permanent date-blocking DoS** (`hunter.ts:86-119`, no lock).
  - Assigning a monthly tenant to a `bnb` unit (`landlord.ts:943`) succeeds and creates a broken hybrid state (monthly lease using nightly rate, zero monthly invoices ever generated).

---

## 4. Payment & Ledger Audit Table

### A. Rail-by-Rail & Ledger Integrity Matrix

| Component / Payment Rail                  | Market           | Status                     | Key Findings & Exact Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------------------------- | ---------------- | -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **M-Pesa Daraja STK Push**                | Kenya            | **CRITICAL RISK**          | Callback secret fails closed (`helpers.ts:49`), **but global `MPESA_CALLBACK_SECRET` is leaked in landlord Daraja `CallBackURL`** (`payments.ts:1051` → `CRIT-02`). `mpesaTimestamp()` uses UTC instead of EAT (`976-982`); `normalizeSafaricomPhone` accepts invalid/international strings → `502` (`929-935`); 2-min lockout race & sticky lockout after cancel/timeout (`1009, 1250`); no `stkpushquery` recovery; `Math.ceil` triggers premature next-month invoice for KES 0.75 credit.                                                                                        |
| **M-Pesa Daraja C2B Paybill**             | Kenya            | **HIGH RISK**              | Per-landlord hashed token (`c2bTokenHash`) & `transId UNIQUE` idempotency work well. **Bugs:** Global `apiLimiter` (300/min) throttles `/hooks/c2b/` (`middleware.ts:274` → `HIGH-05`); `handleC2bValidation` ignores `:token` (`paybill.ts:264`); `handleC2bConfirmation` never checks `BusinessShortCode` (`280`); `paybillCandidates` misses `invitations.phone` (`118`); Paybill `/assign` has **cross-landlord IDOR + TOCTOU double-credit race** (`CRIT-05`).                                                                                                                 |
| **M-Pesa Buy Goods Till (C2B)**           | Kenya            | **BROKEN (0% Match)**      | `reconcilePaybillTransaction` matches **only** `billRefNumber`, never `msisdn` (`paybill.ts:146`). Buy Goods Till payments carry blank `BillRefNumber`, so **100% land unmatched** despite UI promises (`BillingSetup.tsx:145`).                                                                                                                                                                                                                                                                                                                                                    |
| **Landlord Daraja Credential Vault**      | Kenya            | **MOSTLY SOLID (Medium)**  | AES-256-GCM + per-field 12B IV + HKDF + `landlordId` AAD + RLS revoked (`landlordMpesa.ts:23-188`). **Gaps:** `MPESA_CREDENTIALS_KEY` falls back to `BETTER_AUTH_SECRET` (rotation silently disables all STK with zero Sentry alert, `80, 155`); save endpoint only tests OAuth, not `shortcode`/`passkey` (`users.ts:260`).                                                                                                                                                                                                                                                        |
| **PesaPal API 3.0 (IPN & Callback)**      | Kenya / Regional | **CRITICAL EXPLOIT**       | Re-queries PesaPal status API (good), **but prefers untrusted `OrderMerchantReference` over `status.merchant_reference` and skips subscription amount & currency checks** (`payments.ts:707-755` → `CRIT-01`: free KES 100k Pro Plus!). Delayed rejected IPN clobbers paid rent rows (`790-808`); error redirect `?pesapal_payment=processing` unhandled in `App.tsx`; hardcodes `country_code: 'KE'` (`627`); kill-switch works (`410`) but `SettingsPage.tsx:698` forcibly disables online checkout.                                                                              |
| **International Cards / Stripe**          | Global           | **BROKEN / HIGH RISK**     | Raw body + `constructEvent` signature check works (`app.ts:178`, `payments.ts:1374`). **Blockers:** `STRIPE_CURRENCY` has **zero FX conversion** (130× overcharge if `usd`) and **unconditional `×100` minor units** (100× overcharge on `UGX`/`RWF`/`JPY`); Stripe Connect rent has **no onboarding route** (dead code); `LandlordSubscriptionPay.tsx:24` hardcodes `'pesapal'` (Stripe unreachable in UI); `fulfillStripeCheckout` skips `amount_total`/`currency` verification and ignores refunds/disputes/async failures.                                                      |
| **Bank Transfers & CSV Statement Import** | Kenya / Global   | **KENYA-ONLY / HIGH RISK** | No IBAN, SWIFT/BIC, Sort Code, ACH Routing, SEPA, or account currency fields (`schema/app.ts:96-98`). CSV parser corrupts European `"850,00"` → `85000` (100×) and US `MM/DD/YYYY` dates (`ownerStatement.ts:133-148`). Historical imports stamp **`paidAt = new Date()`** (corrupting monthly charts), and manual M-Pesa confirmations get **double-credited** on subsequent CSV import (`HIGH-07`).                                                                                                                                                                               |
| **Multi-Currency & Localization**         | Global           | **NOT IMPLEMENTED**        | **0 `currency` columns** across DB schema (`subscriptionPlans` hardcodes `monthlyPriceKes` etc.); `KES`/`KSh` hardcoded in **51+ files** (even inconsistently mixing `KSh` and `KES` inside Kenya); `en-KE` in **30+ files**; `Africa/Nairobi` in 6 files; `countrycodes=ke` on geocoding; SMS Kenya-only.                                                                                                                                                                                                                                                                          |
| **Webhook Idempotency & Concurrency**     | Both             | **CRITICAL DEFECTS**       | Sequential duplicate webhooks are mostly idempotent (`transId UNIQUE`, `WHERE status <> 'paid'`), **but**: (1) Concurrent partial payments in `applyReceivedPayment` (`ledger.ts:72-124` → `CRIT-07`) corrupt `status` and drop funds via `least()`; (2) `/paybill-transactions/:id/assign` TOCTOU race double-credits (`CRIT-05`); (3) Concurrent subscription renewals overwrite instead of stacking periods (`landlordSubscriptionHandlers.ts:82-92`); (4) `record-payment` has no idempotency key; (5) `payment_attempts.status` stays `'pending'` forever on Stripe & PesaPal. |
| **Partial, Overpayments & Move-Out**      | Both             | **CRITICAL DEFECTS**       | (1) Unassign/move-out/delete-tenant **hard-deletes partially paid invoices** (`CRIT-08`). (2) Manual `record-payment` **discards overpayment credit** (`billing.ts:323-352`). (3) Paybill overpayment credits >3 months are stranded forever (`paybill.ts:197-226`). (4) No `'partial'` enum state (`app.ts:47`), causing UI badge drift across Overview, UnitRentBoard, PaymentsTab, and TenantDashboard.                                                                                                                                                                          |
| **PDF & Email Receipts**                  | Both             | **MEDIUM DRIFT**           | Email generates `MB-RENT-<id>` with clean HTML attachment; tenant PDF (`tenant/helpers.ts:169-225`) uses `providerReference`/UUID and **omits `lineItems`**. Manual M-Pesa/Bank confirmations get labeled `"by Cash"` (`PaymentsTab.tsx:49`).                                                                                                                                                                                                                                                                                                                                       |
| **Dashboard Math & Aggregation**          | Both             | **HIGH DIVERGENCE**        | **5 different formulas across 6 views** (detailed below), plus deposit-as-rent double counting + agency commission on deposits (`CRIT-09`), uncapped `+2249900%` MoM badge, and `SuperAdminRevenueView` `.limit(500)` truncation (`HIGH-08`).                                                                                                                                                                                                                                                                                                                                       |

---

### B. Exact Cross-View Formula Divergence (Verified in Code + Live Playwright DOM)

> **Live Playwright Proof on Identical Fixture** (4 units in `Kilimani Heights`: Unit A1 rented with `KES 25,500` overdue invoice **50% paid = `KES 12,750`**; Unit A2 rented with `KES 20,000` `verifying`; Unit B1 `bnb` **`booked`** at `KES 4,500/night`; Unit B2 residential **`available`**):
>
> - **Landlord Overview KPI (`OverviewTab.tsx`):** `Collected this month: KES 0 (0% of KES 45,500 due)` · `Late rent: KES 25,500` · `Occupied units: 3 of 4 (1 vacant)`
> - **`UnitRentBoard` (100px below on the same page):** `0 of 3 occupied units paid (26%)` · **`KES 12,750 of KES 50,000`** · **`Overdue: KES 12,750`** (wrongly added B1's `KES 4,500` nightly rate as monthly rent and labeled it `"Vacant unit · Pending"`!)
> - **`Rent & payments` (`PaymentsTab.tsx`):** `Received this month: KES 12,750` · `Still unpaid: KES 32,750` · `Overdue: KES 12,750`
> - **`Properties & units` (`PropertiesTab.tsx`):** Header says **`2 occupied · 1 vacant`** (`≠ 4`), filter chips say `All 4 · Occupied 2 · Vacant 1 · Booked 1`, and Kilimani Heights building card says **`4 units · 2 occupied · 2 vacant`**!

| Metric                   | Superadmin Overview (`routes/admin.ts:539-566`)                                                                                                | Landlord Overview (`OverviewTab.tsx:39-72`)                                                                                                                  | `UnitRentBoard` (`UnitRentBoard.tsx:134-260`)                                                                    | Rent & Payments (`PaymentsTab.tsx:68-125`)                                                                    | Properties & Units (`PropertiesTab.tsx:73, 165`)                                      | Reports (`routes/reports.ts:78-189`)                                                                               |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| **Collected this month** | `SUM(amount)` where `status='paid'` & `paidAt >= date_trunc('month', now())` (**Postgres UTC**, drops partial `amountPaid`, includes deposits) | `SUM(amount)` where `status='paid'` & `dueDate` in month (**local accrual**, drops partial `amountPaid`, contradicts its own 6-mo `paidAt` chart at line 64) | `SUM(paid)` across 1 picked invoice/unit (hides 2nd invoice in month; mixes BnB nightly rate into expected)      | Cash receipts in month (`paid` + `receipts[]`); double-counts refundable deposits alongside `"Deposits held"` | N/A                                                                                   | `SUM(amountPaid)` where `dueDate ∈ [from, to]` (Nairobi TZ, includes deposits)                                     |
| **Overdue / Late**       | `SUM(amount)` where `overdue` or `pending & dueDate < current_date` (**UTC**, ignores `amountPaid`)                                            | `SUM(amount)` where `isLate(p)` (**ignores `amountPaid`** → 50%-paid invoice shows 100% late!)                                                               | `SUM(amount - paid)` for `overdue` rows (hides older overdue if current month paid)                              | `SUM(invoiceBalance(p))` where `isLate(p)` (accurate balance, `daysLate()` off by ±1d outside UTC)            | N/A                                                                                   | `"Arrears today"` sums **ALL** `status !== 'paid'` **including future pre-issued `pending` invoices (`current`)**! |
| **Occupied vs Vacant**   | Groups all types by `status`; shows `total` & `available`                                                                                      | `occupied = status !== 'available'` (**includes `booked` BnB**)                                                                                              | `vacant = available && !tenantId && !chosen` (**counts `booked` BnB & recently-vacated paid units as occupied**) | N/A                                                                                                           | Header drops `booked`; Building cards count `booked` as **vacant** (`total - rented`) | Excludes `bnb`; `rented / nonBnbTotal`                                                                             |
| **Row Limits**           | Overview SQL is unbounded, **but `/admin/dashboard` caps at `.limit(200)`** (`admin.ts:123`)                                                   | Unbounded                                                                                                                                                    | Unbounded                                                                                                        | Unbounded                                                                                                     | Unbounded                                                                             | Unbounded                                                                                                          |

---

## 5. Inner-Page UI/UX Scorecard & Redesign Recommendations

### A. Summary Scorecard (All 15 Inner Pages + App Shell)

| #     | Inner Page                                                          | Primary File(s)                                                                                                                         |        Score | Primary Clutter / UX Failure Mode                                                                                                                                                                                                                                                                 |
| ----- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | -----------: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | **Superadmin Overview**                                             | `AdminDashboard.tsx`, `admin/AdminOverview.tsx`, `admin/SuperAdminAccountFilter.tsx`                                                    | **4.5 / 10** | Full-page account gate on every login; `+2249900%` uncapped badge; outlier-crushed 6-mo chart; 450px of mobile chrome before first KPI; dual unsynced scope bars.                                                                                                                                 |
| 2     | **Landlord Overview**                                               | `LandlordDashboard.tsx`, `landlord/OverviewTab.tsx`, `landlord/UnitRentBoard.tsx`                                                       | **6.0 / 10** | KPIs contradict `UnitRentBoard` directly below; triple duplication (`KPIs` + `UnitRentBoard` + `Who needs to pay`); `"Record payment"` only switches tabs; bulk remind nags `due-soon` tenants.                                                                                                   |
| 3     | **Properties & Units**                                              | `landlord/PropertiesTab.tsx`, `dialogs.tsx`, `AdminDashboard.tsx:1795-2451`                                                             | **6.5 / 10** | `booked` BnB counted as **vacant** on building cards; `BuildingDialog`/`BulkUnitsDialog` hardcode `"Monthly rent"` for BnB; Admin `Add property` fails after filling form if `All platforms` selected.                                                                                            |
| 4     | **Tenants**                                                         | `landlord/TenantsTab.tsx`, `dialogs.tsx`, `MoveOutSettlementDialog.tsx`                                                                 | **6.5 / 10** | `"Behind on rent"` filter has zero Remind/Record Payment buttons; `AssignDialog` cannot inline-invite; `Edit terms` buried as 12px inline link; deposit refunds buried below pagination.                                                                                                          |
| 5     | **Caretakers & Reports**                                            | `landlord/TeamTab.tsx`                                                                                                                  | **7.5 / 10** | Clean layout, but Free/Starter plan lacks UI gate on `TeamTab` (errors on submit); no `"Save reply"` without resolving; missing from Agency sidebar; row buttons lack `flex-wrap` at 375px.                                                                                                       |
| 6     | **Pending Invites**                                                 | `landlord/PendingInvitesTab.tsx`, `AdminDashboard.tsx:1676-1793`                                                                        | **6.5 / 10** | Admin version hides email on mobile and lacks Cancel/Revoke; Landlord version shows static `"Invite sent"` pill instead of 7-day expiry countdown and omits role badge (caretaker vs tenant).                                                                                                     |
| 7     | **Rent & Payments / Full Ledger**                                   | `landlord/PaymentsTab.tsx`, `UnitRentBoard.tsx`, `billing/*` (7 files)                                                                  | **5.5 / 10** | Severe vertical overload (6 sub-tabs + 6 KPIs + `UnitRentBoard` + `All rent invoices` + `Expenses` stacked); **no "Reject" button** for fake M-Pesa codes; 640px–860px wide tables on mobile; `BillingSetup` requires 1-by-1 row saves & references wrong Settings name (`Payouts`).              |
| 8     | **Maintenance**                                                     | `landlord/MaintenanceTab.tsx`                                                                                                           | **7.0 / 10** | Fast 1-click triage, but **landlords cannot add `resolutionNotes`** (only caretakers can); no `"Log repair expense"` shortcut; Free-plan upgrade card is dead code due to `LandlordDashboard.tsx:266` redirect.                                                                                   |
| 9     | **Notifications**                                                   | `landlord/NotificationsTab.tsx`                                                                                                         | **6.5 / 10** | Non-clickable dead-end list (cannot jump to referenced invoice/repair); `n.type` icon unused; no `Unread` filter; no mobile unread dot on bottom nav.                                                                                                                                             |
| 10    | **Revenue & Accounts**                                              | `admin/SuperAdminRevenueView.tsx`                                                                                                       | **5.5 / 10** | **14 filter pills** stacked above a `709px` wide horizontal-scroll table on 390px phones; entire 844px mobile fold filled before row #1; no bulk follow-up for stopped sign-ups; `All platforms` header falsely implies filtering.                                                                |
| 11    | **Plans & Pricing**                                                 | `admin/SuperAdminPlansView.tsx`                                                                                                         | **7.5 / 10** | Clear cards & clean mobile stacking, but hardcoded `KES` + Kenyan slang (`SQs`, `bedsitters`); uses native `window.confirm`; subscriber counts not clickable.                                                                                                                                     |
| 12    | **Platforms**                                                       | `AdminDashboard.tsx:2463-2600`, `SuperAdminWhitelabelDialog.tsx`                                                                        | **6.0 / 10** | Confusing split between global `"+ Add platform"` vs tab `"Whitelabel a client"`; **1-click `Suspend` has zero confirmation dialog**; rows omit user/unit counts & quick-copy `/p/{slug}` link.                                                                                                   |
| 13    | **Activity Log**                                                    | `AdminDashboard.tsx:2602-2736`                                                                                                          | **5.0 / 10** | Developer-dump UX (`SCREAMING_SNAKE_CASE`, `<pre>` JSON); `ACTION_COLORS` map defined but unused; **`657px` wide table** clips `ACTION` mid-word on 390px mobile; `userEmail.charAt(0)` null crash risk; Export CSV ignores search filter.                                                        |
| 14    | **Tenant Portal**                                                   | `TenantDashboard.tsx`, `tenant/PayRent.tsx`, `tenant/RepairDialog.tsx`                                                                  | **6.5 / 10** | Strong Home `RentCard`, **but Payments tab `Pay` opens off-screen below list**, Repairs lacks photo upload and hides `resolutionNotes`, no partial-amount input in direct pay dialogs, online card checkout hidden by Settings bug.                                                               |
| 15    | **Caretaker Workspace**                                             | `CaretakerDashboard.tsx`, `billing/MeterReadingsPanel.tsx`                                                                              | **6.0 / 10** | Clean mobile Home & photo reports, **but 6-item bottom nav** crammed into 390px, `Meters` `640px` table shows raw tenant emails, no `"Save note"` on `in-progress` repairs, plain-text tenant phone, `Respond` doesn't focus ticket.                                                              |
| **+** | **App Shell, Role-Switch, Mobile Parity, Settings, Users & Hunter** | `App.tsx`, `Sidebar.tsx`, `AccountMenu.tsx`, `CommandPalette.tsx`, `ImpersonationBanner.tsx`, `SettingsPage.tsx`, `HunterDashboard.tsx` | **4.5 / 10** | `ImpersonationBanner` overlaps header; `Navbar` unmounted → **no mobile `AccountMenu`/`View as`**, **mobile House Hunters have NO Settings or Sign Out anywhere**; `AdminDashboard` `pb-12` clips behind 60px nav; Admin Users `Export CSV` exports 0 rows if unchecked & hides suspended status. |

---

### B. Page-by-Page 5-Criteria Audit & Concrete Simplifications

#### 1. Superadmin Overview (`4.5 / 10`)

- **5-Second Test:** **Fails on login** — `SuperAdminAccountGate` (`SuperAdminAccountFilter.tsx:302`) blocks the entire screen with zero metrics until an account is picked, and lacks an `"All accounts"` preset.
- **Data Clarity vs Noise:** Live Playwright reproduced **`+2249900%`** (`AdminOverview.tsx:156-157`) alongside a 6-month chart where `Dec (KES 22,500)` flattens 5 earlier months to `5–12px` slivers with no Y-axis ticks and hover-only labels (`line 561`). Pending invites and overdue rent repeat across subtitle, KPI cards, red alert banner, and `Needs attention`.
- **Workflow Friction:** 2–3 clicks just to see Overview; `Add property` opens a form that fails on submit if `All platforms` is active (`AdminDashboard.tsx:630`).
- **Role Context:** Two independent scope bars (`All platforms` + `Account filter`) with unclear precedence; `+ Add platform` pinned globally on every tab.
- **Kenya/Intl & Mobile (`390×844`):** Live screenshot (`02-superadmin-overview-mobile.png`) proved **450px** (over half the viewport) is consumed by headers/scope bars before KPI #1; `pb-12` (`AdminDashboard.tsx:1042`) clips bottom cards behind the 60px mobile nav.
- **Concrete Simplification:** Default Superadmin Overview to **Platform-Wide Aggregate** (remove gate; make Account Filter a compact optional drill-down with `"All accounts"`). Hide MoM `%` when `collectedLastMonth < 1000` (show `"vs KES X"`), cap display at `>999%`, add `flex-wrap` on KPI value rows, add Y-axis ticks + tap-to-inspect labels on `TrendChart`, and merge platform + account scope into one compact bar.

#### 2. Landlord Overview (`6.0 / 10`)

- **5-Second Test:** Top 4 KPIs scan well, but scrolling reveals contradictory & repeated information (`UnitRentBoard` + `Who needs to pay`).
- **Data Clarity vs Noise:** Live screenshot (`05-landlord-overview-desktop.png`) confirmed **3 live contradictions** on one screen: KPI `KES 0` vs Board `KES 12,750`; KPI `KES 45,500 due` vs Board `KES 50,000` (polluted by `Studio B1` nightly rate); KPI `Late KES 25,500` vs Board `Overdue KES 12,750`.
- **Workflow Friction:** Chase 1 tenant = **1 click**. Bulk chase = **2 clicks** (but mixes `due-soon` with `overdue`, nagging on-time tenants). `"Record payment"` CTA (`OverviewTab.tsx:155`) only navigates tabs (3–5 clicks); `"Record cash"` (`231`) forces 100% cash settlement without partial/method picker.
- **Role Context:** Superadmin entering via `View as → Landlord` sees no workspace banner and `AccountMenu` still reads `"Super admin"`.
- **Kenya/Intl & Mobile:** Hardcoded `KES`, `"M-Pesa codes"`, and `/mo` on vacant BnB units (`UnitRentBoard.tsx:544`); 4 top quick-action buttons wrap heavily on 375px.
- **Concrete Simplification:** Remove the redundant `"Who needs to pay"` panel (already covered by `UnitRentBoard` sorted overdue-first); hide `UnitRentBoard`'s 4 summary tiles in `compact` mode; fix `OverviewTab` KPI math to use `amountPaid` & `invoiceBalance(p)`; exclude `bnb` units from monthly rent expectations; make `"Record payment"` open a quick modal; split bulk remind into `"Remind overdue (N)"` vs `"Remind due soon (N)"`.

#### 3. Properties & Units (`6.5 / 10`)

- **5-Second Test:** Landlord building-first cards scan quickly; Admin view stacks two separate tables (Properties + Buildings) with 3 add buttons.
- **Data Clarity vs Noise:** Live Playwright confirmed `Kilimani Heights` shows **`2 occupied · 2 vacant`** when 1 of 4 units is `booked` (`PropertiesTab.tsx:165, 190`), while header says `2 occupied · 1 vacant` (`line 73`). `BuildingDialog` (`dialogs.tsx:714`) & `BulkUnitsDialog` (`844`) hardcode `"Monthly rent"` even for `bnb`. Status pills use 3 shades of purple (`ui.tsx:82-98`) for Vacant, Occupied, and Paid.
- **Workflow Friction:** Add unit = 2 clicks (Admin fails if `All platforms`); Assign tenant = 3–4 clicks with dead-end if tenant isn't invited yet; Admin Property Inspector (`AdminDashboard.tsx:2740`) cannot assign a tenant.
- **Role Context:** Admin `Properties` ignores `SuperAdminAccountFilterBar`, diverging from `Overview`/`Tenants`.
- **Kenya/Intl & Mobile:** Nominatim geocoding locked to `countrycodes=ke` (`dialogs.tsx:524`); Admin Buildings table hides both address & unit count on `<640px` (`2388-2402`).
- **Concrete Simplification:** Fix `booked` counts (`occupied · booked · vacant`) everywhere; switch rent label dynamically to `"Nightly rate"` for `bnb`; allow inline `"Invite new tenant"` inside `AssignDialog`; prompt for platform inside Admin Add Property modal; use distinct semantic colors (Emerald = Paid/Occupied, Slate = Vacant, Amber = Booked/Due).

#### 4. Tenants (`6.5 / 10`)

- **5-Second Test:** Clear 5-col desktop table; mobile rows lack micro-labels (`Unit`, `Lease`, `Balance`).
- **Data Clarity vs Noise:** Overdue balances render in plain black (`TenantsTab.tsx:197`); `"Deposit refunds & recent move-outs"` (`215-264`) sits hidden below pagination.
- **Workflow Friction:** Filtering `"Behind on rent"` is a **dead end** (zero Remind or Record Payment actions on rows or `TenantMenu` → +3–4 clicks). `"Assign to a unit"` is hidden in the 3-dot menu even for unassigned tenants; `"Edit terms"` is a tiny 12px inline link (`170-178`).
- **Role Context:** Under multi-account Superadmin filter, `inviteTenant` (`LandlordDashboard.tsx:369`) silently attaches new tenants to `profile.uid` (Superadmin!).
- **Kenya/Intl & Mobile:** Hardcoded `KES`, `+254 7xx xxx xxx`, `Jane Wanjiru`; quick-Resend vanishes into 3-dot menu on mobile.
- **Concrete Simplification:** Add 1-tap `Remind` / `Record payment` on behind-on-rent rows; surface pending deposit refunds as a top banner/filter chip; inline `"Assign unit"` button for unassigned tenants; move `"Edit lease terms"` into `TenantMenu`.

#### 5. Caretakers & Reports (`7.5 / 10`)

- **5-Second Test:** Passes cleanly — top panel `Your caretakers`, bottom panel `Reports from caretakers` with status tabs and inline replies.
- **Data Clarity vs Noise:** Minor inconsistency (`REPORT_BADGE.resolved` is black while `MaintenanceTab` resolved is violet).
- **Workflow Friction:** Add caretaker = 2 clicks; Acknowledge/Resolve report = 1 click. Missing `"Save reply"` on already-acknowledged reports; Free/Starter landlords can fill the whole `"Add caretaker"` modal before hitting a backend plan error (`TeamTab` lacks `caretakerAccess` UI gate).
- **Role Context:** Completely omitted from Agency/Admin sidebar (`Sidebar.tsx:151`) and mobile menu (`App.tsx:1140`).
- **Kenya/Intl & Mobile:** Caretaker row action buttons (`TeamTab.tsx:228`) lack `flex-wrap` and crowd at 375px; Kenyan phone placeholder.
- **Concrete Simplification:** Gate `TeamTab` on `features.caretakerAccess` with upgrade prompt; expose `Caretakers & reports` in Agency sidebar; add `flex-wrap` on row actions and a `"Save reply"` button.

#### 6. Pending Invites (`6.5 / 10`)

- **5-Second Test:** Landlord view passes; Admin view fails on mobile (hides email, inviter, and platform) and fails first load for Superadmin (`SuperAdminAccountGate`).
- **Data Clarity vs Noise:** Landlord rows repeat a static `"Invite sent"` pill instead of showing the **7-day expiry countdown** (`PendingInvitesTab.tsx:150`) and omit the invitee's `role` badge (displaying `"Not assigned yet"` in Assigned Unit for pending caretakers!).
- **Workflow Friction:** Resend = 1 click; Cancel = 2 clicks (Landlord) vs **missing completely in Admin** (`AdminDashboard.tsx:1751`). Admin empty state has no `"Invite user"` CTA.
- **Role Context:** Duplicate Landlord vs Admin implementations with mismatched capabilities.
- **Kenya/Intl & Mobile:** Admin `hidden sm:table-cell` hides invitee email on `<640px` without showing it under the name.
- **Concrete Simplification:** Unify into one shared component showing `Expires in Xd` / `Expired`, role chip (`Tenant`/`Caretaker`/`Landlord`), Cancel button, mobile email subline, and direct `"Invite"` CTA in empty state.

#### 7. Rent & Payments / Full Ledger (`5.5 / 10`)

- **5-Second Test:** **Overwhelmed** — live mobile screenshot (`07-landlord-payments-mobile.png`) proved that 6 sub-tabs + 6 KPI cards + `UnitRentBoard` header push **every single invoice row completely below the 844px fold**.
- **Data Clarity vs Noise:** Stacks `UnitRentBoard` AND `All rent invoices` AND `Expenses` vertically on the `Invoices` sub-tab (duplicate open-invoice lists); `Deposits held (refundabl...` truncates on 390px; `Owner statements` sub-tab shows for solo non-agency landlords; `ReportsPanel` `"Biggest arrears"` is read-only.
- **Workflow Friction:** Record partial payment = 3 clicks (clean `InvoiceActionsDialog`); Confirm verifying code = 2 clicks, **but NO "Reject / Flag invalid code" button** (`PaymentsTab.tsx:304`, `UnitRentBoard.tsx:568`). `BillingSetup` requires clicking `Save` on every single unit row (20 units = 20 saves) and links verbally to `"Settings → Payouts"` (actual label: `"Rent collection"`, no clickable link).
- **Role Context:** Superadmin multi-account view hides `Billing setup`/`Charge`/`Import`, but leaves `Meter readings` and `Record payment` mutable without confirming target owner.
- **Kenya/Intl & Mobile:** `BillingSetup` (`min-w-[760px]`), `MeterReadingsPanel` (`min-w-[640px]`), and `OwnerStatementsPanel` (`min-w-[860px]`) force painful horizontal-scroll input editing on 375px–430px phones.
- **Concrete Simplification:** Toggle between `"Unit board"` and `"Invoice ledger"` instead of stacking both; trim default mobile KPI strip to 3 cards (`Received`, `Unpaid / Overdue`, `Expenses`); add `"Reject code"` next to `"Confirm paid"`; add `"Save all"` + `"Apply to building"` + clickable Settings link in `BillingSetup`; convert all 640px–860px billing tables to stacked mobile cards; hide `Owner statements` for solo landlords; rename `"Paybill inbox"` → `"Payment inbox"`.

#### 8. Maintenance (`7.0 / 10`)

- **5-Second Test:** Passes — urgent-first sort, defaults to `Open`, clear 1-click actions.
- **Data Clarity vs Noise:** Low clutter; photos unavailable (tenants can't attach them).
- **Workflow Friction:** Triage = 1 click. **Landlords cannot enter/edit `resolutionNotes`** (only caretakers can); no `"Log repair cost"` bridge to Expenses.
- **Role Context:** `LandlordDashboard.tsx:266` redirects Free-plan `maintenance` → `dashboard`, making `MaintenanceTab`'s upgrade prompt unreachable and breaking the mobile drawer link (`App.tsx:1396`).
- **Kenya/Intl & Mobile:** Stacks cleanly on 390px, locale-neutral.
- **Concrete Simplification:** Add inline `resolutionNotes` input + `"Log expense"` shortcut on `Mark fixed`; remove the silent redirect at `LandlordDashboard.tsx:266` (or hide mobile drawer link on Free plan).

#### 9. Notifications (`6.5 / 10`)

- **5-Second Test:** Passes for reading alerts, fails for actioning them.
- **Data Clarity vs Noise:** Unused `n.type` field (`types.ts:164`) — no category icons differentiating payments vs repairs vs enquiries.
- **Workflow Friction:** **Non-clickable rows** (cannot jump directly to the invoice or repair); no `Unread` filter or `"Clear read"`.
- **Role Context:** 3 separate duplicate implementations across Landlord, Caretaker, and Tenant with inconsistent delete/click-to-read behavior.
- **Kenya/Intl & Mobile:** Hardcoded `en-KE`; **zero unread badge dots** on mobile bottom nav/drawer (`App.tsx:1038-1555`).
- **Concrete Simplification:** Add category icons, `All / Unread` chips, click-through tab routing (`payment` → `finances`, `maintenance` → `maintenance`), mobile unread badges, and consolidate into one shared component.

#### 10. Revenue & Accounts — Superadmin (`5.5 / 10`)

- **5-Second Test:** Live mobile screenshot (`03-superadmin-revenue-mobile.png`) shows 5 KPI cards + 4 section tabs + Refresh filling the entire 844px fold before search, filters, or row #1 even appear.
- **Data Clarity vs Noise:** **14 filter pills** (4 sections + 4 origins + 6 roles) above a `709px` wide table; overlaps heavily with `AdminDashboard → Users` and `Pending invites`; KPI #4 (`18 self · 5 yours`) packs 5 numbers into one card.
- **Workflow Friction:** 1-click individual follow-up/remind is great, **but no bulk `"Follow up all"`** for stopped sign-ups or due renewals; cannot click a row to inspect/impersonate that user.
- **Role Context:** Global Superadmin view, yet sticky header leaves `All platforms` dropdown visible (`AdminDashboard.tsx:1060`).
- **Kenya/Intl & Mobile:** Hardcoded `KES`/`en-KE`; `709px` wide table requires horizontal scrolling on 390px (`wideTableCount: 1, maxTableScrollW: 709`).
- **Concrete Simplification:** Replace Origin + Role pill walls with two compact `<select>` controls beside Search; hide `All platforms` header on global tabs; add bulk follow-up and row click-through to user inspector; render mobile cards on `<640px`.

#### 11. Plans & Pricing — Superadmin (`7.5 / 10`)

- **5-Second Test:** Passes cleanly — 4 concise KPIs + scannable pricing cards with limits, capability chips, and active counts.
- **Data Clarity vs Noise:** Minor internal clutter (`ID: proplus · Order #40`, `line-through` badges).
- **Workflow Friction:** Edit plan = 2 clicks; Toggle active = 1 click. Uses native `window.confirm` (`line 250`); subscriber counts (`"N active"`) aren't clickable.
- **Role Context:** Global tab still displays irrelevant `All platforms` + `+ Add platform` header.
- **Kenya/Intl & Mobile:** Clean 1-col mobile stacking (zero overflow); hardcoded `KES` and Kenyan slang (`"1–2 SQs"`, `"bedsitters"` at `shared/landlordSubscription.ts:108, 148`).
- **Concrete Simplification:** Replace `window.confirm` with `ConfirmDialog`; link subscriber count to filtered Revenue accounts; generalize default descriptions (`"studios/units"`); hide global platform bar.

#### 12. Platforms — Superadmin (`6.0 / 10`)

- **5-Second Test:** Table shows logo/swatches/owner/status clearly, but lacks user/unit volume per platform.
- **Data Clarity vs Noise:** Split mental model between header `"+ Add platform"` (blank workspace) vs tab `"Whitelabel a client"` (existing landlord/PM).
- **Workflow Friction:** Whitelabel branding dialog (`SuperAdminWhitelabelDialog`) is genuinely great (live preview + curated fonts). **High-risk flaw:** `Suspend` button (`AdminDashboard.tsx:2570`) suspends a live agency platform in **1 tap with ZERO confirmation dialog**! Rows also lack `"Copy URL"` (`/p/{slug}`) and `"Filter by platform"`.
- **Role Context:** `+ Add platform` permanently clutters the sticky header across every unrelated admin tab.
- **Kenya/Intl & Mobile:** `"Kilimani Estates Ltd"` placeholder; mobile action buttons squeeze platform name at 375px.
- **Concrete Simplification:** Move `+ Add platform` inside Platforms tab alongside `"Whitelabel existing client"`; add confirmation dialog on `Suspend`; display user/unit counts + `"Copy link"` + `"View workspace"` per row.

#### 13. Activity Log — Superadmin (`5.0 / 10`)

- **5-Second Test:** Fails — reads like a raw database audit dump (`PAYMENT MARK PAID`, `<pre>` JSON).
- **Data Clarity vs Noise:** `ACTION_COLORS` (`AdminDashboard.tsx:151-168`) is defined and **never applied** (every pill is flat gray); raw `SCREAMING_SNAKE_CASE` ignores `AdminOverview`'s friendly labels; `log.userEmail.charAt(0)` (`2682`) crashes if null.
- **Workflow Friction:** No action-category or date-range filter; Export CSV ignores `auditSearch` filter.
- **Role Context:** Sticky header still shows irrelevant `All platforms` dropdown.
- **Kenya/Intl & Mobile:** Live screenshot (`04-superadmin-audit-mobile.png`) proved **`maxTableScrollW: 657px`** on a 390px phone — `ACTION` badges are literally sliced in half (`PAYMENT`, `RENT INV`), and `Resource` + `Metadata` are pushed completely offscreen.
- **Concrete Simplification:** Apply `ACTION_COLORS` + human labels (`ACTION_LABELS`); null-guard `userEmail`; add action-type & date filters + filtered CSV export; render stacked timeline cards on `<640px` with modal/popover metadata viewer.

#### 14. Tenant Portal — Home, Payments, Repairs, Notices (`6.5 / 10`)

- **5-Second Test:** **Home passes strongly** (`08-tenant-home-mobile.png` — instant overdue balance, due date, 1-tap `Pay via M-Pesa Paybill`, unit card, landlord card).
- **Data Clarity vs Noise:** Payments tab stacks 3 full-height KPI cards vertically on mobile; Repairs tab **omits `resolutionNotes`** (`hasResolutionNote: false` verified live); `MoveOutStatementCard` (`307`) uses `grid-cols-3` without mobile breakpoint.
- **Workflow Friction:**
  - Home Pay = 2–3 clicks (copyable Paybill/Till/Bank rows are excellent).
  - **Major UX Bug:** Clicking `Pay` on an invoice in the `Payments` tab (`TenantDashboard.tsx:760, 774-798`) renders the checkout box **off-screen below the invoice table** with no scroll or modal!
  - Repair reporting = 2–3 clicks, **missing camera/photo upload** (`RepairDialog.tsx`).
  - Direct pay dialogs cannot specify a partial payment amount.
- **Role Context:** Clean isolation; online card/Stripe checkout hidden by `SettingsPage.tsx:698`.
- **Kenya/Intl & Mobile:** Hardcoded `KES`, Safaricom regex (`PayRent.tsx:29`), `"Pesalink / RTGS"`; `pb-20` tight on iOS notch devices; mobile `Notices` tab missing unread dot.
- **Concrete Simplification:** Render Payments tab `Pay` flow inside a `<Dialog>` modal; display `resolutionNotes` on Repairs tab; add `PhotoCaptureControl` to `RepairDialog`; add optional amount input to direct pay dialogs; fix `SettingsPage.tsx:698` so landlords can enable online card/Stripe checkout.

#### 15. Caretaker Workspace — Overview, Repairs, Reports, Meters (`6.0 / 10`)

- **5-Second Test:** **Home passes cleanly** (`09-caretaker-home-mobile.png` — 4 clear stat tiles, urgent repair card, landlord contact). **Meters fails on mobile** (640px horizontal-scroll table).
- **Data Clarity vs Noise:** `MeterReadingsPanel` receives `tenantName={(ref) => ref}` (`CaretakerDashboard.tsx:602`), exposing raw tenant emails, and renders an editable rate box contradicting its own subtitle (`"The landlord's rate is applied"`). Tenant phone is plain text (`435`), not a `tel:` link.
- **Workflow Friction:** File report with up to 6 camera photos = 2 clicks (great). **Friction:** Home `Respond` (`313`) doesn't focus the selected repair ticket; cannot save a progress note on an `in-progress` repair without closing it (`450-480`).
- **Role Context:** `CommandPalette` (`115-120`) and `SettingsPage` (`1456`) omit `meters`; Caretaker Notifications lacks delete/click-through.
- **Kenya/Intl & Mobile:** Live DOM check confirmed **`navTabCount: 6`** crammed into 390px bottom bar (`Home`, `Repairs`, `Reports`, `Meters`, `Alerts`, `Settings`) with no unread dot on `Alerts`; hardcoded `KES` & Kenyan placeholder (`"Borehole pump"`).
- **Concrete Simplification:** Reduce Caretaker bottom bar to 5 tabs (move `Settings` to top-right avatar/header); convert `MeterReadingsPanel` to stacked mobile cards showing tenant names & read-only landlord rate; add `"Save note"` on `in-progress` repairs; make tenant phone `tel:`; focus ticket on `Respond`.

#### + Shared App Shell, Role Context, Mobile Navigation, Settings, Admin Users & House Hunter (`4.5 / 10`)

- **Verified Shell Defects:**
  1. `ImpersonationBanner` (`fixed top-0`) physically overlaps the top ~48px of `Sidebar` and `AdminDashboard` sticky header (`index.css:345` missing `padding-top`).
  2. `Navbar.tsx` is never mounted in `App.tsx` → mobile (`<640px`) has **zero `AccountMenu`**: Superadmins/Admins cannot switch `View as` on phones, and **signed-in mobile House Hunters have NO Settings, NO Liked tab, and NO Sign Out button anywhere** (`HunterDashboard.tsx:375-404`).
  3. `AdminDashboard.tsx:1042` `pb-12` (48px) is shorter than `.mobile-bottom-nav` (60px + safe-area), clipping last rows/pagination.
  4. `AdminDashboard` Users tab (`1326-1674`): `"Export CSV"` exports **0 rows** when nothing checked; select-all checkbox compares page length (10) against all-pages selection; empty state ignores filtered 0-results (`users.length === 0`); **no Account Status column** (suspended users look identical to active ones).
  5. `SettingsPage.tsx:698` hardcodes `rentOnlineCheckoutEnabled: false`; section title `"Rent collection"` mismatches `BillingSetup.tsx:150` (`"Payouts"`); M-Pesa subtype `grid-cols-3` (`784`) wraps awkwardly at 375px.

---

## 6. Prioritized Execution Roadmap

### Sprint 1 — P0 Launch Blockers (Kenya Production Hardening · ~3–4 Days)

1. **Patch Payment Security Exploits (`CRIT-01`, `CRIT-02`):** Verify `status.merchant_reference`, `amount`, and `currency` on PesaPal subscriptions/rent; move landlord rent STK callbacks to per-landlord tokens and isolate subscription STK onto its own secret/endpoint.
2. **Patch Auth, IDOR & Impersonation Safety (`CRIT-03`, `CRIT-04`, `CRIT-05`, `CRIT-06`, `CRIT-10`):** Block implicit unverified `users.phone` login (especially admin/superadmin); validate `propertyIds` ownership on caretaker provision & Google OAuth; authorize `transaction.landlordId` + atomic claim on Paybill `/assign`; attach `X-Impersonate-User` and block mutations while impersonating + clear React Query cache; normalize path segments on `/api/files/*`.
3. **Fix Ledger Integrity & Financial Math (`CRIT-07`, `CRIT-08`, `CRIT-09`):** Wrap `applyReceivedPayment` & `reconcilePaybillTransaction` in `db.transaction()` with `FOR UPDATE`; stop hard-deleting partially paid invoices (`amountPaid > 0`) on move-out/unassign; exclude `depositPortion` from rent revenue & agency commission (`ownerStatement.ts:55`); add idempotency keys & tenant credit rollover.

### Sprint 2 — P1 RBAC, Operational Parity & At-a-Glance UX (~4–5 Days)

4. **Harden RBAC & Agency/Admin Parity (`HIGH-01`–`HIGH-04`, `HIGH-10`):** Add `requireLandlordOrAdmin` on `/landlord/*`; require `canAdministerProperty` on lease escalation/billing/deposit payouts; fix Platform Admin cross-platform reassignment & `staff_admin` RLS/audit leak; gate `CF-Connecting-IP`; fix the 9 broken Agency operational routes & Landlord private receipt access; validate path/query UUIDs across all routes.
5. **Fix Kenya Rail Edge Cases & Unified Dashboard Math (`HIGH-05`, `HIGH-07`–`HIGH-09`):** Exempt `/hooks/c2b/` from `apiLimiter`; add MSISDN auto-match for Buy Goods Tills; fix `mpesaTimestamp()` EAT & STK cancel lockout; aggregate `SuperAdminRevenueView` in SQL (remove `.limit(500)`); unify Overview / `UnitRentBoard` / `PaymentsTab` / `PropertiesTab` / `Reports` math; clamp `AdminOverview` MoM `%` badge (eliminating `+2249900%`) and fix `booked`-as-`vacant`.
6. **High-Impact UX & Mobile Ergonomics (`HIGH-11`, `HIGH-12`):** Remove `SuperAdminAccountGate` wall (default platform-wide + `"All accounts"`); fix `ImpersonationBanner` spacer, mobile `AccountMenu` (restoring Hunter Settings/Sign Out & Admin `View as`), `AdminDashboard` `pb-24`, Caretaker 5-tab nav; move Tenant `Pay` into `<Dialog>` & show `resolutionNotes` + repair photo upload; add Landlord `"Reject M-Pesa code"` & `resolutionNotes`; convert 640px–860px tables to mobile cards; strip phone separators in `phoneSchema`.

### Sprint 3 — P2 International & Multi-Currency Readiness (~1.5–2 Weeks)

7. **Multi-Currency Data & Formatting Layer:** Add ISO-4217 `currency`, `locale`, `timezone`, and `country` columns to `platforms`, `users`, `properties`, `rentPayments`, `leases`, `expenses`, `subscriptionPlans`; replace all 51+ hardcoded `KES`/`KSh` and 30+ `en-KE` calls with a single currency/locale formatter; remove `countrycodes=ke` on geocoding and Kenyan slang (`SQs`, `bedsitters`).
8. **International Payment & Banking Rails (`HIGH-06`):** Fix Stripe zero-decimal minor units & per-currency amounts; add `charge.refunded` / `dispute` / `async_payment_failed` handlers; expose Stripe in `LandlordSubscriptionPay.tsx`; implement Stripe Connect Express onboarding (and expose `rentOnlineCheckoutEnabled` toggle in Settings); add IBAN/SWIFT/ACH/Sort Code bank fields + locale-aware CSV import + international E.164 SMS delivery.
