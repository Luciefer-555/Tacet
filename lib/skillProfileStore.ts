import { Types } from 'mongoose';

import Submission from '@/models/submission';
import Problem from '@/models/problem';
import User from '@/models/user';
import HintRound from '@/models/hintRound';
import AiRound from '@/models/aiRound';
import { countedPrompts } from '@/lib/aiRound';
import { blindCandidateLabel } from '@/lib/blindReview';
import { canViewSkillProfile, type AccessUser } from '@/lib/access';
import {
  buildSkillProfile,
  axesForProblem,
  profileForViewer,
  type SkillProfile,
  type SkillSolve,
} from '@/lib/skillProfile';

/**
 * Gathering the evidence a skill profile is built from.
 *
 * Everything here is computed on the server from graded submissions: there is
 * no stored score, no cached radar and nothing a student can write. The cohort
 * each solve is scored against — every graded pass rate for that same problem —
 * is loaded in one grouped query per read rather than per solve, so a profile
 * costs two queries and an aggregate however many problems a student has done.
 *
 * Hint use and the axes the student hid are loaded for the student's own view
 * and removed by `profileForViewer` for everybody else.
 */

/** Most solves one profile reads. A pilot student does far fewer. */
const MAX_SOLVES = 200;

export interface SkillProfileResult {
  allowed: boolean;
  status?: number;
  profile?: SkillProfile;
  student?: { id: string; username: string };
  isOwner?: boolean;
}

interface SubmissionRow {
  _id: Types.ObjectId;
  problemId: Types.ObjectId;
  correctnessScore?: number | null;
  explainScore?: number | null;
  submittedAt?: Date;
}

interface ProblemRow {
  _id: Types.ObjectId;
  title?: string;
  language?: string | null;
  problemFormat?: string;
  skillTags?: string[];
  companyId?: string;
  collegeId?: unknown;
  promptInjection?: { enabled?: boolean } | null;
  aiRound?: { enabled?: boolean } | null;
}

/**
 * Load the profile of one student, for one viewer.
 *
 * The access decision uses `canViewSkillProfile` in lib/access.ts — the shared
 * layer, not a second rule written here — and a refusal returns the platform's
 * generic 404 so a private profile is not discoverable.
 */
