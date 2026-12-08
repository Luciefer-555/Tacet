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

import VariantInstance from '@/models/variantInstance';
import { executeSnippet } from './codeExecutor';
import { seededVariantsActive } from './seededVariants';
import { buildVariantForStudent, type BuiltVariant } from './variantInstances';

type Executor = (
  language: string,
  code: string,
  stdin: string
) => Promise<{ output: string; statusId: number | null }>;

const DUPLICATE_KEY = 11000;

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
    execute = executeSnippet,
  }: { model?: VariantModel; execute?: Executor } = {}
): Promise<BuiltVariant | null> {
  if (!seededVariantsActive(problem)) return null;

  const filter = { problemId: toObjectId(problem._id), studentId: toObjectId(studentId) };

  const existing = toInstance(await model.findOne(filter).select(INSTANCE_FIELDS));
  if (existing) return existing;

  const built = await buildVariantForStudent(problem, studentId, { execute });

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
