import crypto from 'crypto';
import mongoose from 'mongoose';
import Problem, { type ProblemDocument } from '@/models/problem';
import Submission from '@/models/submission';
import TestSession, { type ITestSession } from '@/models/testSession';
import User from '@/models/user';
import { displayOutput, outputsMatch, runTests, RunnerError, runVerdict, type RunResult, type RunTestsRequest } from '@/lib/runner/index';
import { acquireRunnerSlot } from '@/lib/executionSlots';
import { SLOT_LEASE_MS } from '@/lib/executionSlotPolicy';
import { sessionDeadlineMs } from '@/lib/challengeSchedule';
import type { Verdict } from '@/lib/judgeVerdict';
import { buildJavaHarness } from '@/lib/function-grading/java-harness-template';
import { compareFunctionOutput } from '@/lib/function-grading/compare-output';
import { syncSubmission } from '@/lib/graphSync';
import { isWorkspaceKind, workspaceRun, WRONG_FILES } from '@/lib/workspace';
import { recordGrade } from '@/lib/gradingAudit';
import { loadStudentStageProblem, saveStageAttempt, type StageProblem } from '@/lib/stageStore';
import { StageAttemptsError, StageUnavailableError } from '@/lib/stageGrading';
import { loadStudentVariantProblem } from '@/lib/variantInstanceStore';
import { buildAttemptPushUpdate, maxAttemptsFor, statusForPassRate, type NewAttempt } from '@/lib/submissionAttempts';

export const AUTO_PROMOTION_MESSAGE =
  'Your test was auto-submitted from your last saved draft after your connection was lost';

export function getVariantIdForStudent(
  studentId: string,
  problemId: string,
  variants: any[]
): string | null {
  const validVariants = (variants || []).filter((v) => !v.generationFailed);
  if (validVariants.length === 0) return null;
  const hash = crypto.createHash('sha256').update(`${studentId}:${problemId}`).digest('hex');
  const index = parseInt(hash.slice(0, 8), 16) % validVariants.length;
  return validVariants[index].variantId;
}

/** The student has used every attempt this problem allows. */
export class AttemptLimitError extends Error {
  readonly maxAttempts: number;
  constructor(maxAttempts: number) {
    super(maxAttempts === 1 ? 'You have already submitted to this problem.' : `You have used all ${maxAttempts} attempts for this problem.`);
    this.maxAttempts = maxAttempts;
  }
}

export interface GradeSubmissionParams {
  problem: ProblemDocument | any;
  studentId: string;
  code: string;
  language?: string | null;
  autoPromoted?: boolean;
  autoPromotionReason?: string | null;
}

/** Seconds, as the editor shows it; the runner measures milliseconds. */
function seconds(result: RunResult): number | null {
  return result.runtimeMs === null ? null : result.runtimeMs / 1000;
}

/** What the editor shows as the program's output: the compiler's for a compile error. */
function shownOutput(result: RunResult): string {
  return result.compileError ? result.stderr : displayOutput(result);
}

type RunTestsFn = (request: RunTestsRequest) => Promise<RunResult[]>;

/**
 * Run code against every test case of a coding problem (sample and hidden) in
 * one runner sandbox. Shared by Submit, auto-submit, re-grading and reference
 * verification so all grade the same way. A runner failure throws RunnerError
 * before anything is recorded, so the caller can answer 503 and the student can
 * safely resubmit.
 */
