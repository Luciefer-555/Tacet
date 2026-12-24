import Problem, { type ProblemDocument } from '@/models/problem';
import type { Document } from 'mongoose';
import type { SeededVariantProblem } from './seededVariants';
import Submission from '@/models/submission';
import { canAccessProblemStage } from './access';
import { studentCanAccessProblem } from './challengeWorkspace';
import { completedStages, stageStarter, stageSummary } from './problemStages';
import { applyStageAttempt, StageUnavailableError, type GradedStage } from './stageGrading';
import type { NewAttempt } from './submissionAttempts';

type Student = { userId: string; collegeId?: string; emailVerified?: boolean };

/**
 * What an improved attempt clears: everything the AI ranking wrote, and the
 * judge attempts, so the new attempt gets its own MAX_JUDGE_ATTEMPTS (D-65).
 */
export const STAGE_RESET_SCORING = {
  aiScore: null, aiRationale: null, aiFlags: [], aiInjectionFlagged: false, aiInjectionReason: null,
  rankingStatus: 'unranked', judgeAttempts: 0, rankStale: true,
} as const;

export type StageProblem = Partial<Omit<ProblemDocument, keyof Document | 'seededVariants' | 'postedByRole' | 'timeLimit'>> & {
  _id: unknown;
  postedByRole?: 'mentor' | 'hiring_manager';
  timeLimit?: number | null;
  seededVariants?: SeededVariantProblem['seededVariants'];
  stageIndex?: number;
  stageSteps?: ReturnType<typeof stageSummary>;
  stagesCompleted?: number;
  stageAttemptsUsed?: number;
};
interface StoredStageSubmission {
  _id: unknown;
  stageProgress?: GradedStage[];
  stageRevision?: number;
  deepestStageIndex?: number;
  correctnessScore?: number;
  stagesCompleted?: number;
  status?: string;
}

/** Always authorize the parent before reading any private stage content. */
export async function loadStudentStageProblem(problem: { _id: unknown }, student: Student, requested = 0): Promise<StageProblem> {
  const parentAllowed = await studentCanAccessProblem(problem, student.userId, student.collegeId, student.emailVerified);
  if (!parentAllowed) throw new StageUnavailableError();
  const stored = await Problem.findById(problem._id).select('+stages').lean() as unknown as StageProblem | null;
  if (!stored) throw new StageUnavailableError();
  if (!stored.stages?.length) {
    if (!canAccessProblemStage(true, stored, [], requested).allowed) throw new StageUnavailableError();
    return problem;
  }
  const submission = await Submission.findOne({ problemId: problem._id, studentId: student.userId })
    .select('+stageProgress').lean() as StoredStageSubmission | null;
  const progress: GradedStage[] = submission?.stageProgress ?? [];
  if (!canAccessProblemStage(true, stored, progress, requested).allowed) throw new StageUnavailableError();
  const selected = stored.stages[requested];
  return {
    ...stored, ...selected, gradingMode: 'stdin_stdout', stageIndex: requested,
    hints: selected.hints,
    starterCode: stageStarter(stored, progress, requested),
    stageSteps: stageSummary(stored, progress, requested),
    stagesCompleted: completedStages(stored, progress),
    stageAttemptsUsed: progress.find(p => p.stageIndex === requested && p.testsVersion === (stored.testsVersion ?? 0))?.attempts.length ?? 0,
  };
}

/** Only safe stage metadata is added to public problem responses. */
export function stagePublicFields(problem: StageProblem) {
  return Number.isInteger(problem.stageIndex) ? {
    stageIndex: problem.stageIndex, stageSteps: problem.stageSteps,
    stagesCompleted: problem.stagesCompleted, stageAttemptsUsed: problem.stageAttemptsUsed,
  } : {};
}

/** A revision guard prevents racing attempts from overwriting a pass or exceeding the cap. */
export async function saveStageAttempt(problem: StageProblem, studentId: string, attempt: NewAttempt, cap: number) {
  const match = { problemId: problem._id, studentId };
  for (let retry = 0; retry < 12; retry++) {
    const stored = await Submission.findOne(match).select('+stageProgress +stageRevision').lean() as StoredStageSubmission | null;
    const transition = applyStageAttempt(problem, stored?.stageProgress ?? [], problem.stageIndex ?? 0, attempt, cap);
    const { attemptNo, stagePassed, ...fields } = transition;
    const improved = !stored || stored.deepestStageIndex !== fields.deepestStageIndex ||
      stored.correctnessScore !== fields.correctnessScore || stored.stagesCompleted !== fields.stagesCompleted;
    const scoring = improved ? STAGE_RESET_SCORING : {
      status: stored!.status,
    };
    if (!stored) {
      try {
        const created = await Submission.create({ ...match, ...fields, ...scoring, stageRevision: 1 });
        return { submission: created.toObject(), attemptNo, stagePassed, improved };
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
        continue;
      }
    }
    const revision = stored.stageRevision ?? 0;
    const updated = await Submission.findOneAndUpdate({
      _id: stored._id, ...(stored.stageRevision === undefined ? { stageRevision: { $exists: false } } : { stageRevision: revision }),
    }, { $set: { ...fields, ...scoring, explainScore: null, stageRevision: revision + 1 } }, { new: true }).lean();
    if (updated) return { submission: updated, attemptNo, stagePassed, improved };
  }
  throw new Error('Submission changed concurrently. Please retry.');
}
