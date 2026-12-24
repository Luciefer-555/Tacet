/**
 * What happens to a student's data when they ask for it to go, and when they
 * stop coming back.
 *
 * Two rules, decided for the pilot: a student's submissions are deleted on
 * request, and automatically twelve months after their last activity.
 *
 * This module decides and describes; it does not connect to anything. The plan
 * it produces is a list of collections and filters, which means a sweep can be
 * printed and read before a single document is touched, and a test can check
 * the policy without a database.
 */

import { Types } from 'mongoose';

export const RETENTION_MONTHS = 12;

export interface DeletionTarget {
  /** The mongoose model name, as the sweep and the route resolve it. */
  model: string;
  /** The field on that collection that points at the student. */
  field: string;
}

/**
 * Everything that is removed when a student's account goes.
 *
 * Each entry is a collection that cannot mean anything once the account behind
 * it is gone. Submissions are included because the decision was deletion, not
 * anonymisation: a company's ranked list loses the row, which is what deleting
 * a submission means.
 */
export const DELETION_TARGETS: readonly DeletionTarget[] = Object.freeze([
  { model: 'Submission', field: 'studentId' },
  { model: 'DbSubmission', field: 'studentId' },
  { model: 'ProblemUnlock', field: 'studentId' },
  { model: 'HintRound', field: 'studentId' },
  { model: 'StageHintRound', field: 'studentId' },
  { model: 'AiRound', field: 'studentId' },
  { model: 'IntegrityLog', field: 'studentId' },
  { model: 'ExplainSession', field: 'studentId' },
  { model: 'TestSession', field: 'studentId' },
  { model: 'VariantInstance', field: 'studentId' },
  { model: 'StageVariantInstance', field: 'studentId' },
  { model: 'InjectionAttempt', field: 'studentId' },
  { model: 'PacmanSession', field: 'studentId' },
  { model: 'UserProgress', field: 'userId' },
  { model: 'User', field: '_id' },
]);

export interface UntouchedCollection {
  model: string;
  reason: string;
}

/**
 * What a deletion deliberately leaves behind, and why.
 *
 * Writing the exceptions down is the point. A privacy policy that claims
 * deletion reaches everything, when it does not, is worse than one that names
 * what survives.
 */
export const UNTOUCHED_BY_DELETION: readonly UntouchedCollection[] = Object.freeze([
  {
    model: 'GradingAudit',
    reason:
      'The grading audit is append-only and nothing may update or delete a record in it, which is what makes it evidence. Once the account is gone its student id resolves to nobody, so what remains is a pseudonymous key and a record that a grading happened.',
  },
  {
    model: 'RankJob',
    reason:
      'A ranking job holds problem ids and timings, not student identity, and deleting one would corrupt the queue accounting for submissions that are still live.',
  },
  {
    model: 'ExecutionSlots',
    reason:
      'Execution slots are short-lived sandbox leases that expire on their own within minutes; deleting one mid-flight would strand a running job.',
  },
]);

export interface ActivityFields {
  joinedAt?: Date | string | null;
  loggedOutAt?: Date | string | null;
  lastSubmissionAt?: Date | string | null;
}

function asDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * The most recent thing this student actually did.
 *
 * An account that joined and never returned is measured from joining, so an
 * abandoned account still ages out. An account with no dates at all returns
 * null: nothing is known, so the sweep must not guess.
 */
export function lastActivityOf(user: ActivityFields): Date | null {
  const candidates = [asDate(user?.joinedAt), asDate(user?.loggedOutAt), asDate(user?.lastSubmissionAt)].filter(
    (date): date is Date => date !== null
  );
  if (candidates.length === 0) return null;
  return new Date(Math.max(...candidates.map((date) => date.getTime())));
}

/** The moment twelve months before `now`. Anything older than this has aged out. */
export function retentionCutoff(now: Date = new Date()): Date {
  const cutoff = new Date(now.getTime());
  cutoff.setUTCMonth(cutoff.getUTCMonth() - RETENTION_MONTHS);
  return cutoff;
}

/**
 * Whether this account is past the retention window.
 *
 * Strictly older than the cutoff: an account exactly twelve months idle is
 * still inside the window. The sweep deletes what is past the edge, never what
 * is at it.
 */
export function isPastRetention(user: ActivityFields, now: Date = new Date()): boolean {
  const last = lastActivityOf(user);
  if (!last) return false;
  return last.getTime() < retentionCutoff(now).getTime();
}

export interface DeletionStep extends DeletionTarget {
  filter: Record<string, string>;
}

/**
 * The ordered list of deletions for one student.
 *
 * The account row is last, so a sweep interrupted halfway leaves an account
 * that can be swept again rather than orphaned rows with no account to find
 * them by. An id that is not an ObjectId produces no plan at all: an empty
 * filter would match every document in the collection.
 */
export function deletionPlan(studentId: unknown): DeletionStep[] {
  if (typeof studentId !== 'string' || !Types.ObjectId.isValid(studentId)) return [];
  return DELETION_TARGETS.map((target) => ({
    ...target,
    filter: { [target.field]: studentId },
  }));
}

export interface DeletionResult extends DeletionTarget {
  deleted: number;
}

/** What a run removed, and what it left behind by design. */
export function deletionSummary(results: DeletionResult[]) {
  const documentsDeleted = results.reduce((total, result) => total + (result.deleted ?? 0), 0);
  return {
    documentsDeleted,
    collectionsTouched: results.filter((result) => (result.deleted ?? 0) > 0).length,
    untouched: UNTOUCHED_BY_DELETION.map((entry) => entry.model),
  };
}
