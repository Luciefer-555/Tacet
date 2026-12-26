import { z } from 'zod';
import { tierOfPassRate } from '@/lib/correctnessTier';
import { Types } from 'mongoose';
import Problem from '@/models/problem';
import Submission from '@/models/submission';
import type { AccessUser } from '@/lib/access';
import { ownedProblemFilter } from '@/lib/scope';
import { gradeCodeAgainstProblem } from '@/lib/submissionGrading';
import { recordGrade } from '@/lib/gradingAudit';
import { acquireRunnerSlot } from '@/lib/executionSlots';
import { RunnerError, runnerErrorBody } from '@/lib/runner/index';
import { SLOT_LEASE_MS } from '@/lib/executionSlotPolicy';
import { bestAttemptOf, MAX_ATTEMPTS_CEILING, statusForPassRate } from '@/lib/submissionAttempts';
import { expectsSomeOutput, functionTestCasesSchema, NO_EXPECTED_OUTPUT_ERROR, stdinTestCasesSchema } from '@/lib/problemSchemas';
import { REFERENCE_FAILED, REFERENCE_REQUIRED, recordExpectedOutputs, verifyReferenceSolution } from '@/lib/referenceVerification';
import { verifySeededVariants } from '@/lib/publishGate';
import { AI_ROUND_NOT_ALLOWED, aiAssistedAllowed, startingCodeProblem, STARTING_CODE_PASSES, templateOf } from '@/lib/problemTemplates';
import { isWorkspaceKind } from '@/lib/workspace';
import { workspaceCases, type WorkspaceCase } from '@/lib/workspaceChallenge';
import { SCHEDULE_ORDER_ERROR, scheduleFieldsSchema, scheduleOutOfOrder } from '@/lib/challengeSchedule';
import {
  seededVariantsEditSchema,
  skipsReferenceVerification,
  variantEditRefusal,
  variantsInvalidatedBy,
} from '@/lib/seededVariantAuthoring';
import { injectionEditRefusal, injectionTestCaseOverride } from '@/lib/promptInjectionAuthoring';
import { hintsEditRefusal, HINT_TEXT_MAX_CHARS, MAX_HINT_TIERS } from '@/lib/hints';
import { dropVariantInstances } from '@/lib/variantInstanceStore';
import { stagesSchema } from '@/lib/problemStages';
import { verifyStageDefinitions } from '@/lib/stageAuthoring';

/** Fields a challenge owner may change after publishing. Unknown fields are rejected. */
export const challengeEditSchema = z.object({
  stages: stagesSchema.optional(),
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().min(1).max(20_000).optional(),
  testCases: stdinTestCasesSchema.optional(),
  functionTestCases: functionTestCasesSchema.optional(),
  timeLimit: z.number().int().min(1).max(600).nullable().optional(),
  maxAttempts: z.number().int().min(1).max(MAX_ATTEMPTS_CEILING).optional(),
  opensAt: scheduleFieldsSchema.shape.opensAt,
  closesAt: scheduleFieldsSchema.shape.closesAt,
  seededVariants: seededVariantsEditSchema.optional(),
  // The AI-assisted round (spec 4). A flag only; the stages and the prompt log
  // live per student in models/aiRound.ts.
  aiRound: z.object({ enabled: z.boolean() }).strict().optional(),
  // The prompt-injection challenge (spec 5). A flag only: turning it on makes
  // the corpus in lib/promptInjection.ts this challenge's test cases.
  promptInjection: z.object({ enabled: z.boolean() }).strict().optional(),
  // The hint bulb (spec 6). The tier numbering is checked by validateHintTiers,
  // which hintsEditRefusal runs: Zod only bounds the shape and the sizes.
  hints: z.object({
    enabled: z.boolean(),
    tiers: z.array(z.object({
      tier: z.number().int().min(1).max(MAX_HINT_TIERS),
      text: z.string().trim().min(1).max(HINT_TEXT_MAX_CHARS),
    }).strict()).max(MAX_HINT_TIERS),
  }).strict().optional(),
}).strict().refine((edit) => Object.keys(edit).length > 0, 'Nothing to change.');

