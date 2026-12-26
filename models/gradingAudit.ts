import mongoose, { Model, Schema, Types } from 'mongoose';

/**
 * Append-only record of every grade a student's work was given: what was graded,
 * who triggered it, which version of the tests produced the result, and how each
 * case came out. A company's trust in a ranking rests on the grade behind it, so a
 * re-grade must add a record rather than overwrite the one before it.
 *
 * Nothing here is ever updated or deleted. `scripts/append-only-audit.test.mjs`
 * fails if any code path calls a mutating method on this model.
 *
 * Deliberately NOT stored: test inputs, expected outputs, actual outputs and the
 * student's code. The log would otherwise become a second home for answer keys,
 * which must stay `select: false` on the problem (AGENTS.md rule 4). The verdicts
 * say which case passed, never what the case was.
 */

export type GradingTrigger = 'student_submit' | 'auto_promotion' | 'mentor_regrade';
export const GRADING_TRIGGERS: GradingTrigger[] = ['student_submit', 'auto_promotion', 'mentor_regrade'];

export interface GradingAuditCase {
  index: number;
  hidden: boolean;
  passed: boolean;
  verdict: string;
}

export interface GradingAuditDocument extends mongoose.Document {
  submissionId: Types.ObjectId;
  submissionKind: 'coding' | 'database' | 'multiple_choice';
  problemId: Types.ObjectId;
  studentId: Types.ObjectId;
  trigger: GradingTrigger;
  triggeredBy: Types.ObjectId;
  triggeredByRole: string;
  attemptNo: number | null;
  stageIndex: number | null;
  testsVersion: number;
  language: string | null;
  passedCases: number;
  totalCases: number;
  passRate: number;
  verdicts: GradingAuditCase[];
  gradedAt: Date;
}

const GradingAuditCaseSchema = new Schema<GradingAuditCase>(
  {
    index: { type: Number, required: true },
    hidden: { type: Boolean, required: true },
    passed: { type: Boolean, required: true },
    verdict: { type: String, required: true },
  },
  { _id: false },
);

const GradingAuditSchema = new Schema<GradingAuditDocument>(
  {
    submissionId: { type: Schema.Types.ObjectId, required: true },
    submissionKind: { type: String, required: true, enum: ['coding', 'database', 'multiple_choice'] },
    problemId: { type: Schema.Types.ObjectId, required: true },
    studentId: { type: Schema.Types.ObjectId, required: true },
    trigger: { type: String, required: true, enum: GRADING_TRIGGERS },
    triggeredBy: { type: Schema.Types.ObjectId, required: true },
    triggeredByRole: { type: String, required: true },
    attemptNo: { type: Number, default: null },
    stageIndex: { type: Number, default: null },
    testsVersion: { type: Number, required: true },
    language: { type: String, default: null },
    passedCases: { type: Number, required: true },
    totalCases: { type: Number, required: true },
    passRate: { type: Number, required: true },
    verdicts: { type: [GradingAuditCaseSchema], default: [] },
    gradedAt: { type: Date, required: true, default: () => new Date() },
  },
  // No updatedAt: a record that is never modified has nothing to timestamp.
  { timestamps: false, strict: 'throw' },
);

// Reading one submission's grading history, and one student's across a problem.
GradingAuditSchema.index({ submissionId: 1, gradedAt: 1 });
GradingAuditSchema.index({ problemId: 1, studentId: 1, gradedAt: 1 });

const GradingAudit: Model<GradingAuditDocument> =
  mongoose.models.GradingAudit || mongoose.model<GradingAuditDocument>('GradingAudit', GradingAuditSchema);

export default GradingAudit;
