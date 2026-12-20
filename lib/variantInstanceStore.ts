/**
 * Storing a student's seeded variant (spec 1).
 *
 * Built once per student per challenge and then read back, for two reasons: a
 * student reopening the challenge must see the same numbers and be graded
 * against the same expectations, and the reference solution should be executed
 * once per student rather than once per request.
 *
 * The unique index on { problemId, studentId } is the arbiter. If two requests
 * race on a student's first open, the loser gets a duplicate-key error and
 * re-reads, so there is never more than one set of numbers in force.
 */

import { Types } from 'mongoose';

import Problem from '@/models/problem';
import VariantInstance, { StageVariantInstance } from '@/models/variantInstance';
import { RunnerError, runnerErrorBody, runTests, type RunResult, type RunTestsRequest } from './runner/index';
import { acquireRunnerSlot } from './executionSlots';
import { seededVariantsActive } from './seededVariants';
import { buildVariantForStudent, variantProblemView, type BuiltVariant } from './variantInstances';

type Executor = (request: RunTestsRequest) => Promise<RunResult[]>;

const DUPLICATE_KEY = 11000;

/**
 * No shared runner slot was free. Routes turn this into the same 503 that Run
 * and Submit answer with, so building a variant cannot run past the execution
 * cap every other path respects.
 */
export class ExecutionBusyError extends Error {
  readonly code = 'EXECUTION_BUSY';

  constructor() {
    super('The code runner is busy. Try again in a few seconds.');
    this.name = 'ExecutionBusyError';
  }
}

/**
 * The answer for a challenge open that failed because the variant could not be
 * built: no slot free, or the runner itself failed (down, rate-limited,
 * misconfigured). Null for anything else, which the route rethrows.
 */
export function variantOpenFailure(error: unknown): ReturnType<typeof runnerErrorBody> | null {
  if (error instanceof ExecutionBusyError) return runnerErrorBody(new RunnerError('busy'));
  if (error instanceof RunnerError) return runnerErrorBody(error);
  return null;
}

/** The shape a route needs to hand over: a loaded problem, however it was selected. */
export type StudentVariantProblem = Parameters<typeof buildVariantForStudent>[0];

type SlotAcquirer = () => Promise<(() => Promise<void>) | null>;

/** Only what grading and the statement view need. */
const INSTANCE_FIELDS = 'seed slotValues description +testCases';

type VariantModel = {
  findOne: (filter: Record<string, unknown>) => { select: (fields: string) => Promise<unknown> };
  create: (doc: Record<string, unknown>) => Promise<unknown>;
};

function toInstance(row: unknown): BuiltVariant | null {
  if (!row) return null;
  const raw = row as {
    seed?: string;
    slotValues?: Record<string, number | string>;
    description?: string;
    testCases?: Array<{ input?: string; expectedOutput?: string; hidden?: boolean }>;
    toObject?: () => unknown;
  };
  return {
    seed: String(raw.seed ?? ''),
    slotValues: raw.slotValues ?? {},
    description: String(raw.description ?? ''),
    testCases: (raw.testCases ?? []).map((testCase) => ({
      input: String(testCase.input ?? ''),
      expectedOutput: String(testCase.expectedOutput ?? ''),
      hidden: testCase.hidden === true,
    })),
  };
}

function toObjectId(value: unknown): unknown {
  const text = String(value);
  return Types.ObjectId.isValid(text) ? new Types.ObjectId(text) : text;
}

/**
 * This student's variant of this challenge, built and stored on first ask.
 * Returns null when the challenge does not vary per student, which is the
 * signal to use the problem itself unchanged.
 */