export type ChallengeEdit = z.infer<typeof challengeEditSchema>;

type Owner = Pick<AccessUser, 'userId' | 'role' | 'collegeId' | 'companyId'>;

/** A coding challenge this reviewer owns (lib/scope ownedProblemFilter), or null. */
export async function findOwnedChallenge(user: Owner, problemId: string) {
  const ownerScope = ownedProblemFilter(user);
  if (!ownerScope || !Types.ObjectId.isValid(problemId)) return null;
  // The reference solution is loaded only to re-verify edited tests; routes never return it.
  return Problem.findOne({ _id: problemId, problemFormat: 'coding', ...ownerScope })
    .select('+referenceSolution +referenceLanguage +stages')
    .lean() as Promise<any>;
}

/** Submissions graded against older tests than the challenge has now. */
export function staleSubmissionFilter(problem: { _id: unknown; testsVersion?: number }) {
  return { problemId: problem._id, gradedTestsVersion: { $ne: problem.testsVersion ?? 0 } };
}

type EditRefusal = { refused: true; status: number; body: Record<string, unknown> };

/**
 * Apply an owner's edit. Changing test cases bumps testsVersion, which makes every
 * existing submission stale until it is re-graded. New tests must pass the stored
 * reference solution, when the challenge has one. Returns a refusal otherwise.
 */
