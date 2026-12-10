import test from 'node:test';
import assert from 'node:assert/strict';

import {
  AXIS_LABELS,
  MIN_SOLVES_PER_AXIS,
  SKILL_AXES,
  axesForProblem,
  buildSkillProfile,
  profileForViewer,
  relativeSolveScore,
  validateHiddenAxes,
} from '../lib/skillProfile.ts';

/**
 * The skill profile (spec 7).
 *
 * The profile exists so a company can trust a student's skill faster, which
 * means every number on it has to come from graded work on TACET and has to be
 * fair to the student who drew a harder variant. The rules worth testing are
 * the ones that are easy to get wrong in a way nobody notices: a self-claimed
 * skill reaching an axis, a thin axis showing a confident score, a similarity
 * flag changing a number, and a company seeing something only the student
 * should.
 */

const problem = (over = {}) => ({
  _id: 'p1',
  title: 'Count distinct values',
  language: 'python',
  problemFormat: 'coding',
  ...over,
});

const solve = (over = {}) => ({
  problemId: 'p1',
  problemTitle: 'Count distinct values',
  submittedAt: new Date('2026-11-01T10:00:00Z'),
  correctnessScore: 0.8,
  axes: ['python'],
  cohort: [0.8],
  ...over,
});

test('the axes are the six problem skills plus the two cross-cutting ones', () => {
  assert.deepEqual(SKILL_AXES, ['ai', 'security', 'sql', 'mongodb', 'rust', 'python', 'explain', 'ai_round']);
  for (const axis of SKILL_AXES) assert.ok(AXIS_LABELS[axis], `${axis} needs a label`);
  assert.equal(MIN_SOLVES_PER_AXIS, 3);
});

test('an axis comes from the problem, never from what a student claims', () => {
  // The author's tags, when they set them.
  assert.deepEqual(axesForProblem(problem({ skillTags: ['sql', 'security'] })), ['security', 'sql']);

  // Otherwise from facts about the problem itself.
  assert.deepEqual(axesForProblem(problem({ language: 'rust' })), ['rust']);
  assert.deepEqual(axesForProblem(problem({ language: 'python' })), ['python']);
  assert.deepEqual(axesForProblem(problem({ language: 'python', promptInjection: { enabled: true } })), ['python', 'security']);
  assert.deepEqual(axesForProblem(problem({ language: 'python', aiRound: { enabled: true } })), ['ai', 'python']);

  // A skill the student wrote on their own account reaches nothing.
  assert.deepEqual(axesForProblem(problem({ studentSkills: ['rust', 'ai'], language: 'python' })), ['python']);

  // An unknown tag is dropped rather than becoming an axis of its own.
  assert.deepEqual(axesForProblem(problem({ skillTags: ['python', 'blockchain'] })), ['python']);

  // A problem with nothing to go on contributes to no axis at all.
  assert.deepEqual(axesForProblem({ _id: 'p9', problemFormat: 'open_ended' }), []);
});

test('a solve is scored against its own problem, so a harder variant cannot cost a student', () => {
  // Everyone found this problem hard; 0.5 is the best of them and scores high.
  const hard = relativeSolveScore(0.5, [0.5, 0.3, 0.2, 0.1]);
  // Everyone found this one easy; the same 0.5 is the worst and scores low.
  const easy = relativeSolveScore(0.5, [1, 1, 0.9, 0.5]);
  assert.ok(hard > easy, `${hard} should beat ${easy} for the same raw 0.5`);
  assert.ok(hard >= 90, `the best solve of a hard problem scores high, got ${hard}`);

  // Scores stay inside 0..100 and the top of a cohort is 100.
  assert.equal(relativeSolveScore(1, [1, 0.5, 0.2]), 100);
  for (const score of [hard, easy, relativeSolveScore(0, [0, 0.4])]) {
    assert.ok(score >= 0 && score <= 100, `${score} out of range`);
  }

  // One solver has no cohort to be relative to, so the raw pass rate stands in
  // rather than an invented percentile.
  assert.equal(relativeSolveScore(0.7, [0.7]), 70);
  assert.equal(relativeSolveScore(0.7, []), 70);
});

