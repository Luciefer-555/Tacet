/**
 * Shared Access Control Layer
 *
 * Pure functions for authorization decisions. No route imports, no side effects.
 * Safe to unit-test directly in plain Node.js.
 */

import { canAccessProblem } from './challengeAccessDecision';
import { isOpenProblemAccessible } from './openProblemAccess';
import { Types } from 'mongoose';
import { completedStages, stageList, type StagedProblem, type StageProgress } from './problemStages';

/** Parent access must already have been checked against the current stored problem. */
export function canAccessProblemStage(parentAllowed: boolean, problem: StagedProblem, progress: StageProgress[], stageIndex: number): AccessResult {
  if (!parentAllowed || !Number.isInteger(stageIndex) || stageIndex < 0 || stageIndex >= stageList(problem).length || stageIndex > completedStages(problem, progress)) {
    return { allowed: false, status: 404, body: { success: false, error: 'Problem not found.' } };
  }
  return { allowed: true };
}

/** Minimal user shape for access decisions */
export interface AccessUser {
  userId: string;
  role: 'student' | 'hiring_manager' | 'mentor' | 'admin';
  collegeId?: string;
  companyId?: string;
  emailVerified?: boolean;
  emailVerificationLegacy?: boolean;
}

/** Minimal problem shape for access decisions */
export interface AccessProblem {
  _id: string;
  problemType?: 'company' | 'mentor_challenge';
  visibility?: 'open' | 'restricted';
  companyId?: string;
  collegeId?: string;
  collegeIds?: string[];
  postedBy?: string;
  postedByRole?: 'mentor' | 'hiring_manager';
  shareCode?: string;
  shareRevokedAt?: Date | null;
  shareExpiresAt?: Date | null;
}

/** Minimal submission shape for access decisions */
export interface AccessSubmission {
  _id: string;
  studentId: string;
  problemId: string;
}

/** Result of an access check */
export interface AccessResult {
  allowed: boolean;
  status?: number;
  body?: unknown;
  reason?: string;
}

/**
 * Public practice means `visibility: 'open'` AND nothing that says the problem
 * is really for a chosen audience. A share code or a mentor challenge is given
 * to specific students by its owner, so an 'open' flag on one must never stand
 * in for that unlock: the open branch runs before the share-code rule, and
 * without this check a single mislabelled field would publish a mentor's
 * challenge to every verified student on the platform.
 */
export function isPublicPracticeProblem(problem: AccessProblem): boolean {
  if (problem.visibility !== 'open') return false;
  if (problem.problemType === 'mentor_challenge') return false;
  if (problem.postedByRole === 'mentor') return false;
  if (problem.shareCode) return false;
  return true;
}

/**
 * Check if a user can VIEW a problem (read its details).
 * Returns 404-style denial (not 403) to avoid confirming existence.
 */