export async function gradeCodeAgainstProblem(
  problem: ProblemDocument | any,
  code: string,
  language: string,
  { run = runTests as RunTestsFn }: { run?: RunTestsFn } = {},
) {
  type GradedCase = {
    input: string;
    expectedOutput: string;
    actualOutput: string;
    passed: boolean;
    hidden: boolean;
    time: number | null;
    memory: number | null;
    verdict: Verdict;
  };

  const isFunctionSignature = problem.gradingMode === 'function_signature';
  let testResults: GradedCase[];

  // Every case of a submission shares one sandbox, so a program can keep what it
  // reads in one case and print it in a later one. Only visible cases' output
  // reaches the student, so they all run before any hidden case is on disk.
  const runVisibleFirst = async (request: Parameters<RunTestsFn>[0], cases: Array<{ hidden?: boolean }>) => {
    const order = cases.map((_, index) => index).sort((a, b) => Number(Boolean(cases[a].hidden)) - Number(Boolean(cases[b].hidden)));
    const ran = await run({ ...request, programs: order.map((index) => request.programs[index]) });
    const results: typeof ran = [];
    order.forEach((index, position) => { results[index] = ran[position]; });
    return results;
  };

  if (isFunctionSignature) {
    const cases: any[] = problem.functionTestCases || [];
    const programs = cases.map((tc) => ({
      code: buildJavaHarness({
        functionName: problem.functionName,
        parameters: problem.parameters || [],
        returnType: problem.returnType,
        studentCode: code,
        testCaseInputsJson: JSON.stringify(tc.inputs),
      }),
      stdin: '',
    }));
    const runs = programs.length ? await runVisibleFirst({ language: 'java', programs }, cases) : [];
    testResults = cases.map((tc, index) => {
      const result = runs[index];
      const verdict = runVerdict(result, compareFunctionOutput(problem.returnType, result.stdout.trimEnd(), tc.expectedOutput));
      return {
        input: JSON.stringify(tc.inputs),
        expectedOutput: JSON.stringify(tc.expectedOutput),
        actualOutput: shownOutput(result),
        passed: verdict === 'passed',
        hidden: tc.hidden ?? false,
        time: seconds(result),
        memory: null,
        verdict,
      };
    });
  } else {
    const cases: any[] = problem.testCases || [];
    // Null only for a workspace challenge whose files were not sent: nothing runs.
    const plan = isWorkspaceKind(problem.templateKind)
      ? workspaceRun(problem, code, language, cases)
      : { language, programs: cases.map((tc) => ({ code, stdin: tc.input ?? '' })) };
    const runs = plan && cases.length ? await runVisibleFirst(plan, cases) : [];
    testResults = cases.map((tc, index) => {
      const result = runs[index];
      const verdict: Verdict = result ? runVerdict(result, outputsMatch(result.stdout, tc.expectedOutput)) : 'compilation_error';
      return {
        input: tc.input,
        expectedOutput: tc.expectedOutput,
        actualOutput: result ? shownOutput(result) : WRONG_FILES,
        passed: verdict === 'passed',
        hidden: tc.hidden ?? false,
        time: result ? seconds(result) : null,
        memory: null,
        verdict,
      };
    });
  }

  const totalCases = testResults.length;
  const passedCases = testResults.filter((r) => r.passed).length;
  const correctnessScore = totalCases > 0 ? passedCases / totalCases : 0;
  const correctnessGatePassed = correctnessScore === 1;
  return { testResults, totalCases, passedCases, correctnessScore, correctnessGatePassed };
}

