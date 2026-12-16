/**
 * Scenario templates: the ground a debate round stands on.
 *
 * Each template is a brief with blanks, and the blanks are filled per candidate
 * through the seeded-variant mechanism that already exists for coding
 * challenges (`lib/seededVariants.ts`), so two candidates sitting next to each
 * other argue about different companies and different figures while answering
 * the same question.
 *
 * Equal difficulty is a property of the slot design, not of the filling: every
 * template declares the same slot shape, the choice options are interchangeable
 * names rather than easier and harder cases, and the int ranges are kept inside
 * a 2x spread so nobody draws a number that is materially harder to reason
 * about. Tests in `scripts/pacman-scenarios-judge.test.mjs` hold all three.
 */

import { applySlots, resolveSlotValues, variantSeed, type SlotValues, type VariantSlot } from '@/lib/seededVariants';

export interface ScenarioTemplate {
  readonly id: string;
  readonly titleTemplate: string;
  readonly briefTemplate: string;
  /** The game master's twists, in the order it drops them. */
  readonly twistTemplates: readonly string[];
  readonly slots: readonly VariantSlot[];
}

export interface FilledScenario {
  readonly templateId: string;
  readonly title: string;
  readonly brief: string;
  readonly twists: readonly string[];
  readonly filled: Readonly<Record<string, string>>;
}

/**
 * The same three slots everywhere: who the work is for, what it may cost, and
 * what the argument in the room is actually about.
 */
const SLOTS: readonly VariantSlot[] = Object.freeze([
  { name: 'company', type: 'choice', options: ['Kadal Foods', 'Meridian Freight', 'Anandi Labs', 'Vellore Metalworks', 'Tharavu Systems'] },
  { name: 'budget', type: 'int', min: 8, max: 16 },
  { name: 'dispute', type: 'choice', options: ['who owns the data afterwards', 'whether to rewrite or patch', 'which team carries the on-call', 'whether to buy or build it'] },
]);

export const SCENARIO_TEMPLATES: readonly ScenarioTemplate[] = Object.freeze([
  Object.freeze({
    id: 'outage-postmortem',
    titleTemplate: 'The outage nobody owns at {{company}}',
    briefTemplate: '{{company}} has been down for six hours twice this month. You have {{budget}} and one quarter to make it stop. The room cannot agree on {{dispute}}, and you have to take a position and defend it.',
    twistTemplates: Object.freeze([
      'The second outage was not the same cause as the first. Your fix addresses one of them.',
      'Half of the {{budget}} is already committed to a contract signed last week.',
    ]),
    slots: SLOTS,
  }),
  Object.freeze({
    id: 'migration-deadline',
    titleTemplate: 'The migration with a date attached at {{company}}',
    briefTemplate: '{{company}} must move off its current system before the next audit. You have {{budget}} and the date cannot move. The room cannot agree on {{dispute}}, and you have to take a position and defend it.',
    twistTemplates: Object.freeze([
      'The audit has been brought forward by five weeks. Nothing else changes.',
      'The team that built the current system has given notice, all of them.',
      'The vendor you planned around has withdrawn the {{budget}} quote.',
    ]),
    slots: SLOTS,
  }),
  Object.freeze({
    id: 'headcount-tradeoff',
    titleTemplate: 'Two things and one budget at {{company}}',
    briefTemplate: '{{company}} can fund either a rebuild or two more engineers, not both, out of {{budget}} this year. The room cannot agree on {{dispute}}, and you have to take a position and defend it.',
    twistTemplates: Object.freeze([
      'The rebuild estimate was for a team of four. You have two.',
      'A customer worth a third of revenue has asked for the rebuild in writing.',
    ]),
    slots: SLOTS,
  }),
]);

export function scenarioTemplate(id: string): ScenarioTemplate {
  const found = SCENARIO_TEMPLATES.find((template) => template.id === id);
  if (!found) throw new Error(`Unknown scenario template "${id}".`);
  return found;
}

/**
 * The unit a blank is written in, where a bare value would be ambiguous.
 *
 * The budget is drawn as an integer and read in two places: the brief, which a
 * candidate reads, and `filled`, which is what lib/pacman/prompt.ts puts in
 * front of a ghost. The unit used to live in the template text, so the ghost
 * received `budget: 16` and had to guess what 16 meant. Measured live on
 * 2026-12-15 it did guess: replies said "the 16 budget" and one asked for a
 * figure "in INR", a currency the scenario never gave.
 *
 * Attaching the unit to the value fixes both readers at once, and the rendered
 * brief is unchanged because the templates no longer carry the word.
 */
const SLOT_UNITS: Readonly<Record<string, string>> = Object.freeze({ budget: 'lakh' });

function asStrings(values: SlotValues): Record<string, string> {
  return Object.fromEntries(Object.entries(values).map(([key, value]) => {
    const unit = SLOT_UNITS[key];
    return [key, unit ? `${String(value)} ${unit}` : String(value)];
  }));
}

export function fillScenario(template: ScenarioTemplate, seed: string): FilledScenario {
  const values = resolveSlotValues([...template.slots], seed);
  // One set of formatted values for every reader, so the brief a candidate
  // reads and the line a ghost is given cannot describe different money.
  const formatted = asStrings(values);
  return {
    templateId: template.id,
    title: applySlots(template.titleTemplate, formatted),
    brief: applySlots(template.briefTemplate, formatted),
    twists: template.twistTemplates.map((twist) => applySlots(twist, formatted)),
    filled: formatted,
  };
}

/**
 * One candidate's scenario. Deterministic in the candidate and the template, so
 * a reload shows the same room rather than a new one — reloading into fresh
 * blanks would be a way to shop for an easier draw.
 */
export function scenarioForCandidate(candidateId: string, templateId: string): FilledScenario {
  const template = scenarioTemplate(templateId);
  return fillScenario(template, variantSeed(candidateId, `pacman:${templateId}`));
}
