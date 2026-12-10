/**
 * The pilot admits adults only.
 *
 * India's DPDP Act treats a child's data differently and requires verifiable
 * guardian consent, which this platform has no way to obtain. Rather than
 * collect a minor's data and hope, the pilot refuses anyone under eighteen.
 *
 * The date of birth is used to answer one question and is then thrown away.
 * What the account keeps is `adultVerifiedAt`: the moment the check passed.
 * Keeping the date itself would be collecting a precise identifier to answer a
 * yes-or-no question, which is exactly what the policy is against.
 */

import { z } from 'zod';

export const MINIMUM_AGE = 18;

/** A plain calendar date, YYYY-MM-DD. Not a timestamp, which carries a timezone and a clock. */
export const dateOfBirthSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter your date of birth as YYYY-MM-DD.')
  .refine((value) => {
    const [year, month, day] = value.split('-').map(Number);
    return month >= 1 && month <= 12 && day >= 1 && day <= 31 && year >= 1900;
  }, 'That is not a real date.');

function parseDate(value: unknown): Date | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Age in whole years on a given day.
 *
 * A birthday later in the year has not happened yet, so it does not count. The
 * eighteenth birthday itself does.
 */
export function ageOn(dateOfBirth: unknown, now: Date = new Date()): number | null {
  const born = parseDate(dateOfBirth);
  if (!born) return null;
  if (born.getTime() > now.getTime()) return null;

  let age = now.getUTCFullYear() - born.getUTCFullYear();
  const monthDelta = now.getUTCMonth() - born.getUTCMonth();
  if (monthDelta < 0 || (monthDelta === 0 && now.getUTCDate() < born.getUTCDate())) {
    age -= 1;
  }
  return age;
}

/** Whether this date of birth clears the minimum age. Anything unreadable is not an adult. */
export function isAdult(dateOfBirth: unknown, now: Date = new Date()): boolean {
  const age = ageOn(dateOfBirth, now);
  return age !== null && age >= MINIMUM_AGE;
}

export interface AgeRefusal {
  status: number;
  code: string;
  message: string;
}

/**
 * The refusal, or null for an adult.
 *
 * It states the rule and nothing about the person: not the date typed in, not
 * the age worked out. Whoever is at the keyboard may not be the person the
 * date describes, and a refusal that reports somebody's age is a refusal that
 * leaks it.
 */
export function ageGateRefusal(dateOfBirth: unknown, now: Date = new Date()): AgeRefusal | null {
  if (isAdult(dateOfBirth, now)) return null;
  return {
    status: 403,
    code: 'AGE_REQUIREMENT_NOT_MET',
    message:
      'You must be 18 or over to use TACET. If you believe this is a mistake, check the date you entered and try again, or contact your department.',
  };
}

/** The only thing an account keeps from the check: that it happened, and when. */
export function adultVerification(now: Date = new Date()): { adultVerifiedAt: Date } {
  return { adultVerifiedAt: new Date(now.getTime()) };
}
