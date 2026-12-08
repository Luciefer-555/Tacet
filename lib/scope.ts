/**
 * Query Scope Builders
 *
 * Pure functions that return MongoDB query filters for listing resources
 * based on the authenticated user's role and scopes.
 * No side effects, safe to unit-test.
 */

import { Types } from 'mongoose';
import type { AccessUser } from './access';

/** Result of a scope query builder */
export interface ScopeFilter {
  filter: Record<string, unknown>;
  reason: string;
}

/**
 * Build a filter for listing standard Problems visible to a user.
 * Does NOT include access to individual restricted problems via share code -
 * those require individual Problem.findById checks with canViewProblem().
 * Rules:
 * - Open problems: visible only to verified students
 * - Restricted company problems: visible ONLY if collegeIds is NON-EMPTY and includes student's collegeId
 * Missing, undefined or EMPTY collegeIds on a company problem means NOT visible to students.
 */
export function problemsVisibleTo(user: AccessUser): ScopeFilter {
  // Admin sees all
  if (user.role === 'admin') {
    return { filter: {}, reason: 'admin_all' };
  }

  // Hiring manager: only their company's problems
  if (user.role === 'hiring_manager') {
    if (!user.companyId) {
      return { filter: { _id: { $exists: false } }, reason: 'hm_no_company' };
    }
    return { filter: { companyId: user.companyId }, reason: 'hm_company_scope' };
  }

  // Mentor: only challenges they posted in their college
  if (user.role === 'mentor') {
    if (!user.collegeId) {
      return { filter: { _id: { $exists: false } }, reason: 'mentor_no_college' };
    }
    return {
      filter: {
        problemType: 'mentor_challenge',
        collegeId: new Types.ObjectId(user.collegeId),
        postedBy: new Types.ObjectId(user.userId),
        postedByRole: 'mentor',
      },
      reason: 'mentor_own_challenges',
    };
  }

  // Student: complex scope combining open and restricted company problems.
  if (user.role === 'student') {
    const verified = user.emailVerified === true;
    const scopes: Record<string, unknown>[] = [];

    // Open (public practice) problems: visible only to verified students
    if (verified) {
      scopes.push({
        problemType: 'company',
        visibility: 'open',
      });
    }

    // Restricted company problems: visible ONLY when collegeIds is NON-EMPTY and includes student's collegeId
    // Missing, undefined or EMPTY collegeIds means NOT visible
    scopes.push({
      problemType: 'company',
      $or: [
        { visibility: { $exists: false } },
        { visibility: 'restricted' },
        { visibility: null },
      ],
      $and: [
        {
          collegeIds: { $exists: true, $ne: [], $in: user.collegeId ? [user.collegeId] : [] },
        },
      ],
    });

    if (scopes.length === 0) {
      return { filter: { _id: { $exists: false } }, reason: 'student_no_scope' };
    }

    return { filter: { $or: scopes }, reason: 'student_combined' };
  }

  // Default: no access
  return { filter: { _id: { $exists: false } }, reason: 'default_deny' };
}

/**
 * Build a filter for listing DbProblems visible to a user.
 * Rules:
 * - Hiring manager: only their company's db problems
 * - Mentor: no access to db problems
 * - Student: open practice problems if the student's email is verified, plus
 *   restricted problems whose collegeIds is NON-EMPTY and includes the
 *   student's collegeId. Missing, undefined or EMPTY collegeIds means NOT
 *   visible, which is also what a problem stored before `visibility` existed
 *   relies on.
 *
 * Open database problems arrived with item 9b. Keep this in step with
 * `getStudentProblemScope` in lib/studentProblemVisibility.ts, which is the
 * filter the student listing route actually runs.
 */