export async function gradeAndCreateCodingSubmission({
  problem,
  studentId,
  code,
  language,
  autoPromoted = false,
  autoPromotionReason = null,
}: GradeSubmissionParams) {
  const submittedCode = code;
  const submittedLanguage = language || problem.language || 'python';
  const problemId = problem._id.toString();
  const { testResults, totalCases, passedCases, correctnessScore, correctnessGatePassed } =
    await gradeCodeAgainstProblem(problem, submittedCode, submittedLanguage);

  const cap = maxAttemptsFor(problem);
  const now = new Date();
  const attempt: NewAttempt = {
    code: submittedCode,
    language: submittedLanguage,
    testResults,
    passRate: correctnessScore,
    createdAt: now,
  };
  const match = {
    problemId: new mongoose.Types.ObjectId(problemId),
    studentId: new mongoose.Types.ObjectId(studentId),
  };

  let submission: any = null;
  let attemptNo = 1;
  let improved = true;

  if (Number.isInteger(problem.stageIndex)) {
    const saved = await saveStageAttempt(problem, studentId, attempt, cap);
    submission = saved.submission;
    attemptNo = saved.attemptNo;
    improved = saved.improved;
  }

  if (!submission && !await Submission.exists(match)) {
    try {
      const created = await Submission.create({
        ...match,
        code: submittedCode,
        language: submittedLanguage,
        testResults,
        correctnessScore,
        correctnessGatePassed,
        status: statusForPassRate(correctnessScore),
        attempts: [{ ...attempt, attemptNo: 1 }],
        submittedAt: now,
        gradedTestsVersion: problem.testsVersion ?? 0,
        problemVariantId: getVariantIdForStudent(studentId, problemId, problem.variants),
        autoPromoted,
        autoPromotionReason: autoPromoted ? (autoPromotionReason || AUTO_PROMOTION_MESSAGE) : null,
      });
      submission = created.toObject();
    } catch (err: any) {
      // A concurrent first attempt won the insert; record this one as a resubmit below.
      if (err?.code !== 11000) throw err;
    }
  }

  if (!submission) {
    const { filter, pipeline } = buildAttemptPushUpdate(match, attempt, cap);
    const updated = await (Submission.collection as any).findOneAndUpdate(filter, pipeline, { returnDocument: 'after' });
    if (!updated) throw new AttemptLimitError(cap);
    submission = updated;
    attemptNo = Array.isArray(updated.attempts) ? updated.attempts.length : 1;
    improved = new Date(updated.submittedAt).getTime() === now.getTime();
  }

  // Every grade is recorded, improved or not: the point of the log is that a
  // company can see each grade this work was given, not only the best one. The
  // actor is the student in both paths — Submit is their own request, and
  // auto-submission grades their own saved draft on their behalf.
  await recordGrade({
    submissionId: submission._id,
    submissionKind: 'coding',
    problemId,
    studentId,
    trigger: autoPromoted ? 'auto_promotion' : 'student_submit',
    triggeredBy: studentId,
    triggeredByRole: 'student',
    attemptNo,
    testsVersion: problem.testsVersion ?? 0,
    stageIndex: problem.stageIndex ?? null,
    language: submittedLanguage,
    passedCases,
    totalCases,
    passRate: correctnessScore,
    cases: testResults,
  });

  if (improved) {
    // Async Neo4j graph sync (best effort)
    syncSubmission({
      id: String(submission._id),
      studentId,
      problemId,
      aiScore: null,
      rank: null,
      submittedAt: submission.submittedAt,
    }).catch((err: unknown) => {
      console.error('Neo4j graph sync failed for submission:', err);
    });
  }

  return {
    submission,
    testResults,
    correctnessScore,
    correctnessGatePassed,
    passedCases,
    totalCases,
    attemptNo,
    maxAttempts: cap,
    improved,
  };
}

/**
 * Evaluates a single TestSession document for auto-promotion.
 * Condition: now > deadline + 5 minutes AND status === 'active'.
 */
