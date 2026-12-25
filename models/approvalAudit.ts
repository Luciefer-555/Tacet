import mongoose, { Model, Schema, Types } from 'mongoose';

/**
 * Append-only record of every approval decision: an admin approving, rejecting
 * or revoking a mentor or a company or deciding on a company's new name, an operator promoting the first admin
 * with scripts/create-admin.mjs, and a challenge owner releasing ranked
 * results to students (D-53).
 *
 * Nothing here is ever updated or deleted. `scripts/append-only-audit.test.mjs`
 * fails if any code path calls a mutating method on this model.
 *
 * A repeat decision that changes nothing writes nothing, so every record here
 * is a real change of status.
 */

export const APPROVAL_AUDIT_DECISIONS = ['approve', 'reject', 'revoke', 'promote_admin', 'release_results'] as const;
export type ApprovalAuditDecision = (typeof APPROVAL_AUDIT_DECISIONS)[number];
export const APPROVAL_AUDIT_SUBJECTS = ['mentor', 'company', 'company_name', 'admin', 'challenge'] as const;
export const APPROVAL_AUDIT_VIA = ['admin', 'bootstrap', 'owner'] as const;
export type ApprovalAuditSubject = (typeof APPROVAL_AUDIT_SUBJECTS)[number];

export interface ApprovalAuditDocument extends mongoose.Document {
  subjectId: Types.ObjectId;
  subjectKind: ApprovalAuditSubject;
  decision: ApprovalAuditDecision;
  /** The status (for a promotion the role, for a new name the name) before the decision. */
  fromStatus: string;
  toStatus: string;
  reason: string | null;
  /** An admin in the app, the bootstrap script run by an operator, or a challenge's owner. */
  decidedVia: (typeof APPROVAL_AUDIT_VIA)[number];
  /** The admin or owner who decided. Null only for a bootstrap promotion. */
  decidedBy: Types.ObjectId | null;
  decidedAt: Date;
}

const ApprovalAuditSchema = new Schema<ApprovalAuditDocument>(
  {
    subjectId: { type: Schema.Types.ObjectId, required: true },
    subjectKind: { type: String, required: true, enum: APPROVAL_AUDIT_SUBJECTS },
    decision: { type: String, required: true, enum: APPROVAL_AUDIT_DECISIONS },
    fromStatus: { type: String, required: true },
    toStatus: { type: String, required: true },
    reason: { type: String, default: null, maxlength: 500 },
    decidedVia: { type: String, required: true, enum: APPROVAL_AUDIT_VIA },
    decidedBy: {
      type: Schema.Types.ObjectId,
      default: null,
      required: [function (this: ApprovalAuditDocument) { return this.decidedVia !== 'bootstrap'; }, 'A decision made in the app names who made it.'],
    },
    decidedAt: { type: Date, required: true, default: () => new Date() },
  },
  // No updatedAt: a record that is never modified has nothing to timestamp.
  { timestamps: false, strict: 'throw' },
);

// One account's decision history, newest last.
ApprovalAuditSchema.index({ subjectId: 1, decidedAt: 1 });

const ApprovalAudit: Model<ApprovalAuditDocument> =
  mongoose.models.ApprovalAudit || mongoose.model<ApprovalAuditDocument>('ApprovalAudit', ApprovalAuditSchema);

export default ApprovalAudit;