export function dbProblemsVisibleTo(user: AccessUser): ScopeFilter {
  // Admin sees all
  if (user.role === 'admin') {
    return { filter: {}, reason: 'admin_all' };
  }

  // Hiring manager: only their company's db problems
  if (user.role === 'hiring_manager') {
    if (!user.companyId) {
      return { filter: { _id: { $exists: false } }, reason: 'hm_no_company' };
    }
    return { filter: { companyId: user.companyId }, reason: 'hm_company_scope' };
  }

  // Mentor: no access to db problems (they're company-owned)
  if (user.role === 'mentor') {
    return { filter: { _id: { $exists: false } }, reason: 'mentor_no_db_access' };
  }

  // Student: open practice problems when verified, plus the restricted company
  // rules — collegeIds MUST be NON-EMPTY and include the student's collegeId.
  if (user.role === 'student') {
    const scopes: Record<string, unknown>[] = [];

    // Open (public practice) database problems: verified students only, exactly
    // as for standard problems. An unverified student never sees one.
    if (user.emailVerified === true) {
      scopes.push({ problemType: 'company', visibility: 'open' });
    }

    // Restricted problems, including every problem stored before `visibility`
    // existed: visible ONLY when collegeIds is NON-EMPTY and includes the
    // student's collegeId.
    scopes.push({
      $and: [
        { collegeIds: { $exists: true, $ne: [], $in: user.collegeId ? [user.collegeId] : [] } },
      ],
    });

    if (scopes.length === 0) {
      return { filter: { _id: { $exists: false } }, reason: 'student_no_db_scope' };
    }

    return { filter: { $or: scopes }, reason: 'student_db_scope' };
  }

  return { filter: { _id: { $exists: false } }, reason: 'default_deny' };
}

/**
 * Build a filter for listing Submissions visible to a user.
 */
export function submissionsVisibleTo(user: AccessUser): ScopeFilter {
  if (user.role === 'admin') {
    return { filter: {}, reason: 'admin_all' };
  }

  if (user.role === 'student') {
    return { filter: { studentId: new Types.ObjectId(user.userId) }, reason: 'student_own_submissions' };
  }

  if (user.role === 'hiring_manager') {
    if (!user.companyId) {
      return { filter: { _id: { $exists: false } }, reason: 'hm_no_company' };
    }
    // Submissions to problems in their company - requires join with Problem
    // This is a simplified filter; route will need to join with Problem
    return { filter: {}, reason: 'hm_company_submissions_requires_join' };
  }

  if (user.role === 'mentor') {
    if (!user.collegeId) {
      return { filter: { _id: { $exists: false } }, reason: 'mentor_no_college' };
    }
    // Submissions to problems in their college - requires join with Problem
    return { filter: {}, reason: 'mentor_college_submissions_requires_join' };
  }

  return { filter: { _id: { $exists: false } }, reason: 'default_deny' };
}

/**
 * Build a filter for listing DbSubmissions visible to a user.
 */
export function dbSubmissionsVisibleTo(user: AccessUser): ScopeFilter {
  if (user.role === 'admin') {
    return { filter: {}, reason: 'admin_all' };
  }

  if (user.role === 'student') {
    return { filter: { studentId: new Types.ObjectId(user.userId) }, reason: 'student_own_db_submissions' };
  }

  if (user.role === 'hiring_manager') {
    if (!user.companyId) {
      return { filter: { _id: { $exists: false } }, reason: 'hm_no_company' };
    }
    return { filter: {}, reason: 'hm_company_db_submissions_requires_join' };
  }

  if (user.role === 'mentor') {
    if (!user.collegeId) {
      return { filter: { _id: { $exists: false } }, reason: 'mentor_no_college' };
    }
    return { filter: {}, reason: 'mentor_college_db_submissions_requires_join' };
  }

  return { filter: { _id: { $exists: false } }, reason: 'default_deny' };
}
/**
 * Problems a reviewer owns, for reading submissions and ranking them.
 * Mentors: problems they posted in their own college. Hiring managers: their company's
 * problems. Anyone else, or a reviewer missing that scope, owns nothing (null).
 */
export function ownedProblemFilter(user: Pick<AccessUser, 'userId' | 'role' | 'collegeId' | 'companyId'>): Record<string, unknown> | null {
  if (user.role === 'hiring_manager') {
    return user.companyId ? { companyId: user.companyId } : null;
  }
  if (user.role === 'mentor') {
    return user.collegeId
      ? { postedBy: new Types.ObjectId(user.userId.toString()), postedByRole: 'mentor', collegeId: user.collegeId }
      : null;
  }
  return null;
}