test('an axis under three solves says so instead of showing a score', () => {
  const profile = buildSkillProfile({
    solves: [
      solve({ problemId: 'p1', axes: ['python'] }),
      solve({ problemId: 'p2', axes: ['python'] }),
      solve({ problemId: 'p3', axes: ['rust'] }),
    ],
  });

  const python = profile.axes.find((axis) => axis.axis === 'python');
  assert.equal(python.solveCount, 2);
  assert.equal(python.enoughData, false);
  assert.equal(python.score, null, 'two solves is not a score');
  assert.match(python.message, /not enough data yet/i);

  const rust = profile.axes.find((axis) => axis.axis === 'rust');
  assert.equal(rust.enoughData, false);

  // The evidence is still there to read, even when the score is withheld.
  assert.equal(python.evidence.length, 2);
});

test('three solves is a score, and every axis opens to the work behind it', () => {
  const profile = buildSkillProfile({
    solves: [
      solve({ problemId: 'p1', problemTitle: 'Distinct values', correctnessScore: 1, cohort: [1, 0.5] }),
      solve({ problemId: 'p2', problemTitle: 'Two sum', correctnessScore: 0.5, cohort: [1, 0.5] }),
      solve({ problemId: 'p3', problemTitle: 'Anagrams', correctnessScore: 0.75, cohort: [0.75] }),
    ],
  });

  const python = profile.axes.find((axis) => axis.axis === 'python');
  assert.equal(python.enoughData, true);
  assert.equal(python.solveCount, 3);
  assert.ok(python.score > 0 && python.score <= 100);
  assert.equal(python.message, null);

  assert.deepEqual(
    python.evidence.map((row) => row.title),
    ['Distinct values', 'Two sum', 'Anagrams'],
  );
  for (const row of python.evidence) {
    assert.ok(row.problemId, 'the evidence links back to the problem');
    assert.ok(row.submittedAt instanceof Date);
    assert.ok(typeof row.score === 'number');
    assert.ok(typeof row.passPercent === 'number');
  }
});

test('explain-your-code and the AI round are their own axes, from their own scores', () => {
  const profile = buildSkillProfile({
    solves: [
      solve({ problemId: 'p1', axes: ['python'], explainScore: 80, aiRoundPromptCount: 4, aiRoundStage: 3 }),
      solve({ problemId: 'p2', axes: ['python'], explainScore: 60, aiRoundPromptCount: 2, aiRoundStage: 3 }),
      solve({ problemId: 'p3', axes: ['python'], explainScore: 70, aiRoundPromptCount: 1, aiRoundStage: 2 }),
    ],
  });

  const explain = profile.axes.find((axis) => axis.axis === 'explain');
  assert.equal(explain.enoughData, true);
  assert.equal(explain.solveCount, 3);
  assert.equal(explain.score, 70, 'the mean of the three explain scores');

  const aiRound = profile.axes.find((axis) => axis.axis === 'ai_round');
  assert.equal(aiRound.enoughData, true);
  assert.equal(aiRound.solveCount, 3, 'a round counts once the student entered it');

  // A solve with no explain answer does not drag the explain axis down; it is
  // simply not evidence for it.
  const partial = buildSkillProfile({
    solves: [
      solve({ problemId: 'p1', explainScore: 90 }),
      solve({ problemId: 'p2', explainScore: null }),
      solve({ problemId: 'p3' }),
    ],
  });
  const partialExplain = partial.axes.find((axis) => axis.axis === 'explain');
  assert.equal(partialExplain.solveCount, 1);
  assert.equal(partialExplain.score, null, 'one answer is not an axis');
});

test('a similarity flag changes no number on the profile', () => {
  const clean = buildSkillProfile({
    solves: [
      solve({ problemId: 'p1', correctnessScore: 1, cohort: [1] }),
      solve({ problemId: 'p2', correctnessScore: 1, cohort: [1] }),
      solve({ problemId: 'p3', correctnessScore: 1, cohort: [1] }),
    ],
  });
  const flagged = buildSkillProfile({
    solves: [
      solve({ problemId: 'p1', correctnessScore: 1, cohort: [1], aiFlags: ['low_originality'] }),
      solve({ problemId: 'p2', correctnessScore: 1, cohort: [1], aiFlags: ['copied'] }),
      solve({ problemId: 'p3', correctnessScore: 1, cohort: [1], aiFlags: ['low_originality'] }),
    ],
  });

  assert.deepEqual(
    flagged.axes.map((axis) => [axis.axis, axis.score]),
    clean.axes.map((axis) => [axis.axis, axis.score]),
    'flags are for a reviewer to read, never a penalty applied behind the student',
  );
  assert.ok(!JSON.stringify(flagged).includes('low_originality'), 'and they are not on the profile at all');
});

