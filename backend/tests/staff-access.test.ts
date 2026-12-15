import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {staffRestriction} from '../server/staffAccess';

const blocked = (method: string, path: string, body?: unknown) => staffRestriction('staff', method, path, body) !== null;

describe('staff access', () => {
  it('never limits full access', () => {
    assert.equal(staffRestriction('full', 'DELETE', '/landlord/properties/1'), null);
    assert.equal(staffRestriction('full', 'POST', '/landlord/owner-payouts'), null);
  });

  it('allows reading everything', () => {
    for (const path of ['/landlord/owner-payouts', '/admin/agency/portfolio', '/landlord/billing-settings']) {
      assert.equal(blocked('GET', path), false, path);
    }
  });

  it('allows day-to-day work', () => {
    for (const [method, path] of [
      ['POST', '/landlord/properties'],
      ['PATCH', '/landlord/properties/abc'],
      ['POST', '/landlord/buildings'],
      ['POST', '/landlord/tenants/assign'],
      ['PATCH', '/landlord/tenants/a%40b.com'],
      ['POST', '/landlord/rent-payments/abc/record-payment'],
      ['POST', '/rent-payments/abc/mark-manual'],
      ['POST', '/landlord/paybill-transactions/abc/assign'],
      ['POST', '/landlord/expenses'],
      ['POST', '/landlord/meter-readings'],
      ['PATCH', '/landlord/maintenance-requests/abc'],
      ['PATCH', '/landlord/caretaker-reports/abc'],
      ['POST', '/notifications/remind-rent'],
      ['POST', '/uploads'],
    ] as const) {
      assert.equal(blocked(method, path), false, `${method} ${path}`);
    }
  });

  it('lets staff invite tenants but nobody else', () => {
    assert.equal(blocked('POST', '/users/provision', {role: 'tenant'}), false);
    assert.equal(blocked('POST', '/users/provision', {role: 'landlord'}), true);
    assert.equal(blocked('POST', '/users/provision', {role: 'caretaker'}), true);
    assert.equal(blocked('POST', '/users/provision', {role: 'admin'}), true);
    assert.equal(blocked('POST', '/users/provision'), true);
  });

  it('blocks deleting, money rules, payouts, lease terms and managing people', () => {
    for (const [method, path] of [
      ['DELETE', '/landlord/properties/abc'],
      ['DELETE', '/landlord/expenses'],
      ['PATCH', '/landlord/billing-settings'],
      ['PATCH', '/landlord/buildings/abc/billing'],
      ['PATCH', '/landlord/properties/abc/billing'],
      ['PATCH', '/landlord/buildings/abc/management-fee'],
      ['PATCH', '/landlord/managed-landlords/abc/management-fee'],
      ['POST', '/landlord/owner-payouts'],
      ['PATCH', '/landlord/owner-payouts/abc'],
      ['POST', '/landlord/paybill-matching/enable'],
      ['POST', '/landlord/statement-import'],
      ['PATCH', '/landlord/leases/abc/terms'],
      ['POST', '/landlord/leases/abc/deposit-refund'],
      ['POST', '/landlord/rent-payments/abc/charges'],
      ['POST', '/landlord/tenants/a%40b.com/move-out'],
      ['POST', '/landlord/tenants/a%40b.com/unassign'],
      ['PATCH', '/landlord/caretakers/abc/assignments'],
      ['PUT', '/landlord/properties/abc/managers'],
      ['PATCH', '/users/abc'],
      ['PATCH', '/users/abc/status'],
      ['PATCH', '/admin/agency/branding'],
    ] as const) {
      assert.equal(blocked(method, path), true, `${method} ${path}`);
    }
  });

  it('explains what is blocked and who can do it', () => {
    assert.match(staffRestriction('staff', 'POST', '/landlord/owner-payouts')!, /owner payouts.*account owner/);
  });
});
