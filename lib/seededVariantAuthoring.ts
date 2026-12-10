/**
 * The authoring side of per-student seeded variants (spec 1).
 *
 * Pure. Every failure here would otherwise surface as a student unable to open
 * the challenge, or — worse — as a student graded against numbers that are no
 * longer the ones they were given, so each is refused while the owner is still
 * editing.
 */

import { z } from 'zod';

import { MAX_SLOTS, SLOT_NAME_PATTERN, type VariantSlot } from './seededVariants';
import { assertAuthorable } from './variantInstances';

const slotSchema = z.discriminatedUnion('type', [
  z.object({
    name: z.string().regex(SLOT_NAME_PATTERN),
    type: z.literal('int'),
    min: z.number().int(),
    max: z.number().int(),
    step: z.number().int().min(1).optional(),
  }).strict(),
  z.object({
    name: z.string().regex(SLOT_NAME_PATTERN),
    type: z.literal('choice'),
    options: z.array(z.string().min(1).max(200)).min(2).max(32),
  }).strict(),
]);

export const seededVariantsEditSchema = z.object({
  enabled: z.boolean(),
  slots: z.array(slotSchema).max(MAX_SLOTS),
}).strict();

export type SeededVariantsEdit = z.infer<typeof seededVariantsEditSchema>;

interface AuthoringProblem {
  problemFormat?: string | null;
  gradingMode?: string | null;
  visibility?: string | null;
  description?: string;
  testCases?: Array<{ input?: string; expectedOutput?: string; hidden?: boolean }>;
  referenceSolution?: string | null;
  referenceLanguage?: string | null;
  seededVariants?: { enabled?: boolean; slots?: VariantSlot[] } | null;
}

interface VariantEdit {
  description?: string;
  testCases?: Array<{ input?: string; expectedOutput?: string; hidden?: boolean }>;
  seededVariants?: SeededVariantsEdit;
}

/** The challenge as this edit would leave it. */
function merged(problem: AuthoringProblem, edit: VariantEdit): AuthoringProblem {
  return {
    ...problem,
    ...(edit.description !== undefined ? { description: edit.description } : {}),
    ...(edit.testCases !== undefined ? { testCases: edit.testCases } : {}),
    ...(edit.seededVariants !== undefined ? { seededVariants: edit.seededVariants } : {}),
  };
}

function variantsOn(problem: AuthoringProblem): boolean {
  return problem.seededVariants?.enabled === true;
}

/**
 * Why this edit cannot be saved, or null when it can. Only ever refuses an edit
 * that leaves seeded variants switched on: turning them off is always allowed,
 * because the challenge then behaves as it did before the feature existed.
 */
export function variantEditRefusal(
  problem: AuthoringProblem,
  edit: VariantEdit
): { status: number; body: { success: false; error: string } } | null {
  const next = merged(problem, edit);
  if (!variantsOn(next)) return null;

  const refuse = (error: string) => ({ status: 400, body: { success: false as const, error } });

  if ((next.seededVariants?.slots ?? []).length === 0) {
    return refuse('Seeded variants need at least one slot: with none, nothing would vary between students.');
  }
  if (next.problemFormat !== 'coding') {
    return refuse('Seeded variants are for coding challenges.');
  }
  if (next.gradingMode === 'function_signature') {
    return refuse('Seeded variants do not apply to function-signature grading: those test cases are typed values, not templated text.');
  }
  if (next.visibility === 'open') {
    return refuse('Seeded variants are for ranked challenges. An open practice problem is published material, so a variant there would buy nothing.');
  }

  const unauthorable = assertAuthorable(next);
  if (unauthorable) return refuse(unauthorable);

  return null;
}

/**
 * Whether this edit makes every stored variant wrong. A student's stored
 * numbers and their expected outputs are derived from the statement, the test
 * case inputs and the slot spec: change any of those and the stored instances
 * describe a challenge that no longer exists, so they have to be dropped and
 * rebuilt on the student's next open.
 */
export function variantsInvalidatedBy(problem: AuthoringProblem, edit: VariantEdit): boolean {
  if (!variantsOn(problem)) return false;
  return edit.description !== undefined || edit.testCases !== undefined || edit.seededVariants !== undefined;
}

/**
 * Whether the owner's edit skips the whole-challenge reference check. On a
 * seeded challenge the stored expected outputs are templates, so running the
 * reference solution against them would always fail. Each student's variant is
 * verified by execution when it is built instead (lib/variantInstances.ts).
 */
export function skipsReferenceVerification(problem: AuthoringProblem, edit: VariantEdit): boolean {
  return variantsOn(merged(problem, edit));
}
