import { stagesSchema } from './problemStages';
import { expectsSomeOutput, NO_EXPECTED_OUTPUT_ERROR } from '@/lib/problemSchemas';
import { CHALLENGE_LANGUAGE_VALUES } from './challengeLanguages';
import { acquireRunnerSlot } from './executionSlots';
import { RunnerError, runnerErrorBody } from './runner/index';
import { gradeCodeAgainstProblem } from './submissionGrading';
import { assertAuthorable, buildVariantForStudent } from './variantInstances';
import type { StageProblem } from './stageStore';

/** Verify every stage under one execution slot; no client verification flag is trusted. */
export async function verifyStageDefinitions(problem: StageProblem, input: unknown) {
  const parsed = stagesSchema.safeParse(input);
  if (!parsed.success || problem.problemFormat !== 'coding' || (problem.gradingMode && problem.gradingMode !== 'stdin_stdout')) {
    return { ok: false as const, status: 400, error: 'Stages require valid stdin/stdout coding content with visible and hidden tests.' };
  }
  const stages = parsed.data;
  for (const stage of stages) {
    if (!stage.referenceSolution || !stage.referenceLanguage || !CHALLENGE_LANGUAGE_VALUES.includes(stage.referenceLanguage) ||
      !(problem.enabledLanguages ?? [problem.language]).includes(stage.referenceLanguage) ||
      !Object.keys(stage.starterCode).length || Object.keys(stage.starterCode).some(language => !(problem.enabledLanguages ?? [problem.language]).includes(language))) {
      return { ok: false as const, status: 400, error: 'Each stage needs a reference and starter code in an enabled language.' };
    }
    if (problem.seededVariants?.enabled) {
      const invalid = assertAuthorable({ ...problem, ...stage });
      if (invalid) return { ok: false as const, status: 400, error: invalid };
    } else if (!expectsSomeOutput(stage.testCases)) {
      return { ok: false as const, status: 400, error: NO_EXPECTED_OUTPUT_ERROR };
    }
  }
  const release = await acquireRunnerSlot();
  if (!release) return { ok: false as const, status: 503, error: 'The code runner is busy. Try again shortly.' };
  try {
    for (let index = 0; index < stages.length; index++) {
      const stage = stages[index];
      const spec = { ...problem, ...stage, gradingMode: 'stdin_stdout' };
      if (problem.seededVariants?.enabled) {
        await buildVariantForStudent({ ...spec, _id: String(problem._id ?? 'authoring') }, 'authoring-check');
      } else {
        const result = await gradeCodeAgainstProblem(spec, stage.referenceSolution!, stage.referenceLanguage!);
        if (result.passedCases !== result.totalCases) return { ok: false as const, status: 400, error: `Stage ${index + 1} reference failed verification.` };
      }
    }
    return { ok: true as const, stages };
  } catch (error) {
    // The runner failing is not the author's fault: say so, with the runner's status.
    if (error instanceof RunnerError) {
      const { status, body } = runnerErrorBody(error);
      return { ok: false as const, status, error: body.error };
    }
    return { ok: false as const, status: 400, error: 'Stage reference verification failed.' };
  } finally { await release(); }
}