export async function applyChallengeEdit(problem: any, edit: ChallengeEdit) {
  // Only a template that offers the AI assistant may have it on (lib/problemTemplates.ts).
  if (edit.aiRound?.enabled && !aiAssistedAllowed(problem)) return { refused: true, status: 400, body: AI_ROUND_NOT_ALLOWED } as EditRefusal;
  const template = templateOf(problem);
  // A multi-file challenge (D-77) records its expected outputs from a run, so nothing that supplies its own applies.
  const workspace = isWorkspaceKind(problem.templateKind);
  if (workspace && (edit.stages || edit.promptInjection?.enabled)) return { refused: true, status: 400, body: { success: false, error: 'This kind of challenge is checked by what its run prints, with no stages or injection tests.' } } as EditRefusal;
  if (workspace && edit.testCases) {
    const cases = workspaceCases(problem.templateKind, edit.testCases);
    if (typeof cases === 'string') return { refused: true, status: 400, body: { success: false, error: cases } } as EditRefusal;
    edit.testCases = cases;
  }
  if (edit.seededVariants?.enabled && !template?.seededVariants) return { refused: true, status: 400, body: { success: false, error: 'This kind of challenge gives every student the same numbers.' } } as EditRefusal;
  if (edit.stages && template?.startsFromCode) return { refused: true, status: 400, body: { success: false, error: 'This kind of challenge cannot have stages.' } } as EditRefusal;
  if ((problem.stages?.length || edit.stages) && edit.promptInjection?.enabled) return { refused: true, status: 400, body: { success: false, error: 'Prompt-injection challenges use their own tests and cannot have ordered coding stages.' } } as EditRefusal;
  if ((problem.stages?.length || edit.stages) && (edit.stages || edit.testCases || edit.functionTestCases || edit.seededVariants)) {
    if (!edit.stages) return { refused: true, status: 400, body: { success: false, error: 'Edit the ordered stages together.' } } as EditRefusal;
    if (await Submission.exists({ problemId: problem._id })) return { refused: true, status: 409, body: { success: false, error: 'Stages with submissions cannot be replaced. Create a new problem.' } } as EditRefusal;
    const checked = await verifyStageDefinitions({ ...problem, ...edit }, edit.stages);
    if (!checked.ok) return { refused: true, status: checked.status, body: { success: false, error: checked.error } } as EditRefusal;
    edit.stages = checked.stages;
  }
  const isFunction = problem.gradingMode === 'function_signature';
  if ((isFunction && edit.testCases) || (!isFunction && edit.functionTestCases)) {
    return { refused: true, status: 400, body: { success: false, error: 'These test cases do not match the challenge grading mode.' } } as EditRefusal;
  }
  const opensAt = edit.opensAt !== undefined ? edit.opensAt : problem.opensAt;
  const closesAt = edit.closesAt !== undefined ? edit.closesAt : problem.closesAt;
  if (scheduleOutOfOrder(opensAt, closesAt)) {
    return { refused: true, status: 400, body: { success: false, error: SCHEDULE_ORDER_ERROR } } as EditRefusal;
  }
  // Refused while the owner is still editing, because every one of these
  // failures would otherwise surface as a student unable to open the challenge.
  const variantRefusal = variantEditRefusal(problem, edit);
  if (variantRefusal) {
    return { refused: true, status: variantRefusal.status, body: variantRefusal.body } as EditRefusal;
  }
  const injectionRefusal = injectionEditRefusal(problem, edit);
  if (injectionRefusal) {
    return { refused: true, status: injectionRefusal.status, body: injectionRefusal.body } as EditRefusal;
  }
  const hintRefusal = hintsEditRefusal(problem, edit);
  if (hintRefusal) {
    return { refused: true, status: hintRefusal.status, body: hintRefusal.body } as EditRefusal;
  }

  // Tests are published only when a real solution has produced their answers. A
  // challenge from before that rule has no stored solution, so its tests stay as they are.
  if ((edit.testCases || edit.functionTestCases) && !problem.referenceSolution) {
    return { refused: true, status: 400, body: { success: false, code: 'REFERENCE_REQUIRED', error: REFERENCE_REQUIRED } } as EditRefusal;
  }

  if (edit.testCases && template?.startsFromCode) {
    const missing = startingCodeProblem(template, { enabledLanguages: problem.enabledLanguages ?? [], gradingMode: problem.gradingMode, starterCode: problem.starterCode, testCases: edit.testCases });
    if (missing) return { refused: true, status: 400, body: { success: false, code: 'STARTING_CODE_REQUIRED', error: missing } } as EditRefusal;
  }

  // On a seeded challenge the stored expected outputs are templates, so running
  // the reference against them would always fail. Sample variants are built by
  // running it instead, and each student's own variant when they open it.
  const seeded = skipsReferenceVerification(problem, edit);
  if (edit.testCases && !seeded && !workspace && !expectsSomeOutput(edit.testCases)) return { refused: true, status: 400, body: { success: false, error: NO_EXPECTED_OUTPUT_ERROR } } as EditRefusal;
  if (seeded && !edit.stages && (edit.seededVariants || edit.testCases || edit.description !== undefined)) {
    const variants = await verifySeededVariants({ ...problem, ...edit });
    if (!variants.ok) {
      if (variants.busy) {
        return { refused: true, status: 503, body: { success: false, code: 'EXECUTION_BUSY', error: 'The code runner is busy. Try again in a few seconds.' } } as EditRefusal;
      }
      if ('runnerError' in variants) {
        const { status, body } = runnerErrorBody(variants.runnerError);
        return { refused: true, status, body } as EditRefusal;
      }
      return { refused: true, status: 400, body: { success: false, code: 'REFERENCE_FAILED', error: variants.error } } as EditRefusal;
    }
  }
  if ((edit.testCases || edit.functionTestCases) && !seeded) {
    const referenceLanguage = problem.referenceLanguage || problem.language || 'python';
    const verification = workspace
      ? await recordExpectedOutputs({ ...problem, testCases: edit.testCases! }, problem.referenceSolution, referenceLanguage)
      : await verifyReferenceSolution(
        { ...problem, ...(edit.testCases ? { testCases: edit.testCases } : {}), ...(edit.functionTestCases ? { functionTestCases: edit.functionTestCases } : {}) },
        problem.referenceSolution,
        referenceLanguage,
      );
    if (verification.busy) {
      return { refused: true, status: 503, body: { success: false, code: 'EXECUTION_BUSY', error: 'The code runner is busy. Try again in a few seconds.' } } as EditRefusal;
    }
    if ('runnerError' in verification) {
      const { status, body } = runnerErrorBody(verification.runnerError);
      return { refused: true, status, body } as EditRefusal;
    }
    if (!verification.allPassed) {
      return { refused: true, status: 400, body: { success: false, code: 'REFERENCE_FAILED', error: REFERENCE_FAILED, results: verification.results } } as EditRefusal;
    }
    if (workspace && 'testCases' in verification) edit.testCases = verification.testCases as WorkspaceCase[];
    // The new tests must still leave something to fix.
    if (edit.testCases && template?.startsFromCode) {
      const language = problem.enabledLanguages[0];
      const starting = await verifyReferenceSolution({ ...problem, testCases: edit.testCases }, problem.starterCode[language], language);
      if (starting.busy) {
        return { refused: true, status: 503, body: { success: false, code: 'EXECUTION_BUSY', error: 'The code runner is busy. Try again in a few seconds.' } } as EditRefusal;
      }
      if ('runnerError' in starting) {
        const { status, body } = runnerErrorBody(starting.runnerError);
        return { refused: true, status, body } as EditRefusal;
      }
      if (starting.allPassed) return { refused: true, status: 400, body: { success: false, code: 'STARTING_CODE_PASSES', error: STARTING_CODE_PASSES } } as EditRefusal;
    }
  }

  const set: Record<string, unknown> = {};
  if (edit.stages) set.stages = edit.stages;
  for (const key of ['title', 'description', 'testCases', 'functionTestCases', 'timeLimit', 'maxAttempts', 'seededVariants', 'aiRound', 'promptInjection', 'hints'] as const) {
    if (edit[key] !== undefined) set[key] = edit[key];
  }
  for (const key of ['opensAt', 'closesAt'] as const) {
    if (edit[key] !== undefined) set[key] = edit[key] === null ? null : new Date(edit[key] as string);
  }
  // On a prompt-injection challenge the harden phase's cases are ours, so they
  // are written here rather than taken from the edit.
  const injectionCases = injectionTestCaseOverride(problem, edit);
  if (injectionCases) set.testCases = injectionCases;

  const testsChanged = edit.stages !== undefined || edit.testCases !== undefined || edit.functionTestCases !== undefined || injectionCases !== null;
  const updated = await Problem.findOneAndUpdate(
    { _id: problem._id },
    { $set: set, ...(testsChanged ? { $inc: { testsVersion: 1 } } : {}) },
    { new: true },
  ).lean() as any;
  // Stored variants describe the statement, inputs and slots they were built
  // from. Once any of those change they describe a challenge that no longer
  // exists, so they go and are rebuilt on each student's next open.
  const variantsDropped = edit.stages || variantsInvalidatedBy(problem, edit) ? await dropVariantInstances(problem._id) : 0;
  const staleSubmissions = updated ? await Submission.countDocuments(staleSubmissionFilter(updated)) : 0;
  return { refused: false as const, problem: updated, testsChanged, staleSubmissions, variantsDropped };
}

