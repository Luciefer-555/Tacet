/**
 * Per-student seeded variants (spec 1).
 *
 * A ranked challenge can declare named slots — a window size, a threshold, a
 * unit — and write `{{window}}` into its statement and into its test case
 * inputs. Each student's values are drawn from `hash(studentId + challengeId)`,
 * so two students get the same task with different numbers, deterministically:
 * the same student reopening the challenge sees exactly what they saw before,
 * and a student who copies a neighbour's answer gets it wrong.
 *
 * Ranked challenges only. Open practice problems are shared material whose
 * statement is published, and a variant there would buy nothing.
 *
 * Pure: no database, no execution, no network. Expected outputs are deliberately
 * NOT produced here — an expected output is only ever what the reference
 * solution actually printed for that student's input (AGENTS rule 5). That runs
 * in lib/variantInstances.ts.
 */

import crypto from 'node:crypto';

/** A slot name: short, lowercase, so `{{window}}` is unambiguous in a statement. */
export const SLOT_NAME_PATTERN = /^[a-z][a-z0-9_]{0,31}$/;

export const MAX_SLOTS = 8;

/** `{{name}}`, the only templating this understands. */
const PLACEHOLDER_PATTERN = /\{\{([a-z][a-z0-9_]*)\}\}/g;

export type VariantSlot =
  | { name: string; type: 'int'; min: number; max: number; step?: number }
  | { name: string; type: 'choice'; options: string[] };

export type SlotValues = Record<string, number | string>;

/** Every distinct placeholder in a piece of text, in first-seen order. */
export function collectPlaceholders(text: string): string[] {
  const names: string[] = [];
  for (const match of String(text ?? '').matchAll(PLACEHOLDER_PATTERN)) {
    if (!names.includes(match[1])) names.push(match[1]);
  }
  return names;
}

/**
 * The student's seed for one challenge. The lengths are hashed in with the ids
 * so that ('ab', 'c') and ('a', 'bc') cannot produce the same seed — without
 * that, two different students could share a variant by coincidence of id
 * length.
 */
export function variantSeed(studentId: string, challengeId: string): string {
  const student = String(studentId);
  const challenge = String(challengeId);
  return crypto
    .createHash('sha256')
    .update(`tacet-variant:${student.length}:${student}:${challenge.length}:${challenge}`)
    .digest('hex');
}

/**
 * A slot's own draw, keyed by its name rather than its position, so adding or
 * reordering slots later does not silently change the values of the others —
 * which would change the answer to a challenge a student is already solving.
 */
function drawFor(seed: string, slotName: string): number {
  const digest = crypto.createHash('sha256').update(`${seed}:${slotName}`).digest();
  // 48 bits is plenty of range and stays inside Number's exact integer range.
  return digest.readUIntBE(0, 6);
}

export function resolveSlotValues(slots: VariantSlot[], seed: string): SlotValues {
  const values: SlotValues = {};
  for (const slot of slots ?? []) {
    const draw = drawFor(seed, slot.name);
    if (slot.type === 'choice') {
      values[slot.name] = slot.options[draw % slot.options.length];
      continue;
    }
    const step = slot.step && slot.step > 0 ? slot.step : 1;
    const steps = Math.floor((slot.max - slot.min) / step) + 1;
    values[slot.name] = slot.min + (draw % steps) * step;
  }
  return values;
}

/**
 * Substitute slot values into text. An unknown placeholder throws rather than
 * being left in place: `{{limti}}` in a statement is a typo, and shipping it to
 * a student is worse than refusing to show the challenge.
 *
 * A single pass, so a value that happens to contain `{{...}}` is inserted
 * literally and never expanded — one slot must not be able to become another.
 */
export function applySlots(text: string, values: SlotValues): string {
  return String(text ?? '').replace(PLACEHOLDER_PATTERN, (_match, name: string) => {
    if (!(name in values)) {
      throw new Error(`Unknown variant slot "${name}". Declare it or remove the placeholder.`);
    }
    return String(values[name]);
  });
}