export async function autoPromoteTestSession(testSession: ITestSession) {
  if (testSession.status !== 'active') {
    return { promoted: false, status: testSession.status };
  }

  const scheduled = await Problem.findById(testSession.problemId).select('closesAt').lean() as { closesAt?: Date | null } | null;
  const deadlineMs = sessionDeadlineMs(testSession.startedAt, testSession.timeLimitMinutes, scheduled?.closesAt);
  const promotionThresholdMs = deadlineMs + 5 * 60 * 1000; // deadline + 5 minutes
  const now = Date.now();

  if (now <= promotionThresholdMs) {
    // Has not reached deadline + 5 minutes yet
    return { promoted: false, status: 'active', remainingBeforePromotionMs: promotionThresholdMs - now };
  }

  // If no autosaved draft exists at all, mark expired without creating a submission
  if (!testSession.draftCode || !testSession.draftCode.trim()) {
    testSession.status = 'expired';
    await testSession.save();
    return { promoted: false, status: 'expired', reason: 'No autosave draft was recorded' };
  }

  // Load problem details
  let problem = await Problem.findById(testSession.problemId).select('+stages').lean() as unknown as StageProblem | null;
  if (!problem) {
    testSession.status = 'expired';
    await testSession.save();
    return { promoted: false, status: 'expired', error: 'Problem not found' };
  }

  // Check if a submission already exists for this problem + student (idempotency guard)
  const existingSub = await Submission.findOne({
    problemId: testSession.problemId,
    studentId: testSession.studentId,
  });

  if (existingSub && !problem.stages?.length) {
    await closeTestSession(testSession._id, existingSub._id);
    return { promoted: false, status: 'submitted', submission: existingSub };
  }

  if (problem.stages?.length) {
    const student = await User.findById(testSession.studentId).select('collegeId emailVerified').lean() as { collegeId?: string; emailVerified?: boolean } | null;
    try {
      problem = await loadStudentStageProblem(problem, { userId: String(testSession.studentId), collegeId: student?.collegeId, emailVerified: student?.emailVerified }, testSession.draftStageIndex ?? 0);
      if (existingSub && (problem.stageAttemptsUsed ?? 0) >= maxAttemptsFor(problem)) {
        await closeTestSession(testSession._id, existingSub._id);
        return { promoted: false, status: 'submitted', submission: existingSub };
      }
      problem = await loadStudentVariantProblem(problem, String(testSession.studentId));
    } catch (error) {
      if (!(error instanceof StageUnavailableError)) throw error;
      testSession.status = 'expired';
      await testSession.save();
      return { promoted: false, status: 'expired' };
    }
  }

  // One request promotes at a time: claim the session atomically. A claim older
  // than the runner slot lease is treated as abandoned (the claimer crashed).
  const claimedAt = new Date();
  const claimed = await TestSession.findOneAndUpdate(
    {
      _id: testSession._id,
      status: 'active',
      $or: [{ promotionClaimedAt: null }, { promotionClaimedAt: { $lt: new Date(claimedAt.getTime() - SLOT_LEASE_MS) } }],
    },
    { $set: { promotionClaimedAt: claimedAt } },
    { new: true },
  );
  if (!claimed) return { promoted: false, status: 'active', reason: 'Another request is submitting this test' };

  // Grading uses a shared runner slot like Run and Submit; when none is free the
  // session stays active and the next request retries.
  const releaseSlot = await acquireRunnerSlot();
  if (!releaseSlot) {
    await TestSession.updateOne({ _id: testSession._id, promotionClaimedAt: claimedAt }, { $set: { promotionClaimedAt: null } });
    return { promoted: false, status: 'active', reason: 'Code runner busy; will retry' };
  }

  let submission;
  try {
    ({ submission } = await gradeAndCreateCodingSubmission({
      problem,
      studentId: testSession.studentId.toString(),
      code: testSession.draftCode,
      language: testSession.draftLanguage || problem.language || 'python',
      autoPromoted: true,
      autoPromotionReason: AUTO_PROMOTION_MESSAGE,
    }));
  } catch (err) {
    await TestSession.updateOne({ _id: testSession._id, promotionClaimedAt: claimedAt }, { $set: { promotionClaimedAt: null } });
    if (err instanceof AttemptLimitError || err instanceof StageAttemptsError) {
      // A submission landed concurrently; the session belongs to it.
      const landed = await Submission.findOne({ problemId: testSession.problemId, studentId: testSession.studentId }).select('_id').lean();
      if (landed) await closeTestSession(testSession._id, (landed as any)._id);
      return { promoted: false, status: 'submitted' };
    }
    // The runner failed, so nothing was graded: the session stays active and the next request retries.
    if (err instanceof RunnerError) return { promoted: false, status: 'active', reason: 'Code runner unavailable; will retry' };
    throw err;
  } finally {
    await releaseSlot();
  }

  const closed = await closeTestSession(testSession._id, submission._id, { autoPromoted: true, autoPromotedAt: new Date() });

  return {
    promoted: true,
    status: 'submitted',
    submission,
    testSession: closed ?? testSession,
  };
}

/**
 * Mark an active timed session submitted for a graded submission. Atomic, so a
 * session is closed once, and only after a submission exists.
 */
export async function closeTestSession(sessionId: unknown, submissionId: unknown, extra: Record<string, unknown> = {}) {
  return TestSession.findOneAndUpdate(
    { _id: sessionId, status: 'active' },
    { $set: { status: 'submitted', submittedAt: new Date(), submissionId, ...extra } },
    { new: true },
  );
}

/**
 * Opportunistic check for a student's active test sessions.
 * Can be strictly scoped to a specific problem.
 */
export async function checkAndPromoteStudentSessions({
  studentId,
  problemId,
}: {
  studentId: string;
  problemId?: string;
}) {
  const query: Record<string, any> = {
    studentId: new mongoose.Types.ObjectId(studentId),
    status: 'active',
  };

  if (problemId) {
    query.problemId = new mongoose.Types.ObjectId(problemId);
  }
  const activeSessions = await TestSession.find(query);
  const results = [];

  for (const session of activeSessions) {
    const outcome = await autoPromoteTestSession(session);
    results.push(outcome);
  }

  return results;
}
