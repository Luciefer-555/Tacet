import mongoose from 'mongoose';
import GradingAudit, { type GradingAuditCase, type GradingTrigger } from '@/models/gradingAudit';

/**
 * The one way a grading record is written. Every path that gives a student's work a
 * grade calls this: Submit, auto-submission of a dropped connection, a mentor
 * re-grade after editing tests, and SQL/Mongo submission.
 *
 * Records are appended, never updated, so a re-grade leaves the earlier grade
 * readable. See models/gradingAudit.ts for what is deliberately left out.
 */

export interface RecordGradeParams {
  submissionId: unknown;
  submissionKind: 'coding' | 'database';
  problemId: unknown;
  studentId: unknown;
  trigger: GradingTrigger;
  /** The account that caused this grade to happen: the student, or the mentor re-grading. */
  triggeredBy: unknown;
  triggeredByRole: string;
  attemptNo?: number | null;
  stageIndex?: number | null;
  testsVersion?: number | null;
  language?: string | null;
  passedCases: number;
  totalCases: number;
  passRate: number;
  /** Per-case outcomes. Inputs, expected output and actual output are dropped here. */
  cases?: Array<{ hidden?: boolean; passed?: boolean; verdict?: string | null }>;
}

function toObjectId(value: unknown): mongoose.Types.ObjectId | null {
  if (value instanceof mongoose.Types.ObjectId) return value;
  const asString = typeof value === 'string' ? value : (value as { toString?: () => string })?.toString?.();
  return asString && mongoose.Types.ObjectId.isValid(asString) ? new mongoose.Types.ObjectId(asString) : null;
}

function verdictsOf(cases: RecordGradeParams['cases']): GradingAuditCase[] {
  return (cases ?? []).map((testCase, index) => ({
    index,
    hidden: Boolean(testCase?.hidden),
    passed: Boolean(testCase?.passed),
    // Both fallbacks stay inside lib/judgeVerdict.ts's Verdict union, so the log
    // never holds a verdict value the rest of the app cannot label.
    verdict: testCase?.verdict ?? (testCase?.passed ? 'passed' : 'wrong_answer'),
  }));
}

/**
 * Write the record. A failure here must not fail the grade: the submission is
 * already saved, and rejecting a student's correct answer over an audit write would
 * be worse than a gap in the log. It is logged with the submission id so a missing
 * record can be traced, and never swallowed silently.
 */
export async function recordGrade(params: RecordGradeParams): Promise<void> {
  const submissionId = toObjectId(params.submissionId);
  const problemId = toObjectId(params.problemId);
  const studentId = toObjectId(params.studentId);
  const triggeredBy = toObjectId(params.triggeredBy);

  if (!submissionId || !problemId || !studentId || !triggeredBy) {
    console.error('Grading audit skipped: unusable identifiers', {
      submissionId: String(params.submissionId),
      trigger: params.trigger,
    });
    return;
  }

  try {
    await GradingAudit.create({
      submissionId,
      submissionKind: params.submissionKind,
      problemId,
      studentId,
      trigger: params.trigger,
      triggeredBy,
      triggeredByRole: params.triggeredByRole,
      attemptNo: params.attemptNo ?? null,
      stageIndex: params.stageIndex ?? null,
      testsVersion: params.testsVersion ?? 0,
      language: params.language ?? null,
      passedCases: params.passedCases,
      totalCases: params.totalCases,
      passRate: params.passRate,
      verdicts: verdictsOf(params.cases),
      gradedAt: new Date(),
    });
  } catch (error) {
    console.error(
      `Grading audit write failed for submission ${submissionId.toString()} (${params.trigger}):`,
      error instanceof Error ? error.message : 'unexpected error',
    );
  }
}