export async function loadSkillProfile(viewer: AccessUser, studentId: string): Promise<SkillProfileResult> {
  if (!Types.ObjectId.isValid(studentId)) return { allowed: false, status: 404 };

  const student = (await User.findById(studentId)
    .select('_id username role skillProfile portfolio')
    .lean()) as unknown as {
      _id: Types.ObjectId;
      username?: string;
      role?: string;
      skillProfile?: { public?: boolean; hiddenAxes?: string[] };
      portfolio?: { enabled?: boolean };
    } | null;

  // Only students have a profile; anything else is a 404 like any missing page.
  if (!student || student.role !== 'student') return { allowed: false, status: 404 };

  const submissions = (await Submission.find({ studentId: student._id })
    .select('_id problemId correctnessScore submittedAt')
    .sort({ submittedAt: 1 })
    .limit(MAX_SOLVES)
    .lean()) as unknown as SubmissionRow[];

  const problemIds = [...new Set(submissions.map((row) => String(row.problemId)))].map(
    (id) => new Types.ObjectId(id),
  );

  const problems = (await Problem.find({ _id: { $in: problemIds } })
    .select('_id title language problemFormat skillTags companyId collegeId promptInjection aiRound')
    .lean()) as unknown as ProblemRow[];
  const problemById = new Map(problems.map((problem) => [String(problem._id), problem]));

  // The access decision needs to know whose work this student has done.
  const submittedCompanyIds = [...new Set(problems.map((problem) => problem.companyId).filter(Boolean))] as string[];
  const submittedCollegeIds = [
    ...new Set(problems.map((problem) => (problem.collegeId ? String(problem.collegeId) : null)).filter(Boolean)),
  ] as string[];

  const decision = canViewSkillProfile(viewer, {
    studentId: String(student._id),
    profilePublic: student.skillProfile?.public === true,
    portfolioPublished: student.portfolio?.enabled === true,
    submittedCompanyIds,
    submittedCollegeIds,
  });
  if (!decision.allowed) return { allowed: false, status: decision.status ?? 404 };

  const isOwner = String(viewer.userId) === String(student._id);

  // A company reads the scores behind work done for it, but blind review holds
  // here too: the name waits for a shortlist, unless the student published it.
  const named = decision.reason !== 'student_submitted_to_company' ||
    student.skillProfile?.public === true || student.portfolio?.enabled === true ||
    Boolean(await Submission.exists({
      studentId: student._id,
      problemId: { $in: problems.filter((problem) => problem.companyId === viewer.companyId).map((problem) => problem._id) },
      shortlistedAt: { $type: 'date' },
    }));

  // One aggregate for every cohort: the graded pass rates of each problem this
  // student has touched, so a solve is scored against its own problem.
  const cohortRows = (await Submission.aggregate([
    { $match: { problemId: { $in: problemIds }, correctnessScore: { $type: 'number' } } },
    { $group: { _id: '$problemId', rates: { $push: '$correctnessScore' } } },
  ])) as Array<{ _id: Types.ObjectId; rates: number[] }>;
  const cohortByProblem = new Map(cohortRows.map((row) => [String(row._id), row.rates]));

  // Hint use is the student's own business, so it is only ever loaded for them.
  const hintsByProblem = new Map<string, number>();
  if (isOwner) {
    const rounds = (await HintRound.find({ studentId: student._id })
      .select('problemId unlocked')
      .lean()) as unknown as Array<{ problemId: Types.ObjectId; unlocked?: unknown[] }>;
    for (const round of rounds) {
      hintsByProblem.set(String(round.problemId), Array.isArray(round.unlocked) ? round.unlocked.length : 0);
    }
  }

  const aiRounds = (await AiRound.find({ studentId: student._id })
    .select('problemId stage prompts')
    .lean()) as unknown as Array<{ problemId: Types.ObjectId; stage?: number; prompts?: unknown[] }>;
  const aiRoundByProblem = new Map(
    aiRounds.map((round) => [
      String(round.problemId),
      { stage: round.stage ?? null, promptCount: countedPrompts(round.prompts) },
    ]),
  );

  const solves: SkillSolve[] = submissions.map((row) => {
    const key = String(row.problemId);
    const problem = problemById.get(key);
    const aiRound = aiRoundByProblem.get(key);
    return {
      problemId: key,
      problemTitle: problem?.title,
      submittedAt: row.submittedAt ?? null,
      correctnessScore: typeof row.correctnessScore === 'number' ? row.correctnessScore : null,
      cohort: cohortByProblem.get(key) ?? [],
      axes: problem ? axesForProblem(problem) : [],
      aiRoundStage: aiRound?.stage ?? null,
      aiRoundPromptCount: aiRound?.promptCount ?? null,
      hintsTaken: isOwner ? hintsByProblem.get(key) ?? 0 : 0,
      // Similarity flags are deliberately not read: they change no number here.
    };
  });

  const profile = buildSkillProfile({ solves, hiddenAxes: student.skillProfile?.hiddenAxes ?? [] });

  return {
    allowed: true,
    isOwner,
    student: { id: String(student._id), username: named ? student.username ?? '' : blindCandidateLabel(null) },
    profile: profileForViewer(profile, { isOwner }),
  };
}

/** The student's own choice: whether the profile is public, and what it hides. */
export async function setSkillProfileVisibility(
  studentId: string,
  { isPublic, hiddenAxes }: { isPublic?: boolean; hiddenAxes?: string[] },
): Promise<{ public: boolean; hiddenAxes: string[] }> {
  const set: Record<string, unknown> = {};
  if (typeof isPublic === 'boolean') set['skillProfile.public'] = isPublic;
  if (Array.isArray(hiddenAxes)) set['skillProfile.hiddenAxes'] = hiddenAxes;

  const updated = (await User.findOneAndUpdate(
    { _id: studentId, role: 'student' },
    { $set: set },
    { new: true },
  )
    .select('skillProfile')
    .lean()) as unknown as { skillProfile?: { public?: boolean; hiddenAxes?: string[] } } | null;

  return {
    public: updated?.skillProfile?.public === true,
    hiddenAxes: updated?.skillProfile?.hiddenAxes ?? [],
  };
}
