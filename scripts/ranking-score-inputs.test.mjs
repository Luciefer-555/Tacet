import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { rankingProblemSecurityTagged } from '../lib/rankingResultPolicy.ts';

/**
 * Under RANKING_SCORE_MODE=rubric the ranking service judges security only on
 * a problem tagged security. The app is what tells it. The explain-your-code
 * quiz number is never sent (D-67).
 */

test('only the security skill tag marks a problem as security-tagged', () => {
  assert.equal(rankingProblemSecurityTagged(['security']), true);
  assert.equal(rankingProblemSecurityTagged(['python', 'security']), true);
  for (const tags of [[], ['python'], ['ai', 'sql'], undefined, null, 'security', [' security'], ['Security ']]) {
    assert.equal(rankingProblemSecurityTagged(tags), false, JSON.stringify(tags));
  }
});

test('the rank job sends the security tag and never the quiz score', () => {
  const source = readFileSync(new URL('../lib/rankingJobs.ts', import.meta.url), 'utf8');
  assert.match(source, /securityTagged: rankingProblemSecurityTagged\(/);
  assert.doesNotMatch(source, /explainScore/);
  assert.match(source, /\.select\('stages skillTags templateKind'\)/);
});
