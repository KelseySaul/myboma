import {PgDialect} from 'drizzle-orm/pg-core';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {test} from 'node:test';
import express from 'express';
import {staffChangesLease, staffRestriction} from '../server/staffAccess';

test('staff can resubmit unchanged fields but cannot change an existing lease via a unit edit', () => {
  const unit = {price: '20000.00', tenantId: 'tenant@example.org', status: 'rented'};
  assert.equal(staffChangesLease(unit, {...unit, price: 20000}), false);
  for (const patch of [{price: 0}, {tenantId: null}, {status: 'available'}]) {
    assert.equal(staffChangesLease(unit, patch), true);
  }
  assert.ok(staffRestriction('staff', 'PATCH', '/Landlord/Billing-Settings/'));
  assert.ok(staffRestriction('staff', 'POST', '/USERS/Provision/', {role: 'admin'}));
});

test('Express enforces owner and delegated permissions on each request', async t => {
  process.env.DATABASE_URL = 'postgresql://test:test@localhost/test';
  process.env.DATABASE_RLS = 'false';
  const {auth} = await import('../server/auth');
  const {rootDb, schema} = await import('../db/client');
  const {registerUserRoutes} = await import('../server/routes/users');
  const {registerCoManagerRoutes} = await import('../server/routes/coManagers');
  const {requireAuth} = await import('../server/http/middleware');
  const owner = '11111111-1111-4111-8111-111111111111';
  const member = '22222222-2222-4222-8222-222222222222';
  let actor = member;
  let grant = {access: 'full', canEditRentDestination: false};
  let revoked = false;
  const writes: unknown[] = [];
  const audits: any[] = [];
  t.mock.method(auth.api, 'getSession', async () => ({user: {id: actor}}));
  t.mock.method(rootDb.query.users, 'findFirst', async (query: any) => {
    const uid = new PgDialect().sqlToQuery(query.where).params[0];
    return {uid, role: 'landlord', email: uid + '@example.org', isSuperAdmin: uid === owner};
  });
  t.mock.method(rootDb.query.coManagers, 'findFirst', async () => revoked ? undefined : grant);
  t.mock.method(rootDb, 'update', (table: unknown) => ({
    set: (body: typeof grant) => ({
      where: () => {
        if (table === schema.users) return writes.push(body);
        grant = body;
        return {returning: () => [{...grant, id: member}]};
      },
    }),
  }));
  t.mock.method(rootDb, 'transaction', async (fn: Function) =>
    fn({insert: () => ({values: (row: unknown) => audits.push(row)})}));
  const app = express();
  app.use(express.json());
  registerUserRoutes(app);
  registerCoManagerRoutes(app);
  app.get('/portfolio', requireAuth, (req: any, res) => res.json(req.profile));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => { server.close(); });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const request = (path: string, body?: object) => fetch('http://127.0.0.1:' + address.port + path, {
    method: body ? 'PATCH' : 'GET',
    headers: {'Content-Type': 'application/json', ...(actor === member ? {'X-Act-As': owner} : {})},
    body: JSON.stringify(body),
  });
  const destination = {
    rentPayoutMethod: 'bank', bankName: 'Test', bankAccountName: 'Test', bankAccountNumber: '1234',
    cashPayoutNotes: null, mpesaAccountType: null, mpesaSettlementPhone: null,
    mpesaPaybillNumber: null, mpesaPaybillAccount: null, mpesaTillNumber: null,
  };
  const team = '/landlord/co-managers/' + member;
  const route = '/landlord/rent-destination';
  const allow = {access: 'full', canEditRentDestination: true};
  const portfolio = await (await request('/portfolio')).json();
  assert.equal(portfolio.uid, owner);
  assert.equal(portfolio.isSuperAdmin, false);
  assert.equal((await request(route, destination)).status, 403);
  assert.equal((await request(team, allow)).status, 403);
  actor = owner;
  assert.equal((await request(team, {...allow, access: 'staff'})).status, 400);
  assert.equal((await request(team, allow)).status, 200);
  actor = member;
  assert.equal((await request('/ME/', destination)).status, 403);
  assert.equal((await request('/landlord/co-managers')).status, 403);
  assert.equal((await request(route, {...destination, bankAccountNumber: ''})).status, 400);
  assert.equal((await request(route, {...destination, phone: '123'})).status, 400);
  assert.equal((await request(route, destination)).status, 200);
  assert.equal(audits.at(-1).userId, member);
  assert.equal(audits.at(-1).resourceId, owner);
  actor = owner;
  assert.equal((await request(team, {access: 'staff'})).status, 200);
  assert.equal(grant.canEditRentDestination, false);
  actor = member;
  assert.equal((await request(route, destination)).status, 403);
  revoked = true;
  assert.equal((await request('/portfolio')).status, 403);
  assert.deepEqual(writes, [destination]);
});
