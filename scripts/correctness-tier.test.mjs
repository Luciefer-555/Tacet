import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CORRECTNESS_TIERS,
  tierOfPassRate,
  tierLabel,
  aiScoreBand,
  finalRankingOrder,
  RANKED_LIST_SORT,
  publicScoreView,
} from '../lib/correctnessTier.ts';

// The calibration set's own numbers (ranking-service/tools/calibration_set.py),
// with the AI scores the lean panel actually gave them on 2026-12-09. The point
// of these two rows: the panel scored the crasher ABOVE the off-by-one (74
// against 65) even though the sandbox had already said it passes 1 of 5 tests
// against 3 of 5. Correctness has to settle that, not the panel.
const CRASHER = { _id: 'crashes-on-empty', correctnessScore: 1 / 5, aiScore: 74 };
const OFF_BY_ONE = { _id: 'off-by-one', correctnessScore: 3 / 5, aiScore: 65 };

test('the tiers run from every test passing down to none', () => {
  assert.equal(tierOfPassRate(1), tierOfPassRate(1.0));
  assert.ok(tierOfPassRate(1) > tierOfPassRate(0.95), 'all tests passing is its own tier');
  assert.ok(tierOfPassRate(0.95) > tierOfPassRate(0.6));
  assert.ok(tierOfPassRate(0.6) > tierOfPassRate(0.2));
  assert.ok(tierOfPassRate(0.2) > tierOfPassRate(0));
  assert.equal(tierOfPassRate(null), tierOfPassRate(0), 'ungraded is no better than failing');
  assert.equal(tierOfPassRate(undefined), tierOfPassRate(0));
  // A rate outside 0..1 is a bug upstream, not a new tier.
  assert.equal(tierOfPassRate(1.5), tierOfPassRate(1));
  assert.equal(tierOfPassRate(-1), tierOfPassRate(0));
  assert.equal(CORRECTNESS_TIERS.length, 5);
  assert.ok(CORRECTNESS_TIERS.every((tier) => tier.label && Number.isInteger(tier.rank)));
});

test('a submission that passes more hidden tests ranks above one the panel liked better', () => {
  const ordered = finalRankingOrder([CRASHER, OFF_BY_ONE]);
  assert.deepEqual(ordered.map((row) => row._id), ['off-by-one', 'crashes-on-empty']);
  // And the AI score, which disagrees, is not what put it there.
  assert.ok(CRASHER.aiScore > OFF_BY_ONE.aiScore, 'the panel really did prefer the crasher');
});

test('the AI score only orders submissions inside one tier', () => {
  const rows = [
    { _id: 'passes-all-weak-panel', correctnessScore: 1, aiScore: 40 },
    { _id: 'passes-all-strong-panel', correctnessScore: 1, aiScore: 95 },
    { _id: 'passes-most', correctnessScore: 0.8, aiScore: 99 },
  ];
  assert.deepEqual(
    finalRankingOrder(rows).map((row) => row._id),
    ['passes-all-strong-panel', 'passes-all-weak-panel', 'passes-most'],
    'a 99 in a lower tier never overtakes a 40 in a higher one',
  );
});

test('within a tier a higher pass rate does not override the panel', () => {
  // Both "most tests pass", so the panel decides: this is what makes it a tier
  // rather than a sort by pass rate.
  const rows = [
    { _id: 'rate-0.9-score-50', correctnessScore: 0.9, aiScore: 50 },
    { _id: 'rate-0.8-score-90', correctnessScore: 0.8, aiScore: 90 },
  ];
  assert.equal(tierOfPassRate(0.9), tierOfPassRate(0.8), 'same tier, or this test proves nothing');
  assert.deepEqual(finalRankingOrder(rows).map((row) => row._id), ['rate-0.8-score-90', 'rate-0.9-score-50']);
});

test('an unranked submission sorts last and earliest wins a dead tie', () => {
  const rows = [
    { _id: 'later', correctnessScore: 0.6, aiScore: 70, submittedAt: '2026-12-02T10:00:00Z' },
    { _id: 'earlier', correctnessScore: 0.6, aiScore: 70, submittedAt: '2026-12-01T10:00:00Z' },
    { _id: 'never-ranked', correctnessScore: 0.6, aiScore: null, submittedAt: '2026-11-01T10:00:00Z' },
  ];
  assert.deepEqual(
    finalRankingOrder(rows).map((row) => row._id),
    ['earlier', 'later', 'never-ranked'],
    'a missing AI score waits at the back of its tier instead of counting as zero-beating',
  );
});