export function canViewProblem(user: AccessUser, problem: AccessProblem): AccessResult {
  const uid = user.userId.toString();

  // Admin sees everything
  if (user.role === 'admin') return { allowed: true };

  // Owner (mentor/hiring_manager who created it)
  const isOwner = problem.postedBy && problem.postedBy.toString() === uid;
  if (isOwner) return { allowed: true };

  // Open (public practice) problems: verified students only
  if (isPublicPracticeProblem(problem)) {
    if (user.role === 'student') {
      if (user.emailVerified !== true) {
        return {
          allowed: false,
          status: 403,
          body: {
            success: false,
            error: 'Please verify your email from the TACET dashboard banner before accessing open problems.',
            code: 'EMAIL_VERIFICATION_REQUIRED',
          },
          reason: 'unverified_student_open_problem',
        };
      }
      return { allowed: true };
    }
    // Hiring managers and mentors can view open problems they own (checked above) or in their scope
    // For non-owners, fall through to scope checks
  }

  // Mentor-created challenges - CHECK FIRST before company problems
  if (problem.problemType === 'mentor_challenge' || problem.postedByRole === 'mentor') {
    // Mentor: must match collegeId and be the poster
    if (user.role === 'mentor') {
      if (!user.collegeId || problem.collegeId?.toString() !== user.collegeId) {
        return { allowed: false, status: 404, reason: 'mentor_college_mismatch' };
      }
      if (problem.postedBy && problem.postedBy.toString() !== uid) {
        return { allowed: false, status: 404, reason: 'mentor_not_owner' };
      }
      return { allowed: true };
    }

    // Student: must be in the same college; a current share-code unlock is required below.
    if (user.role === 'student') {
      if (!user.collegeId || problem.collegeId?.toString() !== user.collegeId) {
        return { allowed: false, status: 404, reason: 'student_college_mismatch' };
      }
      return { allowed: false, status: 404, reason: 'share_unlock_required' };
    }

    // Hiring manager: mentor challenges are outside company scope.
    if (user.role === 'hiring_manager') {
      return { allowed: false, status: 404, reason: 'hm_no_mentor_challenge_access' };
    }
  }

  // Company problems (including DbProblem with companyId)
  if (problem.problemType === 'company' || problem.companyId) {
    // Hiring manager: must match companyId
    if (user.role === 'hiring_manager') {
      if (!user.companyId || problem.companyId !== user.companyId) {
        return { allowed: false, status: 404, reason: 'company_scope_mismatch' };
      }
      return { allowed: true };
    }

    // Student: must match collegeIds (or no college restriction)
    if (user.role === 'student') {
      if (Array.isArray(problem.collegeIds) && problem.collegeIds.length > 0) {
        if (!user.collegeId || !problem.collegeIds.includes(user.collegeId)) {
          return { allowed: false, status: 404, reason: 'college_scope_mismatch' };
        }
      }
      // Company problem listings use college targeting. Share-code access is handled by canSubmitToProblem.
      return checkStudentRestrictedAccess(user, problem);
    }

    // Mentor: no access to company problems unless they own it (checked above)
    if (user.role === 'mentor') {
      return { allowed: false, status: 404, reason: 'mentor_no_company_access' };
    }
  }

  // DbProblem follows the same company, mentor, and visibility rules.
  // The same logic applies - visibility, companyId, collegeId, collegeIds, postedBy, postedByRole

  // Default deny
  return { allowed: false, status: 404, reason: 'default_deny' };
}

/**
 * Check college-targeted access for restricted company problems.
 * Returns 404 for restrictions to avoid confirming existence.
 * Rules for restricted company/DbProblem visibility to students:
 * - collegeIds MUST be non-empty AND include the student's collegeId.
 * Missing, undefined or EMPTY collegeIds on a company/DbProblem means NOT visible to students.
 */
function checkStudentRestrictedAccess(user: AccessUser, problem: AccessProblem): AccessResult {
  // Public practice problems are already handled above. An 'open' flag on a
  // share-coded or mentor-owned problem is not public practice, so it falls
  // through to the college and share-code rules rather than passing here.
  if (isPublicPracticeProblem(problem)) {
    return { allowed: true };
  }

  // This helper is used for company visibility; share unlocks are checked separately.
  // collegeIds MUST be non-empty and include the student's collegeId.
  if (Array.isArray(problem.collegeIds) && problem.collegeIds.length > 0) {
    if (user.collegeId && problem.collegeIds.includes(user.collegeId)) {
      return { allowed: true };
    }
    // collegeIds exists and is non-empty but doesn't include student's college -> not visible
    return { allowed: false, status: 404, reason: 'college_scope_mismatch' };
  }

  // collegeIds is missing, undefined, or EMPTY -> NOT visible to students
  return { allowed: false, status: 404, reason: 'no_college_scope' };
}

/**
 * Check if a student can use a problem: open it from a share link, Run, Submit,
 * and start or save a timed test. This is the single student rule those routes use.
 *
 * - Open problems: verified email only.
 * - Company problems with college targets: the student's college must be targeted.
 * - Mentor challenges: the student's college must match.
 * - Restricted problems then need a share-code unlock that is not revoked and was
 *   granted by the current code (canAccessProblem).
 *
 * Every denial is a generic 404 with no body, so unauthorized and unknown look the same.
 */
