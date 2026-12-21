/**
 * Turning a student's seeded variant into something gradable, and keeping it.
 *
 * The expected output for a student's own numbers is whatever the reference
 * solution printed when run on them. Nothing else can be trusted: the stored
 * `expectedOutput` on a seeded challenge is a template, and a template is not
 * an answer (AGENTS rule 5, the same rule as D-35's seeder gate).
 *
 * A variant is built once per student per challenge and then stored, so a
 * student reopening the challenge sees the same numbers and is graded against
 * the same expectations. The stored cases are `select: false`: they hold the
 * expected outputs of hidden cases, which is answer-key material (AGENTS rule 4).
 */

import { runTests, type RunResult, type RunTestsRequest } from './runner/index';
import {
  collectPlaceholders,
  materializeProblemForStudent,
  seededVariantsActive,
  validateSlotSpec,
  type SeededVariantProblem,
  type SlotValues,
} from './seededVariants';

/** Only a clean run tells us the expected output; anything else means we do not know it. */
function ranCleanly(run: RunResult | undefined): run is RunResult {
  return Boolean(run) && run!.exitCode === 0 && !run!.timedOut && !run!.compileError && !run!.outputLimited;
}

function runFailure(run: RunResult | undefined): string {
  if (!run) return 'no result';
  if (run.compileError) return 'compile error';
  if (run.timedOut) return 'time limit';
  if (run.outputLimited) return 'output limit';
  return `exit ${run.exitCode}`;
}

export class ReferenceExecutionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReferenceExecutionError';
  }
}

export interface VariantCase {
  input: string;
  expectedOutput: string;
  hidden: boolean;
}

export interface BuiltVariant {
  seed: string;
  slotValues: SlotValues;
  description: string;
  testCases: VariantCase[];
}

type Executor = (request: RunTestsRequest) => Promise<RunResult[]>;

interface SeededProblem extends SeededVariantProblem {
  referenceSolution?: string | null;
  referenceLanguage?: string | null;
}

/**
 * Build this student's variant: their numbers substituted in, then the
 * reference solution run against each of their inputs to find out what the
 * answer is. Executes once per case; call it once per student and store it.
 */
export async function buildVariantForStudent(
  problem: SeededProblem,
  studentId: string,
  { execute = runTests as Executor }: { execute?: Executor } = {}
): Promise<BuiltVariant> {
  if (!seededVariantsActive(problem)) {
    throw new ReferenceExecutionError('This challenge does not use seeded variants.');
  }
  if (!problem.referenceSolution || !problem.referenceLanguage) {
    throw new ReferenceExecutionError(
      'A seeded challenge needs a reference solution: without one there is no way to know the expected output for a student\'s own numbers.'
    );
  }

  const materialized = materializeProblemForStudent(problem, studentId);
  const testCases: VariantCase[] = [];

  // One sandbox for every case: this is the author's own solution on one
  // student's cases, and the execution budget is shared with live submissions.
  const runs = await execute({
    language: problem.referenceLanguage,
    programs: materialized.testCases.map((testCase) => ({ code: problem.referenceSolution!, stdin: testCase.input })),
  });
  for (const [index, testCase] of materialized.testCases.entries()) {
    const run = runs[index];
    if (!ranCleanly(run)) {
      throw new ReferenceExecutionError(
        `The reference solution did not run cleanly on case ${index + 1} of this variant (${runFailure(run)}).`
      );
    }
    // The grader forgives trailing whitespace and nothing else, so store what
    // it will compare against.
    const expectedOutput = String(run.stdout ?? '').trimEnd();
    if (expectedOutput.length === 0) {
      throw new ReferenceExecutionError(
        `The reference solution printed no output on case ${index + 1} of this variant, so every wrong answer would look right.`
      );
    }
    testCases.push({ input: testCase.input, expectedOutput, hidden: testCase.hidden });
  }

  return {
    seed: materialized.seed as string,
    slotValues: materialized.slotValues,
    description: materialized.description,
    testCases,
  };
}

/**
 * The problem as this student's variant makes it: the stored problem with its
 * statement and test cases replaced. `gradeCodeAgainstProblem` reads
 * `description` and `testCases`, so it grades the student's own variant without
 * knowing variants exist.
 */
export function variantProblemView<T extends SeededProblem>(
  problem: T,
  instance: { seed: string; slotValues: SlotValues; description: string; testCases: VariantCase[] }
): T & { description: string; testCases: VariantCase[]; variantSeed: string; variantSlotValues: SlotValues } {
  const plain = typeof (problem as { toObject?: () => T }).toObject === 'function'
    ? (problem as unknown as { toObject: () => T }).toObject()
    : problem;
  return {
    ...plain,
    description: instance.description,
    testCases: instance.testCases,
    variantSeed: instance.seed,
    variantSlotValues: instance.slotValues,
  };
}

/**
 * Whether a challenge with seeded variants switched on can actually be seeded.
 * Returns null when it can, or the reason it cannot — checked while authoring,
 * because every one of these failures would otherwise surface as a student
 * unable to open the challenge.
 */
export function assertAuthorable(problem: SeededProblem): string | null {
  if (!problem?.seededVariants?.enabled) return null;

  const slotError = validateSlotSpec(problem.seededVariants.slots);
  if (slotError) return slotError;

  if (!problem.referenceSolution || !problem.referenceLanguage) {
    return 'A challenge with seeded variants needs a reference solution and its language: the expected output for each student is whatever it prints on their own numbers.';
  }

  const declared = new Set((problem.seededVariants.slots ?? []).map((slot) => slot.name));
  const used = new Set<string>();
  const texts = [problem.description ?? '', ...(problem.testCases ?? []).map((testCase) => testCase.input ?? '')];
  for (const text of texts) {
    for (const name of collectPlaceholders(text)) {
      if (!declared.has(name)) {
        return `"{{${name}}}" has no slot behind it. Declare the slot or fix the placeholder.`;
      }
      used.add(name);
    }
  }

  if (used.size === 0) {
    return 'No placeholder uses any of these slots, so nothing would vary between students.';
  }

  const unused = [...declared].filter((name) => !used.has(name));
  if (unused.length > 0) {
    return `Slot(s) ${unused.map((name) => `"${name}"`).join(', ')} are declared but never used.`;
  }

  return null;
}
