/**
 * The rule for publishing a challenge whose numbers change per student: its
 * reference solution must run, in the sandbox, on the variants it will produce.
 *
 * Every student's own variant is still built by running the reference solution
 * when they open the challenge (lib/variantInstances.ts), so an expected output
 * is never guessed. This check only moves the failure to the author, who can
 * fix it, from the first student, who cannot.
 */

import { acquireRunnerSlot } from './executionSlots';
import { RunnerError, type RunResult, type RunTestsRequest } from './runner/index';
import { buildVariantForStudent, ReferenceExecutionError } from './variantInstances';

/** How many different variants are built before a seeded challenge is saved. */
export const SAMPLE_VARIANT_COUNT = 3;

type SeededProblem = Parameters<typeof buildVariantForStudent>[0];
type Executor = (request: RunTestsRequest) => Promise<RunResult[]>;

/** Why the reference solution cannot answer this challenge's variants, or null when it can. */
export async function sampleVariantFailure(
  problem: SeededProblem,
  options: { execute?: Executor } = {},
): Promise<string | null> {
  try {
    for (let sample = 1; sample <= SAMPLE_VARIANT_COUNT; sample++) {
      await buildVariantForStudent(problem, `authoring-check-${sample}`, options);
    }
    return null;
  } catch (error) {
    if (error instanceof ReferenceExecutionError) return error.message;
    throw error;
  }
}

export type VariantVerification =
  | { ok: true }
  | { ok: false; busy: true }
  | { ok: false; busy: false; runnerError: RunnerError }
  | { ok: false; busy: false; error: string };

/** The same check under one shared runner slot, for the routes that save a challenge. */
export async function verifySeededVariants(problem: SeededProblem): Promise<VariantVerification> {
  const release = await acquireRunnerSlot();
  if (!release) return { ok: false, busy: true };
  try {
    const error = await sampleVariantFailure(problem);
    return error ? { ok: false, busy: false, error } : { ok: true };
  } catch (error) {
    if (error instanceof RunnerError) return { ok: false, busy: false, runnerError: error };
    throw error;
  } finally {
    await release();
  }
}
