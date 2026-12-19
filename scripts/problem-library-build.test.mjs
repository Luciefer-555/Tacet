// The problem library's seed files are generated: every expected output is what
// the reference printed when scripts/problem-library/build.py ran it. This
// fails when a file in problems/pilot/ was edited by hand or its sources in
// problems/library-src/ changed without a rebuild.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

test('every library seed file matches a fresh build from its sources', () => {
  const result = spawnSync(process.env.TACET_PYTHON || 'python', ['-I', 'scripts/problem-library/build.py', '--check'], { encoding: 'utf8' });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
});