/** Check a slot spec before it is stored. Returns null when it is fine. */
export function validateSlotSpec(slots: unknown): string | null {
  if (!Array.isArray(slots)) return 'slots must be an array.';
  if (slots.length > MAX_SLOTS) return `at most ${MAX_SLOTS} slots.`;

  const seen = new Set<string>();
  for (const slot of slots as VariantSlot[]) {
    if (!slot || typeof slot !== 'object') return 'each slot must be an object.';
    if (typeof slot.name !== 'string' || !SLOT_NAME_PATTERN.test(slot.name)) {
      return `slot name "${slot?.name}" must be lowercase letters, digits and underscores, starting with a letter.`;
    }
    if (seen.has(slot.name)) return `duplicate slot name "${slot.name}".`;
    seen.add(slot.name);

    if (slot.type === 'int') {
      for (const field of ['min', 'max'] as const) {
        if (!Number.isInteger(slot[field])) return `slot "${slot.name}" needs a whole-number ${field}.`;
      }
      if (slot.min >= slot.max) return `slot "${slot.name}": min must be below max.`;
      if (slot.step !== undefined && (!Number.isInteger(slot.step) || slot.step < 1)) {
        return `slot "${slot.name}": step must be a whole number of at least 1.`;
      }
      const step = slot.step && slot.step > 0 ? slot.step : 1;
      // One possible value is not a variant; every student would get the same task.
      if (Math.floor((slot.max - slot.min) / step) + 1 < 2) {
        return `slot "${slot.name}" must allow at least two values.`;
      }
      continue;
    }

    if (slot.type === 'choice') {
      if (!Array.isArray(slot.options) || slot.options.some((option) => typeof option !== 'string' || option.length === 0)) {
        return `slot "${slot.name}": options must be non-empty strings.`;
      }
      if (slot.options.length < 2) return `slot "${slot.name}" must allow at least two values.`;
      if (new Set(slot.options).size !== slot.options.length) return `slot "${slot.name}": duplicate options.`;
      continue;
    }

    return `slot "${(slot as { name: string }).name}": type must be "int" or "choice".`;
  }

  return null;
}

export interface SeededVariantProblem {
  _id?: unknown;
  problemFormat?: string | null;
  gradingMode?: string | null;
  visibility?: string | null;
  description?: string;
  testCases?: Array<{ input?: string; expectedOutput?: string; hidden?: boolean }>;
  seededVariants?: { enabled?: boolean; slots?: VariantSlot[] } | null;
}

/**
 * Whether this problem varies per student. Off unless switched on, and never for
 * open practice (shared published material) or for function-signature grading,
 * whose cases are typed values rather than templated text.
 */
export function seededVariantsActive(problem: SeededVariantProblem): boolean {
  if (!problem?.seededVariants?.enabled) return false;
  if (!Array.isArray(problem.seededVariants.slots) || problem.seededVariants.slots.length === 0) return false;
  if (problem.problemFormat !== 'coding') return false;
  if (problem.gradingMode === 'function_signature') return false;
  if (problem.visibility === 'open') return false;
  return true;
}

export interface MaterializedProblem {
  seed: string | null;
  slotValues: SlotValues;
  description: string;
  testCases: Array<{ input: string; expectedOutput: string; hidden: boolean }>;
}

/**
 * This student's view of the challenge: their numbers in the statement and in
 * every test case input, hidden cases included, so the hidden expectations are
 * about the task they were actually given.
 *
 * Expected outputs come back empty. Only executing the reference solution
 * against these inputs can say what they should be.
 */
export function materializeProblemForStudent(
  problem: SeededVariantProblem,
  studentId: string
): MaterializedProblem {
  const cases = (problem.testCases ?? []).map((testCase) => ({
    input: testCase.input ?? '',
    expectedOutput: testCase.expectedOutput ?? '',
    hidden: testCase.hidden ?? false,
  }));

  if (!seededVariantsActive(problem)) {
    return { seed: null, slotValues: {}, description: problem.description ?? '', testCases: cases };
  }

  const seed = variantSeed(studentId, String(problem._id));
  const slotValues = resolveSlotValues(problem.seededVariants!.slots!, seed);

  return {
    seed,
    slotValues,
    description: applySlots(problem.description ?? '', slotValues),
    testCases: cases.map((testCase) => ({
      input: applySlots(testCase.input, slotValues),
      // Cleared on purpose: the stored value is a template, and a template is
      // not an answer. lib/variantInstances.ts fills these in by execution.
      expectedOutput: '',
      hidden: testCase.hidden,
    })),
  };
}
