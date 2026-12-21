// Every expected output in the problem library is what its reference printed,
// so a reference with a wrong formula would pass its own tests. This runs the
// references' functions on inputs small enough to work out by hand, compares
// them with the hand-computed values written in knownvalues.py (the arithmetic
// is in the comments there), and checks properties that hold whatever the
// input, such as attention weights summing to 1. It also requires the same
// checks to reject each lazy fixture whose bug they can reach, so they are
// known to be able to fail.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const CHECKED = [
  'biz-clean-applicants',
  'biz-cost-per-ticket',
  'biz-latency-slo',
  'biz-llm-bill',
  'biz-retry-policy',
  'ml-softmax-stable',
  'nlp-suffix-stemmer',
  'nlp-tfidf',
  'staged-nlp-search-pipeline stage 3',
  'staged-nlp-search-pipeline stage 6',
  'staged-nlp-search-pipeline stage 7',
  'staged-tiny-cnn stage 1',
  'staged-tiny-cnn stage 2',
  'staged-tiny-cnn stage 3',
  'staged-tiny-transformer stage 4',
  'staged-tiny-transformer stage 5',
  'staged-tiny-transformer stage 8',
];

test('library references match hand-computed values and invariants, and the lazy fixtures do not', () => {
  const result = spawnSync(process.env.TACET_PYTHON || 'python', ['-I', 'scripts/problem-library/knownvalues.py'], { encoding: 'utf8' });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  const report = JSON.parse(result.stdout);
  assert.deepEqual(report.failures, []);
  assert.deepEqual([...report.checked].sort(), CHECKED);
  // Every checked reference has a lazy fixture whose bug the known values reach.
  assert.deepEqual([...report.lazyRejected].sort(), CHECKED);
});
