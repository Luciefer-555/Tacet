import test from 'node:test';
import assert from 'node:assert/strict';

import { SCENARIO_TEMPLATES, fillScenario, scenarioForCandidate } from '../lib/pacman/scenarios.ts';
import { resolveSlotValues, variantSeed } from '../lib/seededVariants.ts';

/**
 * The budget blank carries its unit.
 *
 * The prompt a ghost receives is built from `filled`, not from the brief, so a
 * bare `budget: 16` left the ghost to guess what 16 meant. Measured live on
 * 2026-12-15 it guessed: replies said "the 16 budget", "16-unit budget", and
 * one asked for "the total cost of the outage in INR", introducing a currency
 * the scenario never gave.
 *
 * This is a formatting change and nothing else. The rendered brief reads
 * exactly as it did, the drawn integer is untouched, and so is difficulty.
 */

const SEED = 'unit-test-seed';

test('the budget blank reaches the prompt with its unit attached', () => {
  for (const template of SCENARIO_TEMPLATES) {
    const filled = fillScenario(template, SEED);
    assert.match(filled.filled.budget, /^\d+ lakh$/, `${template.id} budget is "${filled.filled.budget}"`);
  }
});

test('the rendered brief is unchanged: it still reads "N lakh" exactly once', () => {
  for (const template of SCENARIO_TEMPLATES) {
    const { brief } = fillScenario(template, SEED);
    const occurrences = (brief.match(/\blakh\b/g) ?? []).length;
    assert.equal(occurrences, 1, `${template.id} brief says lakh ${occurrences} times: ${brief}`);
    assert.ok(!/lakh lakh/.test(brief), `${template.id} doubled the unit`);
    assert.match(brief, /\b\d+ lakh\b/, `${template.id} lost the figure before the unit`);
  }
});

test('twists that mention the budget also read once, not twice', () => {
  for (const template of SCENARIO_TEMPLATES) {
    for (const twist of fillScenario(template, SEED).twists) {
      assert.ok(!/lakh lakh/.test(twist), `${template.id} twist doubled the unit: ${twist}`);
      if (/lakh/.test(twist)) assert.match(twist, /\b\d+ lakh\b/, `${template.id} twist lost its figure: ${twist}`);
    }
  }
});

test('the hidden drawn value is unchanged, so no candidate draws a different room', () => {
  // The seeded draw is what makes a variant reproducible. Formatting must not
  // touch it: if it did, every candidate's scenario would silently change.
  for (const template of SCENARIO_TEMPLATES) {
    const drawn = resolveSlotValues([...template.slots], SEED);
    const filled = fillScenario(template, SEED);
    assert.equal(
      filled.filled.budget,
      `${drawn.budget} lakh`,
      `${template.id} formatted a different number than it drew`,
    );
    assert.equal(typeof drawn.budget, 'number', 'the slot stopped drawing an integer');
  }
});

test('no other blank was touched', () => {
  for (const template of SCENARIO_TEMPLATES) {
    const drawn = resolveSlotValues([...template.slots], SEED);
    const filled = fillScenario(template, SEED);
    for (const [name, value] of Object.entries(drawn)) {
      if (name === 'budget') continue;
      assert.equal(filled.filled[name], String(value), `${template.id} changed the ${name} blank`);
    }
  }
});

test('difficulty is still equal: the same slot shape and the same 2x-bounded range', () => {
  const shapes = SCENARIO_TEMPLATES.map((t) => t.slots.map((s) => `${s.name}:${s.type}`).join(','));
  assert.equal(new Set(shapes).size, 1, `templates declare different slot shapes: ${shapes.join(' | ')}`);
  for (const template of SCENARIO_TEMPLATES) {
    const budget = template.slots.find((s) => s.name === 'budget');
    assert.equal(budget.type, 'int', 'the budget stopped being an integer draw');
    assert.ok(budget.max / budget.min <= 2, `budget range ${budget.min}-${budget.max} exceeds a 2x spread`);
  }
});

test('the same candidate still gets the same room on a reload', () => {
  const first = scenarioForCandidate('candidate-A', 'outage-postmortem');
  const again = scenarioForCandidate('candidate-A', 'outage-postmortem');
  assert.deepEqual(first, again, 'the scenario is no longer deterministic in the candidate');
  const other = scenarioForCandidate('candidate-B', 'outage-postmortem');
  assert.equal(typeof other.filled.budget, 'string');
});

test('the seed still decides the figure, so variants stay different between candidates', () => {
  const seeds = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
  const budgets = new Set(seeds.map((s) => fillScenario(SCENARIO_TEMPLATES[0], variantSeed(s, 'pacman:x')).filled.budget));
  assert.ok(budgets.size > 1, 'every seed now produces the same budget');
  for (const value of budgets) assert.match(value, /^\d+ lakh$/);
});