test('the whole calibration set orders correctness-first', () => {
  // Pass rates from the calibration set, AI scores from the lean run.
  const rows = [
    { _id: '01-correct-and-fast', correctnessScore: 1, aiScore: 95 },
    { _id: '02-correct-fast-no-structure', correctnessScore: 1, aiScore: 100 },
    { _id: '03-correct-sorted', correctnessScore: 1, aiScore: 82 },
    { _id: '04-correct-but-quadratic', correctnessScore: 1, aiScore: 37 },
    { _id: '05-correct-copied-verbatim', correctnessScore: 1, aiScore: 95 },
    { _id: '06-off-by-one', correctnessScore: 0.6, aiScore: 65 },
    { _id: '07-counts-all-not-distinct', correctnessScore: 0.2, aiScore: 52 },
    { _id: '08-crashes-on-empty-input', correctnessScore: 0.2, aiScore: 74 },
    { _id: '09-hardcoded-answer', correctnessScore: 0.2, aiScore: 9 },
    { _id: '10-nearly-empty', correctnessScore: 0, aiScore: 10 },
  ];
  const ordered = finalRankingOrder(rows).map((row) => row._id);

  // Every submission that passes every test comes before every one that does not.
  assert.deepEqual(ordered.slice(0, 5).sort(), [
    '01-correct-and-fast', '02-correct-fast-no-structure', '03-correct-sorted',
    '04-correct-but-quadratic', '05-correct-copied-verbatim',
  ]);
  assert.equal(ordered[5], '06-off-by-one', 'three of five tests beats one of five');
  assert.equal(ordered[9], '10-nearly-empty', 'the stub is last');
  assert.ok(
    ordered.indexOf('06-off-by-one') < ordered.indexOf('08-crashes-on-empty-input'),
    'the crasher must rank below the off-by-one whatever the panel said',
  );
});

test('the database sort key is tier first, so a page boundary cannot reorder the list', () => {
  const keys = Object.keys(RANKED_LIST_SORT);
  assert.equal(keys[0], 'stagesCompleted', 'completed stages come before deepest-stage correctness');
  assert.equal(keys[1], 'correctnessTier', 'the deepest stage tier comes before the panel score');
  assert.equal(RANKED_LIST_SORT.correctnessTier, -1);
  assert.equal(RANKED_LIST_SORT.aiScoreBandRank, -1, 'the panel orders by band inside a tier (D-58)');
  assert.equal(RANKED_LIST_SORT.submittedAt, 1);
  assert.ok(!('correctnessScore' in RANKED_LIST_SORT), 'the raw rate must not sort within a tier');
});

test('a tier has a label a person can read', () => {
  assert.match(tierLabel(tierOfPassRate(1)), /all tests/i);
  assert.match(tierLabel(tierOfPassRate(0)), /no tests/i);
  assert.equal(tierLabel(null), 'Not graded yet');
});

test('an AI score becomes a band, never a number, for anyone but the owner', () => {
  assert.equal(aiScoreBand(95), '90-100');
  assert.equal(aiScoreBand(90), '90-100');
  assert.equal(aiScoreBand(89), '80-89');
  assert.equal(aiScoreBand(37), '30-39');
  assert.equal(aiScoreBand(0), '0-9');
  assert.equal(aiScoreBand(null), null);
  assert.equal(aiScoreBand(undefined), null);
  // Out-of-range values are clamped rather than inventing a band.
  assert.equal(aiScoreBand(140), '90-100');
  assert.equal(aiScoreBand(-5), '0-9');
});

test('the public view of a submission carries the tier and the band but no raw score', () => {
  const view = publicScoreView({
    _id: 's1', correctnessScore: 0.6, aiScore: 65, aiRationale: 'because', aiFlags: ['slow'],
  });
  assert.equal(view.aiScore, undefined, 'a raw panel score is owner-only');
  assert.equal(view.aiRationale, undefined);
  assert.equal(view.aiFlags, undefined);
  assert.equal(view.aiScoreBand, '60-69');
  assert.match(view.correctnessTierLabel, /tests/i);
  assert.equal(view.correctnessScore, 0.6, 'the pass rate is the student\'s own result and stays');
});

test('the public view of an unranked submission promises nothing', () => {
  const view = publicScoreView({ _id: 's2', correctnessScore: null, aiScore: null });
  assert.equal(view.aiScoreBand, null);
  assert.equal(view.correctnessTierLabel, 'Not graded yet');
});