/**
 * Re-grade stale submissions until the time budget runs out. Each submission is
 * claimed atomically and graded through a shared runner slot; every attempt is
 * re-graded with the current tests and the best attempt recomputed. A submission
 * that was ranked keeps its AI score but is marked rankStale and returns to the
 * ranking queue. Callers repeat until nothing remains.
 *
 * `actor` is the owner who asked for the re-grade. It is required rather than
 * inferred, because the grading audit log has to name who changed a student's
 * grade, and the owner is not the student.
 */
export async function regradeStaleSubmissions(
  problem: any,
  actor: { userId: string; role: string },
  budgetMs = 15_000,
) {
  const version = problem.testsVersion ?? 0;
  const deadline = Date.now() + budgetMs;
  let regraded = 0;
  let busy = false;

  while (Date.now() < deadline) {
    const claimedAt = new Date();
    const claimed = await Submission.findOneAndUpdate(
      {
        ...staleSubmissionFilter(problem),
        $or: [{ regradeClaimedAt: null }, { regradeClaimedAt: { $lt: new Date(claimedAt.getTime() - SLOT_LEASE_MS) } }],
      },
      { $set: { regradeClaimedAt: claimedAt } },
      { new: true },
    ).lean() as any;
    if (!claimed) break;

    const release = () => Submission.updateOne({ _id: claimed._id, regradeClaimedAt: claimedAt }, { $set: { regradeClaimedAt: null } });
    const releaseSlot = await acquireRunnerSlot();
    if (!releaseSlot) { await release(); busy = true; break; }

    try {
      // Documents from before attempts[] existed hold one attempt in their top-level fields.
      const previous: any[] = Array.isArray(claimed.attempts) && claimed.attempts.length
        ? claimed.attempts
        : [{ attemptNo: 1, code: claimed.code, language: claimed.language, createdAt: claimed.submittedAt }];
      const attempts = [];
      for (const attempt of previous) {
        const language = attempt.language || problem.language || 'python';
        const graded = await gradeCodeAgainstProblem(problem, attempt.code ?? '', language);
        attempts.push({
          attemptNo: attempt.attemptNo, code: attempt.code ?? '', language,
          testResults: graded.testResults, passRate: graded.correctnessScore, createdAt: attempt.createdAt,
        });
      }
      const best = bestAttemptOf(attempts)!;
      const wasRanked = claimed.aiScore !== null && claimed.aiScore !== undefined;
      // Written only if the student did not resubmit meanwhile (updatedAt unchanged).
      const written = await Submission.updateOne(
        { _id: claimed._id, regradeClaimedAt: claimedAt, updatedAt: claimed.updatedAt },
        {
          $set: {
            attempts,
            code: best.code,
            explainScore: null,
            language: best.language,
            testResults: best.testResults,
            correctnessScore: best.passRate,
            correctnessTier: tierOfPassRate(best.passRate),
            correctnessGatePassed: best.passRate === 1,
            status: statusForPassRate(best.passRate),
            submittedAt: best.createdAt,
            rankStale: Boolean(claimed.rankStale) || wasRanked,
            gradedTestsVersion: version,
            regradeClaimedAt: null,
          },
        },
      );
      if (written.modifiedCount === 1) {
        regraded += 1;
        // Appended, so the grade this replaced stays readable. The record names the
        // owner who re-graded, not the student whose work it is.
        const passedCases = best.testResults.filter((result: { passed?: boolean }) => result.passed).length;
        await recordGrade({
          submissionId: claimed._id,
          submissionKind: 'coding',
          problemId: problem._id,
          studentId: claimed.studentId,
          trigger: 'mentor_regrade',
          triggeredBy: actor.userId,
          triggeredByRole: actor.role,
          attemptNo: best.attemptNo ?? null,
          testsVersion: version,
          language: best.language,
          passedCases,
          totalCases: best.testResults.length,
          passRate: best.passRate,
          cases: best.testResults,
        });
      } else {
        await release();
      }
    } catch (error) {
      await release();
      // The runner failed, so this submission keeps its old grade and the owner is told to retry.
      if (error instanceof RunnerError) { busy = true; break; }
      throw error;
    } finally {
      await releaseSlot();
    }
  }

  const remaining = await Submission.countDocuments(staleSubmissionFilter(problem));
  return { regraded, remaining, busy };
}
