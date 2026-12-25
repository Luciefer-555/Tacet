import mongoose from 'mongoose';
import User from '@/models/user';
import ApprovalAudit from '@/models/approvalAudit';
import { getAppBaseUrl, sendEmail } from '@/lib/email';
import {
  APPROVAL_ROLE,
  APPROVAL_STATUS_FIELD,
  approvalEmail,
  effectiveApprovalStatus,
  statusesThatWouldChange,
  targetApprovalStatus,
  type ApprovalDecision,
  type ApprovalKind,
  type ApprovalStatus,
} from '@/lib/accountApproval';

/**
 * Approving, rejecting and revoking mentors and companies against the database.
 * The admin routes call this after `requireAuth(['admin'])`; nothing here
 * checks the caller's role, so nothing else may call it.
 *
 * One decision is one atomic status change. The update only matches an account
 * whose status would actually change, so two admins clicking Approve at once,
 * or one admin clicking twice, produce one change, one audit record and one
 * email.
 */

export interface ApprovalNotice {
  email: string;
  kind: ApprovalKind;
  decision: ApprovalDecision;
  reason?: string;
}

export interface DecideApprovalInput {
  kind: ApprovalKind;
  subjectId: string;
  decision: ApprovalDecision;
  reason?: string;
  /** The admin's id, from the server-side session. Never from the request body. */
  adminId: string;
}

export interface ApprovalSubject {
  id: string;
  name: string;
  status: ApprovalStatus;
  approvedBy?: string;
  approvedAt?: Date;
  reason?: string;
  companyId?: string;
}

export type DecideApprovalResult =
  | { status: 'not_found' }
  | { status: 'unchanged'; subject: ApprovalSubject }
  | { status: 'changed'; subject: ApprovalSubject; emailSent: boolean };

/** The real email path: lib/email.ts, which sends through Resend or the dev transport. */
export async function sendApprovalDecisionEmail(notice: ApprovalNotice): Promise<void> {
  const appBaseUrl = getAppBaseUrl();
  const { subject, body } = approvalEmail({ ...notice, appBaseUrl });
  await sendEmail({ to: notice.email, subject, body, links: [{ url: `${appBaseUrl}/login`, label: 'Sign in' }] });
}

const SUBJECT_FIELDS = 'username email companyId mentorApprovalStatus companyApprovalStatus approvedBy approvedAt approvalReason';

type SubjectRow = {
  _id: mongoose.Types.ObjectId;
  username?: string;
  email?: string;
  companyId?: string;
  mentorApprovalStatus?: string;
  companyApprovalStatus?: string;
  approvedBy?: mongoose.Types.ObjectId;
  approvedAt?: Date;
  approvalReason?: string;
};

function subjectOf(kind: ApprovalKind, row: SubjectRow): ApprovalSubject {
  return {
    id: row._id.toString(),
    name: row.username ?? '',
    status: effectiveApprovalStatus(kind, row[APPROVAL_STATUS_FIELD[kind]]),
    ...(row.approvedBy ? { approvedBy: row.approvedBy.toString() } : {}),
    ...(row.approvedAt ? { approvedAt: row.approvedAt } : {}),
    ...(row.approvalReason ? { reason: row.approvalReason } : {}),
    ...(kind === 'company' && row.companyId ? { companyId: row.companyId } : {}),
  };
}

function updateFor(kind: ApprovalKind, decision: ApprovalDecision, reason: string | undefined, adminId: mongoose.Types.ObjectId) {
  const field = APPROVAL_STATUS_FIELD[kind];
  if (decision === 'approve') {
    return {
      $set: { [field]: 'approved', approvedBy: adminId, approvedAt: new Date() },
      $unset: { approvalReason: 1 },
    };
  }
  const status = targetApprovalStatus(decision);
  return {
    $set: { [field]: status, ...(reason ? { approvalReason: reason } : {}) },
    $unset: { approvedBy: 1, approvedAt: 1, ...(reason ? {} : { approvalReason: 1 }) },
  };
}

export async function decideApproval(
  input: DecideApprovalInput,
  deps: { notify?: (notice: ApprovalNotice) => Promise<void> } = {},
): Promise<DecideApprovalResult> {
  const { kind, subjectId, decision, reason } = input;
  if (!mongoose.Types.ObjectId.isValid(subjectId) || !mongoose.Types.ObjectId.isValid(input.adminId)) {
    return { status: 'not_found' };
  }
  const id = new mongoose.Types.ObjectId(subjectId);
  const adminId = new mongoose.Types.ObjectId(input.adminId);
  const field = APPROVAL_STATUS_FIELD[kind];
  const role = APPROVAL_ROLE[kind];
  const target = targetApprovalStatus(decision);
  const { statuses, includeMissing } = statusesThatWouldChange(kind, target);

  const statusMatch = includeMissing
    ? { $or: [{ [field]: { $in: statuses } }, { [field]: { $exists: false } }, { [field]: null }] }
    : { [field]: { $in: statuses } };

  // The document as it was, so the audit can say what it changed from.
  const before = (await User.findOneAndUpdate(
    { _id: id, role, ...statusMatch },
    updateFor(kind, decision, reason, adminId),
    { new: false, runValidators: true },
  ).select(SUBJECT_FIELDS).lean()) as SubjectRow | null;

  if (!before) {
    const current = (await User.findOne({ _id: id, role }).select(SUBJECT_FIELDS).lean()) as SubjectRow | null;
    return current ? { status: 'unchanged', subject: subjectOf(kind, current) } : { status: 'not_found' };
  }

  await ApprovalAudit.create({
    subjectId: id,
    subjectKind: kind,
    decision,
    fromStatus: effectiveApprovalStatus(kind, before[field]),
    toStatus: target,
    reason: reason ?? null,
    decidedVia: 'admin',
    decidedBy: adminId,
  });

  const after = (await User.findById(id).select(SUBJECT_FIELDS).lean()) as SubjectRow | null;
  const subject = subjectOf(kind, after ?? before);

  // The decision stands whether or not the email goes out: an approval must
  // not be lost to a mail outage. The admin is told it was not sent.
  let emailSent = false;
  if (before.email) {
    try {
      await (deps.notify ?? sendApprovalDecisionEmail)({ email: before.email, kind, decision, ...(reason ? { reason } : {}) });
      emailSent = true;
    } catch {
      console.error(`Approval email could not be sent (${kind} ${decision}).`);
    }
  }
  return { status: 'changed', subject, emailSent };
}
