import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { rankingProblemSecurityTagged, rankingExplainScore } from '../lib/rankingResultPolicy.ts';

/**
 * Under RANKING_SCORE_MODE=rubric the ranking service judges security only on
 * a problem tagged security, and counts the explain-your-code score as the
 * understanding criterion. The app is what tells it both.
 */

test('only the security skill tag marks a problem as security-tagged', () => {
  assert.equal(rankingProblemSecurityTagged(['security']), true);
  assert.equal(rankingProblemSecurityTagged(['python', 'security']), true);
  for (const tags of [[], ['python'], ['ai', 'sql'], undefined, null, 'security', [' security'], ['Security ']]) {
    assert.equal(rankingProblemSecurityTagged(tags), false, JSON.stringify(tags));
  }
});

test('an explain score is passed on only when it is a real 0-100 number', () => {
  assert.equal(rankingExplainScore(0), 0);
  assert.equal(rankingExplainScore(72), 72);
  assert.equal(rankingExplainScore(100), 100);
  for (const value of [null, undefined, -1, 101, Number.NaN, Infinity, '80', true]) {
    assert.equal(rankingExplainScore(value), null, String(value));
  }
});

test('the rank job sends both, and reads the fields it needs', () => {
  const source = readFileSync(new URL('../lib/rankingJobs.ts', import.meta.url), 'utf8');
  assert.match(source, /securityTagged: rankingProblemSecurityTagged\(/);
  assert.match(source, /explainScore: rankingExplainScore\(submission\.explainScore\)/);
  assert.match(source, /\.select\('stages skillTags'\)/);
  assert.match(source, /\.select\('[^']*\bexplainScore\b[^']*'\)/);
});
