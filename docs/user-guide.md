# Using MyBoma

This guide follows one rental from listing to move-out. Screen names are from the web app tested on 3 December 2026. The menu depends on your role, subscription and assigned properties.

## Start with the right account

| If you are… | Start here | What you should see |
| --- | --- | --- |
| A visitor or house hunter | Browse public listings. Sign in or create a hunter account to keep a shortlist. | Homes, commercial units and short stays |
| A landlord | Create a landlord account, choose a plan and enter your rent payout details. | Your portfolio, tenants and payments |
| A tenant | Open your landlord’s invitation, set your password and use the invited email. If you already have an account, sign in with that address and verify it. | Your home and rent once the landlord assigns the unit |
| A caretaker | Accept the invitation from your employer. | Repairs, field reports and meter readings for the assigned buildings |
| A unit manager or co-owner | Use the account the owner added to the unit. | The shared unit in the landlord workspace. A manager handles day-to-day work. A co-owner can also change the unit’s rent. |
| An agency or platform administrator | Sign in with your provisioned or eligible agency account. | Managed landlords or platform accounts and their portfolios |
| A super administrator | Sign in with the verified account configured for platform ownership. | Platform governance, plans, revenue and activity |

If a link has expired or the landlord canceled it, request a new invitation. If a unit is missing, have the landlord check the assigned email, building and unit number before creating another account.

## List a building and move in a tenant

1. Open **Properties & units** in the landlord workspace. Add the building and its address. Then add a unit with a unique unit number, type, location and rent. Select the available status for a vacancy you want people to find.
2. Open **Tenants** and invite the tenant using their own email. Check **Pending invites** to resend or cancel an unused invitation. The tenant chooses their password from the link.
3. Assign the unit to that email. Enter the deposit required, the amount already received and any months of rent paid in advance. Add the payment method and reference for money you actually received.
4. Open **Rent & payments → Invoices**. Review the amount, amount paid, deposit and due date. For example, KES 12,000 rent paid in advance plus a required KES 12,000 unpaid deposit leaves KES 12,000 outstanding on the KES 24,000 move-in invoice. The next month’s rent is separate.
5. Have the tenant open **Home** and **Rent & payments** to check the same unit and balance. Keep the lease and invoice history when the tenant leaves.

## Collect rent and reconcile it

| Task | Action | Check afterward |
| --- | --- | --- |
| Tenant pays manually | In **Rent & payments**, open the invoice and follow the landlord’s cash, bank, till or Paybill instructions. Where offered, submit the M-Pesa confirmation reference. | A submitted receipt waits for confirmation. Check the invoice again after the landlord confirms. |
| Landlord receives money | Select the invoice and record the actual amount, method and reference. Confirm a submitted receipt after matching it to money received. | A partial payment reduces the balance. A settled invoice shows paid. |
| Tenant pays online | Use the M-Pesa prompt or online checkout button available on the invoice. Follow the payment provider’s instructions. | Look for the confirmed invoice or receipt before making another payment. Provider availability depends on the account setup. |
| Set recurring charges | In **Billing setup** and the unit’s billing settings, set the account reference, recurring charges, water rate or late-fee terms. | Review the next invoice’s line items. |
| Enter meter readings | In **Meter readings**, select the unit and utility. On the first reading enter the previous and current values. | Check consumption, rate and the resulting charge on the tenant invoice. |
| Match a payment | Open **Paybill inbox**. Review unmatched receipts, select the correct unit and assign the receipt. For a statement import, review the source and references. | Check the matched transaction and invoice balance before posting anything manually. |
| Review the portfolio | Open **Reports** for arrears, collections and rent roll. Use the date filters and export the relevant CSV. | Check the landlord or account selection, reporting period and remaining balances. |

## Report and resolve a repair

The tenant opens **Repairs**, selects the unit, describes the problem and chooses a priority. The landlord opens **Maintenance** or the assigned caretaker opens **Repairs & issues**. Update the status, add resolution notes, then mark the repair resolved. The tenant can reopen their dashboard to read the status and notes.

Caretakers can also use **Reports to landlord** for inspections or incidents. Choose the building or unit, add the description and submit. Landlords review these under **Caretakers & reports**. Review building coverage when assigning or removing caretakers. An assignment to a unit covers its building, and the app treats an employer-linked caretaker with no unit assignments as covering the employer’s portfolio.

## Find a home or short stay

Browse **All listings**, **Homes**, **Commercial** or **Short stays**. Open a listing to check the location, price and availability. Use **Saved for later** or **Liked homes** to revisit it. Submit the enquiry form with your contact details to reach the advertiser. For a short-stay request, review the proposed dates and nightly price. A pending booking still needs confirmation. The API booking checks and the browser listing checks are identified separately in the test report.

## Manage an agency or platform

- **Agency.** Open **Landlords & users** to manage client landlords. In **Rent & payments → Owner statements**, choose the reporting period. Review opening balance, collections, fees, expenses and prior payouts. Record a payout after transferring funds and compare the closing balance to the statement.
- **Platform administrator.** Use **Users**, **Pending invites** and **Properties & buildings** for your platform. Review the target account and role before sending an invitation or changing its status.
- **Super administrator.** Use **Revenue & accounts**, **Plans & pricing**, **Platforms** and **Activity log**. Select the relevant account when viewing a portfolio. Support impersonation opens a read-only view. Exit that view before returning to administration.

## Move out and settle the deposit

Open the tenant in **Tenants**, choose the correct unit and start move-out. Review the held deposit, itemize deductions and add notes. Check the preview before confirming. The settlement records the amount refundable or owed and releases the unit. For a refund due later, mark it pending. After disbursing it, record the method and reference against the ended lease.

If deductions exceed the deposit, use the **move-out settlement statement** to see the outstanding amount. The tested version records it on the lease without generating a separate collectible rent invoice. An occupied unit or a unit with lease or payment history is retained when someone tries to delete it.

## Check a problem

| What you see | What to check |
| --- | --- |
| An invitation opens the wrong account | Sign out and sign in with the email that received the invitation. Ask the inviter to confirm the address. |
| A payment is still pending | Check the amount, unit reference and provider confirmation. For a manual receipt, ask the landlord to reconcile it. |
| A feature is missing | Check your role, the landlord’s active plan, and the building or account selected. |
| The app says changes are happening too quickly | Wait for the retry interval before submitting the action again. Check the current record first. |
| A deposit refund cannot be completed | Open the ended lease and check that it has a positive pending refund. |

The [test report](qa-report.md) lists the environments and integrations exercised.
