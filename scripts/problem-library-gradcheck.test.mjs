// Every expected output in the problem library is what its reference printed,
// so a reference with wrong calculus would pass its own tests. This checks the
// analytic gradients in the references against central finite differences,
// and checks that the same comparison rejects the lazy fixtures whose bug is a
// wrong gradient, so the check is known to be able to fail.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

test('library reference gradients match finite differences, and wrong-gradient fixtures do not', () => {
  const result = spawnSync(process.env.TACET_PYTHON || 'python', ['-I', 'scripts/problem-library/gradcheck.py'], { encoding: 'utf8' });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  const report = JSON.parse(result.stdout);
  assert.deepEqual(report.checked.sort(), [
    'ml-l1-l2-penalty',
    'ml-leaky-relu',
    'ml-logistic-gd-step',
    'ml-mse-gradient',
    'staged-tiny-neural-net stage 3',
    'staged-tiny-neural-net stage 4',
    'staged-tiny-rnn stage 4',
  ]);
  assert.deepEqual(report.lazyRejected.sort(), [
    'ml-mse-gradient',
    'staged-tiny-neural-net stage 3',
    'staged-tiny-neural-net stage 4',
    'staged-tiny-rnn stage 4',
  ]);
});