export async function getOrCreateVariantInstance(
  problem: Parameters<typeof buildVariantForStudent>[0],
  studentId: string,
  {
    model = VariantInstance as unknown as VariantModel,
    execute = runTests,
    acquireSlot = acquireRunnerSlot,
  }: { model?: VariantModel; execute?: Executor; acquireSlot?: SlotAcquirer } = {}
): Promise<BuiltVariant | null> {
  if (!seededVariantsActive(problem)) return null;

  const stageIndex = (problem as typeof problem & { stageIndex?: number }).stageIndex;
  if (Number.isInteger(stageIndex) && model === VariantInstance as unknown as VariantModel) model = StageVariantInstance as unknown as VariantModel;
  const filter = { problemId: toObjectId(problem._id), studentId: toObjectId(studentId), ...(Number.isInteger(stageIndex) ? { stageIndex } : {}) };

  const existing = toInstance(await model.findOne(filter).select(INSTANCE_FIELDS));
  if (existing) return existing;

  // One execution per test case, so it goes through the same shared slot as
  // Run and Submit. A cohort opening a challenge together would otherwise run
  // past the cap every other path respects.
  const releaseSlot = await acquireSlot();
  if (!releaseSlot) throw new ExecutionBusyError();
  let built: BuiltVariant;
  try {
    built = await buildVariantForStudent(problem, studentId, { execute });
  } finally {
    await releaseSlot();
  }

  try {
    await model.create({ ...filter, ...built });
    return built;
  } catch (error) {
    if ((error as { code?: number })?.code !== DUPLICATE_KEY) throw error;
    // Another request for this same student won the race. Its numbers are the
    // ones in force, so use them rather than the ones just built.
    const winner = toInstance(await model.findOne(filter).select(INSTANCE_FIELDS));
    if (!winner) throw error;
    return winner;
  }
}

/**
 * The reference solution and its language. They are `select: false` on the
 * Problem model, so a caller that loaded the problem for a student does not
 * have them and they have to be asked for separately. Never returned to a
 * client: they are read only to produce the student's expected outputs.
 */
async function loadReferenceFields(problemId: unknown): Promise<{
  referenceSolution?: string | null;
  referenceLanguage?: string | null;
}> {
  const row = (await Problem.findById(String(problemId))
    .select('+referenceSolution +referenceLanguage')
    .lean()) as { referenceSolution?: string | null; referenceLanguage?: string | null } | null;
  return {
    referenceSolution: row?.referenceSolution ?? null,
    referenceLanguage: row?.referenceLanguage ?? null,
  };
}

/**
 * The problem as this student should see and be graded on. For a seeded
 * challenge that is their own variant: their numbers in the statement and in
 * every test case input, with the expected outputs the reference solution
 * printed on those inputs. For every other challenge it is the problem itself,
 * unchanged and uncopied, so nothing about the existing paths moves.
 */
export async function loadStudentVariantProblem<T extends Parameters<typeof buildVariantForStudent>[0]>(
  problem: T,
  studentId: string,
  {
    model = VariantInstance as unknown as VariantModel,
    execute = runTests,
    acquireSlot = acquireRunnerSlot,
    loadReference = loadReferenceFields,
  }: {
    model?: VariantModel;
    execute?: Executor;
    acquireSlot?: SlotAcquirer;
    loadReference?: (problemId: unknown) => Promise<{ referenceSolution?: string | null; referenceLanguage?: string | null }>;
  } = {}
): Promise<T> {
  if (!seededVariantsActive(problem)) return problem;

  const withReference = problem.referenceSolution
    ? problem
    : { ...problem, ...(await loadReference(problem._id)) };

  const instance = await getOrCreateVariantInstance(withReference, studentId, { model, execute, acquireSlot });
  if (!instance) return problem;
  return variantProblemView(problem, instance) as T;
}

/**
 * Drop every stored variant of a challenge. Called when an owner's edit changes
 * the statement, the test case inputs or the slot spec: the stored instances
 * then describe a challenge that no longer exists, and each student's variant is
 * rebuilt on their next open.
 */
export async function dropVariantInstances(problemId: unknown): Promise<number> {
  await StageVariantInstance.deleteMany({ problemId: toObjectId(problemId) });
  const result = await VariantInstance.deleteMany({ problemId: toObjectId(problemId) });
  return result?.deletedCount ?? 0;
}