export async function canSubmitToProblem(
  user: AccessUser,
  problem: AccessProblem,
  checkShareUnlock: (userId: string, problemId: Types.ObjectId | string) => Promise<{ unlocked: boolean; shareCode?: string; revoked?: boolean }>
): Promise<AccessResult> {
  if (user.role !== 'student') {
    return { allowed: false, status: 403, reason: 'only_students_can_submit' };
  }
  const studentId = user.userId.toString();

  if (isPublicPracticeProblem(problem)) {
    return isOpenProblemAccessible(user.emailVerified)
      ? { allowed: true }
      : { allowed: false, status: 404, reason: 'unverified_student_open_problem' };
  }

  if (problem.problemType === 'company' && Array.isArray(problem.collegeIds) && problem.collegeIds.length > 0 &&
      (!user.collegeId || !problem.collegeIds.includes(user.collegeId))) {
    return { allowed: false, status: 404, reason: 'college_scope_mismatch' };
  }
  if ((problem.problemType === 'mentor_challenge' || problem.postedByRole === 'mentor') &&
      problem.collegeId && problem.collegeId.toString() !== user.collegeId) {
    return { allowed: false, status: 404, reason: 'student_college_mismatch' };
  }

  const unlock = await checkShareUnlock(studentId, problem._id);
  const allowed = canAccessProblem({
    unlocked: unlock.unlocked,
    unlockedShareCode: unlock.shareCode,
    shareCode: problem.shareCode,
    revoked: Boolean(problem.shareRevokedAt) || Boolean(unlock.revoked),
  });
  return allowed ? { allowed: true } : { allowed: false, status: 404, reason: 'no_valid_share_unlock' };
}

/**
 * Check if a user can VIEW a submission (for leaderboards, grading, etc.)
 */
export function canViewSubmission(user: AccessUser, submission: AccessSubmission, problem: AccessProblem): AccessResult {
  // Admin sees all
  if (user.role === 'admin') return { allowed: true };

  // Student can only see their own submissions
  if (user.role === 'student') {
    if (submission.studentId !== user.userId) {
      return { allowed: false, status: 404, reason: 'not_own_submission' };
    }
    // Also must be able to view the problem
    return canViewProblem(user, problem);
  }

  // Hiring manager: must own the problem's company
  if (user.role === 'hiring_manager') {
    if (!user.companyId || problem.companyId !== user.companyId) {
      return { allowed: false, status: 404, reason: 'hm_company_mismatch' };
    }
    return { allowed: true };
  }

  // Mentor: must own the problem's college and be the poster
  if (user.role === 'mentor') {
    if (!user.collegeId || problem.collegeId?.toString() !== user.collegeId) {
      return { allowed: false, status: 404, reason: 'mentor_college_mismatch' };
    }
    if (problem.postedBy && problem.postedBy.toString() !== user.userId.toString()) {
      return { allowed: false, status: 404, reason: 'mentor_not_owner' };
    }
    return { allowed: true };
  }

  return { allowed: false, status: 404, reason: 'default_deny' };
}

/**
 * Check if a user can VIEW a problem's leaderboard.
 * Leaderboard visibility follows problem visibility rules.
 */
export function canViewLeaderboard(user: AccessUser, problem: AccessProblem): AccessResult {
  // Same rules as viewing the problem
  return canViewProblem(user, problem);
}
/** What a skill-profile decision needs to know about the student. */
export interface AccessSkillProfileSubject {
  studentId: string;
  /** The student turned their profile on for anyone who has the link. */
  profilePublic?: boolean;
  /** The student published their portfolio, which includes this profile. */
  portfolioPublished?: boolean;
  /** Companies whose challenges this student has submitted to. */
  submittedCompanyIds?: string[];
  /** Colleges whose mentors have set this student work. */
  submittedCollegeIds?: string[];
}

/**
 * Who may read a student's skill profile.
 *
 * Default private. The student always sees their own. A company sees one only
 * when the student submitted to that company's challenge — the profile is
 * evidence about work done for them — or when the student published it. A
 * mentor sees the profile of a student who has done their college's work, so
 * they can advise. Anyone else gets the same generic 404 the rest of the
 * platform returns, so a profile's existence is not discoverable.
 */
