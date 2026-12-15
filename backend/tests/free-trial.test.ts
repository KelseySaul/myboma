import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {classifyTrialReminderMilestone, freeTrialEndsAt} from '../../shared/freeTrial';
import {billingToday, daysUntilDueDate} from '../../shared/rentInvoices';
import {inviteTrialFields} from '../server/invitePolicy';
import {buildTrialReminderContent} from '../server/subscriptionReminderPolicy';

// 15 Dec 2026, 14:00 in Nairobi (11:00 UTC).
const ACCEPTED = new Date('2026-12-15T11:00:00Z');

describe('free trial end date', () => {
  it('ends at Nairobi midnight starting the same day N months later', () => {
    // Full access through 14 Jan; paused from 00:00 on 15 Jan (21:00 UTC on 14 Jan).
    assert.equal(freeTrialEndsAt(1, ACCEPTED).toISOString(), '2027-01-14T21:00:00.000Z');
    assert.equal(billingToday(freeTrialEndsAt(1, ACCEPTED)), '2027-01-15');
    assert.equal(billingToday(freeTrialEndsAt(2, ACCEPTED)), '2027-02-15');
    assert.equal(billingToday(freeTrialEndsAt(12, ACCEPTED)), '2027-12-15');
  });

  it('uses the Nairobi date, not the UTC date, at the start of the trial', () => {
    // 22:30 UTC on 31 Dec is already 1 Jan in Nairobi.
    assert.equal(billingToday(freeTrialEndsAt(1, new Date('2026-12-31T22:30:00Z'))), '2027-02-01');
  });

  it('clamps to the last day of a shorter month', () => {
    assert.equal(billingToday(freeTrialEndsAt(1, new Date('2027-01-31T09:00:00Z'))), '2027-02-28');
  });
});

describe('free trial reminders', () => {
  it('emails a week before, the day before the pause, and on the day it pauses', () => {
    const endIso = billingToday(freeTrialEndsAt(1, ACCEPTED)); // 2027-01-15
    const milestoneOn = (today: string) => classifyTrialReminderMilestone(daysUntilDueDate(endIso, today));
    assert.equal(milestoneOn('2027-01-08'), '7_days');
    assert.equal(milestoneOn('2027-01-14'), 'tomorrow');
    assert.equal(milestoneOn('2027-01-15'), 'ended');
    assert.equal(milestoneOn('2027-01-10'), null);
    assert.equal(milestoneOn('2027-01-16'), null);
  });

  it('writes a day-before email that names the date and an upgrade button', () => {
    const content = buildTrialReminderContent({
      displayName: 'Alice',
      accountType: 'landlord',
      planKey: 'pro:monthly',
      trialEndsAt: freeTrialEndsAt(1, ACCEPTED),
      milestone: 'tomorrow',
      portalUrl: 'https://myboma.org/x',
    });
    assert.equal(content.title, 'Your MyBoma free trial ends tomorrow');
    assert.match(content.message, /Friday, 15 January 2027/);
    assert.equal(content.template.button?.label, 'Choose a plan');
    assert.equal(content.template.button?.url, 'https://myboma.org/x');
  });

  it('keeps trial titles distinct from renewal reminders (de-duplication is by title)', () => {
    const titles = (['7_days', 'tomorrow', 'ended'] as const).map(
      (milestone) =>
        buildTrialReminderContent({displayName: 'A', accountType: 'landlord', planKey: 'pro:monthly', trialEndsAt: ACCEPTED, milestone}).title,
    );
    assert.equal(new Set(titles).size, 3);
    for (const title of titles) assert.match(title, /free trial/);
  });
});

describe('free trial invites', () => {
  it('starts the clock when the invite is accepted', () => {
    const fields = inviteTrialFields({trialMonths: 2}, ACCEPTED);
    assert.equal(billingToday(fields.subscriptionExpiresAt!), '2027-02-15');
    assert.equal(fields.trialEndsAt?.getTime(), fields.subscriptionExpiresAt?.getTime());
  });

  it('changes nothing for an invite without a trial', () => {
    assert.deepEqual(inviteTrialFields({complimentary: true}, ACCEPTED), {});
  });
});
