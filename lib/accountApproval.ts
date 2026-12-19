import { z } from 'zod';

/**
 * Approving or rejecting a mentor or a company: the pure half. No database, no
 * network. `lib/accountApprovalStore.ts` applies these rules.
 *
 * A mentor with no recorded status is a legacy, approved mentor (lib/auth.ts).
 * A company with no recorded status has never been reviewed, so it is pending
 * (lib/companyApproval.ts, default deny). Both readings live here so the store
 * and the tests cannot disagree about them.
 */

export type ApprovalKind = 'mentor' | 'company';
export type ApprovalStatus = 'pending' | 'approved' | 'rejected';
export type ApprovalDecision = 'approve' | 'reject' | 'revoke';

export const APPROVAL_STATUSES: readonly ApprovalStatus[] = ['pending', 'approved', 'rejected'];
export const APPROVAL_REASON_MAX = 500;

/** The user field that holds each kind's status. */
export const APPROVAL_STATUS_FIELD = {
  mentor: 'mentorApprovalStatus',
  company: 'companyApprovalStatus',
} as const satisfies Record<ApprovalKind, string>;

/** The role a subject of each kind must have. */
export const APPROVAL_ROLE = {
  mentor: 'mentor',
  company: 'hiring_manager',
} as const satisfies Record<ApprovalKind, string>;

const reasonSchema = z.string().trim().max(APPROVAL_REASON_MAX, `A reason can be at most ${APPROVAL_REASON_MAX} characters.`);

/**
 * The request body for a decision. Strict, so a client cannot send a status,
 * an approver id or anything else the server decides. A rejection must say
 * why: the reason is emailed to the person rejected.
 */
export function approvalDecisionSchema(kind: ApprovalKind) {
  const decisions = kind === 'company' ? (['approve', 'reject', 'revoke'] as const) : (['approve', 'reject'] as const);
  return z
    .object({ decision: z.enum(decisions), reason: reasonSchema.optional() })
    .strict()
    .superRefine((value, ctx) => {
      if (value.decision === 'reject' && !value.reason) {
        ctx.addIssue({ code: 'custom', path: ['reason'], message: 'A rejection needs a reason; it is sent to the applicant.' });
      }
    });
}

export function targetApprovalStatus(decision: ApprovalDecision): ApprovalStatus {
  if (decision === 'approve') return 'approved';
  if (decision === 'reject') return 'rejected';
  return 'pending';
}

/** What a stored status means, including a missing one. */
export function effectiveApprovalStatus(kind: ApprovalKind, stored: unknown): ApprovalStatus {
  if (stored === undefined || stored === null) return kind === 'mentor' ? 'approved' : 'pending';
  return APPROVAL_STATUSES.includes(stored as ApprovalStatus) ? (stored as ApprovalStatus) : 'pending';
}

/**
 * The stored statuses a decision would actually change. Anything already at
 * the target is left alone, which is what makes a repeat approve a no-op: no
 * new approver, no new timestamp, no second email, no second audit record.
 */
export function statusesThatWouldChange(kind: ApprovalKind, target: ApprovalStatus) {
  return {
    statuses: APPROVAL_STATUSES.filter((status) => status !== target),
    includeMissing: effectiveApprovalStatus(kind, undefined) !== target,
  };
}

export interface ApprovalEmailInput {
  kind: ApprovalKind;
  decision: ApprovalDecision;
  reason?: string;
  appBaseUrl: string;
}

/** The email the decision sends. Plain text, through lib/email.ts. */
export function approvalEmail({ kind, decision, reason, appBaseUrl }: ApprovalEmailInput): { subject: string; body: string } {
  const account = kind === 'mentor' ? 'mentor account' : 'company account';
  const login = `${appBaseUrl}/login`;
  if (decision === 'approve') {
    return {
      subject: `Your Tacet ${account} is approved`,
      body: `Your Tacet ${account} has been approved. You can now sign in and create challenges:\n\n${login}`,
    };
  }
  if (decision === 'reject') {
    return {
      subject: `Your Tacet ${account} was not approved`,
      body: `Your Tacet ${account} application was not approved.\n\nThe reviewer wrote:\n${reason ?? ''}\n\nIf you think this is a mistake, reply to this email.`,
    };
  }
  return {
    subject: `Your Tacet ${account} access is paused`,
    body: `Access for your Tacet ${account} has been paused while it is reviewed again.${reason ? `\n\nThe reviewer wrote:\n${reason}` : ''}\n\nYou can still sign in to see its status:\n\n${login}`,
  };
}