test('a company sees the scores and the work, and nothing that is the student`s own business', () => {
  const profile = buildSkillProfile({
    solves: [
      solve({ problemId: 'p1', correctnessScore: 1, cohort: [1], hintsTaken: 2, explainScore: 70 }),
      solve({ problemId: 'p2', correctnessScore: 1, cohort: [1], hintsTaken: 3, explainScore: 70 }),
      solve({ problemId: 'p3', correctnessScore: 1, cohort: [1], hintsTaken: 1, explainScore: 70 }),
    ],
  });

  const owner = profileForViewer(profile, { isOwner: true });
  const company = profileForViewer(profile, { isOwner: false });

  // The student sees their own hint use.
  assert.equal(owner.axes.find((axis) => axis.axis === 'python').evidence[0].hintsTaken, 2);
  assert.equal(owner.hintsTakenTotal, 6);

  // A company does not, anywhere.
  assert.equal(company.hintsTakenTotal, undefined);
  for (const axis of company.axes) {
    for (const row of axis.evidence) assert.equal(row.hintsTaken, undefined);
  }
  assert.ok(!JSON.stringify(company).includes('hintsTaken'));

  // The scores a company does see are the same ones.
  assert.deepEqual(
    company.axes.map((axis) => [axis.axis, axis.score]),
    owner.axes.map((axis) => [axis.axis, axis.score]),
  );
});

test('the axes the student hides are gone for everyone else and kept for them', () => {
  const profile = buildSkillProfile({
    solves: [
      solve({ problemId: 'p1', correctnessScore: 1, cohort: [1] }),
      solve({ problemId: 'p2', correctnessScore: 1, cohort: [1] }),
      solve({ problemId: 'p3', correctnessScore: 1, cohort: [1] }),
    ],
    hiddenAxes: ['python'],
  });

  const owner = profileForViewer(profile, { isOwner: true });
  const company = profileForViewer(profile, { isOwner: false });

  const ownerPython = owner.axes.find((axis) => axis.axis === 'python');
  assert.ok(ownerPython, 'the student still sees what they hid');
  assert.equal(ownerPython.hidden, true);
  assert.equal(company.axes.find((axis) => axis.axis === 'python'), undefined);
});

test('the hidden-axis list is validated against the real axes', () => {
  assert.deepEqual(validateHiddenAxes(['python', 'rust']), { ok: true, axes: ['python', 'rust'] });
  assert.deepEqual(validateHiddenAxes([]), { ok: true, axes: [] });
  assert.equal(validateHiddenAxes(['python', 'python']).ok, true);
  assert.deepEqual(validateHiddenAxes(['python', 'python']).axes, ['python'], 'deduplicated');
  assert.equal(validateHiddenAxes(['blockchain']).ok, false);
  assert.equal(validateHiddenAxes('python').ok, false);
  assert.equal(validateHiddenAxes([1, 2]).ok, false);
});

test('a student with no graded work gets an empty profile, not zeroes', () => {
  const profile = buildSkillProfile({ solves: [] });
  assert.equal(profile.totalSolves, 0);
  for (const axis of profile.axes) {
    assert.equal(axis.score, null, `${axis.axis} must not read as zero skill`);
    assert.equal(axis.enoughData, false);
    assert.equal(axis.solveCount, 0);
  }
});

test('only graded work counts', () => {
  const profile = buildSkillProfile({
    solves: [
      solve({ problemId: 'p1', correctnessScore: 1, cohort: [1] }),
      solve({ problemId: 'p2', correctnessScore: null, cohort: [1] }),
      solve({ problemId: 'p3', correctnessScore: undefined, cohort: [1] }),
    ],
  });
  const python = profile.axes.find((axis) => axis.axis === 'python');
  assert.equal(python.solveCount, 1, 'an ungraded submission is not a solve');
  assert.equal(profile.totalSolves, 1);
});