export function canViewSkillProfile(user: AccessUser, subject: AccessSkillProfileSubject): AccessResult {
  if (user.userId && subject.studentId && user.userId.toString() === subject.studentId.toString()) {
    return { allowed: true, reason: 'own_profile' };
  }

  if (user.role === 'admin') return { allowed: true, reason: 'admin' };

  const published = subject.profilePublic === true || subject.portfolioPublished === true;

  if (user.role === 'hiring_manager') {
    const worked = Boolean(user.companyId) && (subject.submittedCompanyIds ?? []).includes(user.companyId as string);
    if (worked) return { allowed: true, reason: 'student_submitted_to_company' };
    if (published) return { allowed: true, reason: 'student_published' };
    return { allowed: false, status: 404, reason: 'hm_no_relationship' };
  }

  if (user.role === 'mentor') {
    const taught = Boolean(user.collegeId) && (subject.submittedCollegeIds ?? []).includes(user.collegeId as string);
    if (taught) return { allowed: true, reason: 'student_submitted_in_college' };
    if (published) return { allowed: true, reason: 'student_published' };
    return { allowed: false, status: 404, reason: 'mentor_no_relationship' };
  }

  // Another student, or anyone else: only what the student chose to publish.
  if (published) return { allowed: true, reason: 'student_published' };
  return { allowed: false, status: 404, reason: 'profile_private' };
}

/** Build the access view of a stored problem (Problem or DbProblem document) from its real fields. */
export function toAccessProblem(doc: Record<string, any>): AccessProblem {
  return {
    _id: String(doc._id),
    problemType: doc.problemType,
    visibility: doc.visibility,
    companyId: doc.companyId,
    collegeId: doc.collegeId?.toString(),
    collegeIds: doc.collegeIds,
    postedBy: doc.postedBy?.toString(),
    postedByRole: doc.postedByRole,
    shareCode: doc.shareCode,
    shareRevokedAt: doc.shareRevokedAt,
    shareExpiresAt: doc.shareExpiresAt,
  };
}

/** Database problem fields every DB access check needs (pass to .select()). */
export const DB_PROBLEM_ACCESS_FIELDS = 'problemType visibility companyId collegeId collegeIds postedBy postedByRole status shareCode shareRevokedAt shareExpiresAt';

/**
 * Problems without share codes (company database and open-ended problems): students
 * may use one when the view rule allows it through college targeting. Mentor-created
 * challenges always use the share-code rule. Denials are a generic 404.
 */
export async function canUseWithoutShareCode(
  user: AccessUser,
  problem: AccessProblem,
  checkShareUnlock?: (userId: string, problemId: Types.ObjectId | string) => Promise<{ unlocked: boolean; shareCode?: string; revoked?: boolean }>,
): Promise<AccessResult> {
  if (user.role === 'student' && problem.postedByRole === 'mentor') {
    return canSubmitToProblem(user, problem, checkShareUnlock ?? (async () => ({ unlocked: false })));
  }
  const view = canViewProblem(user, problem);
  if (!view.allowed) return view;
  return { allowed: true };
}

/**
 * Database (SQL/Mongo) problems. A mentor's database challenge is opened like a coding
 * challenge: a student needs an unlock from its current, unrevoked share code
 * (canSubmitToProblem). A hiring manager's database challenge is open to the colleges
 * it names, and to a student with an unlock from its current code; naming colleges
 * keeps other colleges out even with the code. Every non-student caller keeps the
 * college-targeting rule (canUseWithoutShareCode). Denials are a generic 404.
 */
export async function canUseDbProblem(
  user: AccessUser,
  problem: AccessProblem,
  checkShareUnlock: (userId: string, problemId: Types.ObjectId | string) => Promise<{ unlocked: boolean; shareCode?: string; revoked?: boolean }>
): Promise<AccessResult> {
  if (user.role === 'student' && problem.postedByRole === 'mentor') {
    return canSubmitToProblem(user, problem, checkShareUnlock);
  }
  const targeted = await canUseWithoutShareCode(user, problem, checkShareUnlock);
  if (targeted.allowed || user.role !== 'student' || !problem.shareCode) return targeted;
  return canSubmitToProblem(user, problem, checkShareUnlock);
}
