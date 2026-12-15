import { canAccessProblemStage } from './access';
import { completedStages, stagePassed, type StagedProblem, type StageProgress } from './problemStages';
import { tierOfPassRate } from './correctnessTier';
import type { NewAttempt } from './submissionAttempts';

export interface GradedStage extends StageProgress {
  attempts: Array<NewAttempt & { attemptNo: number }>;
  best: NewAttempt;
}
export class StageUnavailableError extends Error {
  constructor() { super('Problem not found.'); }
}
export class StageAttemptsError extends Error {
  readonly cap: number;
  constructor(cap: number) { super(`You have used all ${cap} attempts for this stage.`); this.cap = cap; }
}

/** The one explain round opens only when no deeper stage can still be attempted. */
export function stageExplainReady(problem: StagedProblem, progress: GradedStage[], cap: number): boolean {
  if (!problem.stages?.length) return true;
  const completed = completedStages(problem, progress);
  if (completed === problem.stages.length) return true;
  const frontier = progress.find(row => row.stageIndex === completed && row.testsVersion === (problem.testsVersion ?? 0));
  return (frontier?.attempts.length ?? 0) >= cap;
}

/** Pure transition; the store applies this under an optimistic concurrency guard. */
export function applyStageAttempt(problem: StagedProblem, stored: GradedStage[], index: number, attempt: NewAttempt, cap: number) {
  const rows = stored.filter(row => row.testsVersion === (problem.testsVersion ?? 0));
  if (!canAccessProblemStage(true, problem, rows, index).allowed) throw new StageUnavailableError();
  const previous = rows.find(row => row.stageIndex === index);
  const attempts = previous?.attempts ?? [];
  if (attempts.length >= cap) throw new StageAttemptsError(cap);
  const best = !previous || attempt.passRate > previous.best.passRate ? attempt : previous.best;
  const hidden = attempt.testResults.filter(result => result.hidden);
  const hiddenPassRate = hidden.length ? hidden.filter(result => result.passed).length / hidden.length : 0;
  const row: GradedStage = {
    ...previous, stageIndex: index, testsVersion: problem.testsVersion ?? 0,
    hiddenPassRate: Math.max(previous?.hiddenPassRate ?? 0, hiddenPassRate),
    correctnessScore: best.passRate, best,
    attempts: [...attempts, { ...attempt, attemptNo: attempts.length + 1 }],
  };
  if (hiddenPassRate >= (problem.stages?.[index]?.unlockThreshold ?? 1) && (!previous?.acceptedCode || best === attempt)) {
    row.acceptedCode = attempt.code;
    row.acceptedLanguage = attempt.language;
  }
  const stageProgress = [...rows.filter(r => r.stageIndex !== index), row].sort((a, b) => a.stageIndex - b.stageIndex);
  const deepest = stageProgress[stageProgress.length - 1];
  const stagesCompleted = completedStages(problem, stageProgress);
  return {
    stageProgress, stagesCompleted, deepestStageIndex: deepest.stageIndex,
    stageTiers: stageProgress.map(r => tierOfPassRate(r.correctnessScore)),
    code: deepest.best.code, language: deepest.best.language, testResults: deepest.best.testResults,
    attempts: deepest.attempts, correctnessScore: deepest.correctnessScore,
    correctnessTier: tierOfPassRate(deepest.correctnessScore),
    correctnessGatePassed: stagesCompleted === problem.stages?.length,
    status: stagesCompleted > 0 || deepest.correctnessScore > 0 ? 'submitted' : 'failed_gate',
    submittedAt: deepest.best.createdAt, gradedTestsVersion: problem.testsVersion ?? 0,
    attemptNo: attempts.length + 1, stagePassed: stagePassed(problem, stageProgress, index),
  };
}
