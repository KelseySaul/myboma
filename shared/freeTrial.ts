import {billingToday} from './rentInvoices.ts';

/**
 * Free trials a super admin can give a new landlord or property manager: a paid plan that
 * costs nothing for a set number of months, then pauses the account until the owner picks a
 * plan. Unlike a complimentary account the owner can upgrade (pay) at any time.
 */

/** Durations offered in the super admin forms. */
export const FREE_TRIAL_MONTH_OPTIONS = [1, 2, 3, 6, 12] as const;
export const MAX_FREE_TRIAL_MONTHS = 24;

/** Nairobi is UTC+3 all year (no daylight saving). */
const NAIROBI_OFFSET_MS = 3 * 60 * 60 * 1000;

/**
 * When a trial of `months` started at `start` ends: midnight in Nairobi at the START of the
 * same calendar day `months` later (clamped to the month's last day). A one-month trial
 * accepted on 15 Dec gives full access through 14 Jan and pauses the account from 15 Jan.
 */
export const freeTrialEndsAt = (months: number, start = new Date()) => {
  const [year, month, day] = billingToday(start).split('-').map(Number);
  const monthIndex = month - 1 + months;
  const targetYear = year + Math.floor(monthIndex / 12);
  const targetMonth = ((monthIndex % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  return new Date(Date.UTC(targetYear, targetMonth, Math.min(day, lastDay)) - NAIROBI_OFFSET_MS);
};

export type TrialReminderMilestone = '7_days' | 'tomorrow' | 'ended';

/**
 * Which trial email the daily job (08:00 Nairobi) sends, by whole days until the trial's end
 * date: a week's notice, the day before the account pauses, and the day it pauses.
 */
export const classifyTrialReminderMilestone = (daysLeft: number): TrialReminderMilestone | null => {
  if (daysLeft === 7) return '7_days';
  if (daysLeft === 1) return 'tomorrow';
  if (daysLeft === 0) return 'ended';
  return null;
};

/** "1 month", "6 months" */
export const trialLengthLabel = (months: number) => `${months} ${months === 1 ? 'month' : 'months'}`;
