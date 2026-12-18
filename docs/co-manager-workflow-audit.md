# Co-manager workflow audit

## What changed

| Workflow | Finding | Expected behavior after the fix |
| --- | --- | --- |
| Invite a team member | The form defaulted to staff but the API and database defaulted to full. | An omitted access level means staff. Existing access levels are preserved. |
| Join a portfolio | Account age could substitute for mailbox verification. Automatic joining discarded the emailed token. | Verified accounts can join automatically. Other users need the link. Once joined, only the same member can use the remaining link. |
| Accept another invitation | The active portfolio header could block acceptance. | The signed-in person accepts the invitation in their own identity. |
| Edit a unit | A staff member could change rent and occupancy through the general edit form. | Staff can update ordinary details and use the tenant assignment workflow. Protected fields are omitted from the write even when resubmitted unchanged. |
| Manage owner settings | Route matching could differ between Express and the permission checks. The owner's platform privileges could also carry over. | Account, team, plan, branding and credential changes remain owner-only. Platform admin flags are removed from the delegated profile. |
| Change rent collection | The regular profile route already blocked co-managers. There was no separate owner grant. | Only an active full member with explicit permission can edit the rent destination. Staff downgrades clear the permission. |
| Resend at the team limit | Ten existing invitations or members blocked resending a pending invite. | The limit applies to new entries. |

## Owner controls

In Settings, open the team list. Select Full access for an active member and check **Allow changing where rent is paid**. Confirm the warning. Uncheck the box to revoke this permission. The server checks the current grant on each request. Refresh Settings to see updated controls in an already-open session.

Full access still includes operational powers such as editing lease terms, paying owners and deleting records. Choose Staff for routine work. Changing bank, cash or M-Pesa instructions does not grant access to Daraja credentials, online checkout settings or the owner's identity. These controls restrict edits. They do not guarantee that payment details are hidden from portfolio users.

## Verification and limits

Run `npm test` and `npm run lint`. For focused coverage run `node --import tsx --test backend/tests/co-manager-workflows.test.ts backend/tests/accounts-comanagers-demo.test.ts backend/tests/staff-access.test.ts`.

The workflow test runs Express with simulated authentication and database queries. It covers role switching, the grant, invalid updates, audit attribution, downgrade and revocation. Its portfolio endpoint is a test probe. It does not load actual landlord dashboard data. Other repository suites cover billing, leases, agency management, caretaker access, authentication, listings and subscription rules at varying levels.

Before rollout, use an isolated staging database with migration `backend/migrations/26-rent-destination.sql` or the equivalent startup schema update. The new permission defaults to false. Review existing full memberships, especially accounts linked before mailbox verification was required.

The following end-to-end checks remain unverified.

1. Give two landlords distinct properties. Invite a fresh user and an existing user. Verify switching and returning to a personal portfolio on web and mobile, including an expired or replaced invitation.
2. With database row-level security enabled, check that each dashboard shows only its intended properties, tenants, payments and reports. Remove a member while their session is open and confirm the next request denies access.
3. Grant and revoke rent collection permission. Verify the tenant's payment instructions and the member's audit identity with synthetic bank and M-Pesa data. Check agency-managed units where a separate rent recipient is configured.
4. Exercise actual email delivery, payment provider sandboxes, receipt generation, scheduled billing, mobile notifications and read-only support impersonation before treating those integrations as verified.
