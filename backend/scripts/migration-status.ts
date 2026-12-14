/**
 * Read-only: reports which numbered migrations in backend/migrations look applied, by
 * probing one object each creates (there is no migrations table).
 *   npx tsx backend/scripts/migration-status.ts
 */
import '../env.ts';
import {Pool, neonConfig} from '@neondatabase/serverless';

neonConfig.webSocketConstructor = WebSocket;
const url = process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL / DIRECT_DATABASE_URL not set');

const column = (table: string, name: string) =>
  `select exists(select 1 from information_schema.columns where table_schema='public' and table_name='${table}' and column_name='${name}') ok`;
const table = (name: string) => `select to_regclass('public."${name}"') is not null ok`;
const index = (name: string) => `select exists(select 1 from pg_indexes where schemaname='public' and indexname='${name}') ok`;

const PROBES: Array<[string, string]> = [
  ['04-rent-routing-branding', column('users', 'rentRecipientId')],
  ['05-indexes-and-invoice-dedupe', index('rent_payments_one_per_month_uq')],
  ['08-row-level-security', `select exists(select 1 from pg_proc where proname='app_is_tenant_ref') ok`],
  ['10-pending-production', table('platform_memberships')],
  ['11-building-map-coordinates', column('buildings', 'latitude')],
  ['12-caretakers-and-indexes', table('caretaker_reports')],
  ['13-strict-rls-hardening', `select exists(select 1 from pg_proc where proname='app_is_caretaker_of') ok`],
  ['14-subscription-plans', table('subscription_plans')],
  ['15-account-lifecycle', column('users', 'onboardingTourVersion')],
  ['16-deposits-and-payouts', column('leases', 'depositRefundStatus')],
  ['17-billing-engine', table('paybill_transactions')],
  ['18-agency-commission-payouts', table('owner_payouts')],
  ['19-extra-units', column('users', 'extraUnits')],
  ['20-complimentary-comanagers-demo', table('co_managers')],
  ['21-paystack', `select exists(select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = 'landlord_sub_payment_channel' and e.enumlabel = 'paystack') ok`],
  ['22-listing-verification', column('properties', 'listingVerifiedAt')],
  ['waitlist-signups', table('waitlistSignups')],
  ['landlord-subscription', table('landlordSubscriptionPayments')],
];

const pool = new Pool({connectionString: url});
console.log(`Target: ${new URL(url).host}`);
try {
  for (const [name, probe] of PROBES) {
    const ok = (await pool.query(probe)).rows[0]?.ok;
    console.log(`${ok ? 'applied' : 'PENDING'}  ${name}`);
  }
} finally {
  await pool.end();
}
