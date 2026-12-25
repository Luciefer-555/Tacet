/**
 * Company verification (Phase A step 7).
 *
 * A company must verify its email and be approved by an admin before it can
 * post a challenge or see any submission. The decision is one function, called from `requireAuth`, so
 * no route can forget it; and the status is re-read from the database on every
 * request, so a revocation takes effect on the next request rather than at the
 * next login.
 *
 * **Default deny.** A hiring manager with no recorded status counts as pending.
 * A company that was never reviewed has not been approved, and a missing field
 * is exactly that case — reading it as "approved" would turn every future bug
 * that drops the field into an open door.
 */

export const COMPANY_APPROVAL_STATUSES = ['pending', 'approved', 'rejected'] as const;
export type CompanyApprovalStatus = (typeof COMPANY_APPROVAL_STATUSES)[number];

interface ApprovalSubject {
  role?: string;
  companyApprovalStatus?: unknown;
  emailVerified?: unknown;
}

/** The subject's status, defaulting to pending for a hiring manager. */
export function companyApprovalOf(subject: ApprovalSubject): CompanyApprovalStatus {
  const value = subject?.companyApprovalStatus;
  if (typeof value === 'string' && (COMPANY_APPROVAL_STATUSES as readonly string[]).includes(value)) {
    return value as CompanyApprovalStatus;
  }
  return 'pending';
}

/**
 * Whether this subject may act as a company. Roles other than hiring manager
 * are not gated by this at all, so the function answers true for them rather
 * than forcing every caller to check the role first.
 */
export function isCompanyApproved(subject: ApprovalSubject): boolean {
  return companyApprovalRefusal(subject) === null;
}

export interface CompanyApprovalRefusal {
  status: 403;
  code: 'COMPANY_EMAIL_UNVERIFIED' | 'COMPANY_APPROVAL_PENDING' | 'COMPANY_APPROVAL_REJECTED';
  message: string;
}

/**
 * The refusal for an unapproved company, or null when there is nothing to
 * refuse. The message names only the account's own state: it says nothing about
 * what was asked for, so the same refusal answers a real submission id and a
 * guessed one.
 */
export function companyApprovalRefusal(subject: ApprovalSubject): CompanyApprovalRefusal | null {
  if (subject?.role !== 'hiring_manager') return null;

  const status = companyApprovalOf(subject);
  if (status === 'rejected') {
    return { status: 403, code: 'COMPANY_APPROVAL_REJECTED', message: 'This company account was not approved.' };
  }
  if (subject.emailVerified !== true) {
    return { status: 403, code: 'COMPANY_EMAIL_UNVERIFIED', message: 'Verify your work email before using this company account.' };
  }
  if (status !== 'approved') {
    return {
      status: 403,
      code: 'COMPANY_APPROVAL_PENDING',
      message: 'This company account is awaiting approval by an administrator.',
    };
  }
  return null;
}
