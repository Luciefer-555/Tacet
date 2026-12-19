import { z } from 'zod';

/**
 * Making the first production admin: the pure half of scripts/create-admin.mjs.
 *
 * There is no route for this and no default password. A person signs up the
 * normal way, sets their own password and verifies their email; an operator
 * with database access then names that email in ADMIN_EMAILS and runs the
 * script. Only an account that already proved it owns the address is promoted.
 */

export const SYSTEM_PROFILE_ID = 'tacet@system';

const emailSchema = z.string().email();

/** ADMIN_EMAILS: comma-separated. Missing, empty or malformed is an error, never "nobody". */
export function parseAdminEmails(raw: string | undefined): string[] {
  if (raw === undefined) throw new Error('ADMIN_EMAILS is required: a comma-separated list of emails to promote.');
  const emails = [...new Set(raw.split(',').map((part) => part.trim().toLowerCase()).filter(Boolean))];
  if (emails.length === 0) throw new Error('ADMIN_EMAILS is empty.');
  const invalid = emails.filter((email) => !emailSchema.safeParse(email).success);
  if (invalid.length > 0) throw new Error(`ADMIN_EMAILS has ${invalid.length} entry(ies) that are not email addresses.`);
  return emails;
}

export interface PromotionCandidate {
  email: string;
  role: string;
  emailVerified?: boolean;
  passwordHash?: string | null;
  profileId?: string;
}

export type PromotionPlan =
  | { action: 'promote' }
  | {
      action: 'skip';
      reason: 'not_listed' | 'already_admin' | 'email_unverified' | 'company_account' | 'no_password' | 'system_account';
    };

export function planAdminPromotion(user: PromotionCandidate, allowed: ReadonlySet<string>): PromotionPlan {
  if (!allowed.has(user.email.toLowerCase())) return { action: 'skip', reason: 'not_listed' };
  if (user.profileId === SYSTEM_PROFILE_ID) return { action: 'skip', reason: 'system_account' };
  if (user.role === 'admin') return { action: 'skip', reason: 'already_admin' };
  // A company account belongs to a hiring organisation, not to the people who run TACET.
  if (user.role === 'hiring_manager') return { action: 'skip', reason: 'company_account' };
  if (user.emailVerified !== true) return { action: 'skip', reason: 'email_unverified' };
  if (!user.passwordHash) return { action: 'skip', reason: 'no_password' };
  return { action: 'promote' };
}

/** For script output: enough to recognise an address, not enough to copy it. */
export function maskEmail(email: string): string {
  const at = email.indexOf('@');
  if (at <= 0) return '***';
  return `${email[0]}***${email.slice(at)}`;
}
