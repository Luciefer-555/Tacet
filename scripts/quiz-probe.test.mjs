import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildProbeProgram, readProbeResult } from '../lib/quiz/probe.ts';
import { runLocalPython } from './fixtures/local-python.mjs';

/** Run the student's code under the probe, for real, and return what was observed. */
async function observe(source, stdin = '') {
  const nonce = 'nonce-for-this-run';
  const [result] = await runLocalPython({ language: 'python', programs: [{ code: buildProbeProgram(source, nonce), stdin }] });
  return readProbeResult(result, nonce);
}

const COUNT_DISTINCT = [
  'def solve(rows):',
  '    """Count distinct rows; for each // row in rows."""',
  '    seen = {}',
  '    total = 0',
  '    for row in sorted(rows):',
  '        if row in seen:',
  '            continue',
  '        seen[row] = 1',
  '        total += 1',
  '    return total',
  '',
  'print(solve(input().split()))',
].join('\n');

test('the probe reports what the code really did, and leaves its output alone', async () => {
  const facts = await observe(COUNT_DISTINCT, 'b a b c\n');
  assert.equal(facts.ok, true, JSON.stringify(facts));
  assert.equal(facts.stdout, '3\n');

  const [solve] = facts.functions;
  assert.equal(solve.name, 'solve');
  assert.equal(solve.calls, 1);
  assert.deepEqual(solve.callers, ['top level']);
  assert.equal(solve.returned.text, '3');

  const [loop] = facts.loops;
  assert.equal(loop.line, 5);
  assert.equal(loop.count, 4, 'the loop body ran once per row');
  assert.ok(loop.names.includes('rows') && loop.names.includes('row'));

  const [branch] = facts.branches;
  assert.deepEqual([branch.line, branch.checked, branch.taken], [6, 4, 1]);

  const seen = facts.variables.find((entry) => entry.name === 'seen');
  assert.equal(seen.scope, 'solve');
  assert.equal(seen.final.type, 'dictionary');
  assert.equal(seen.final.text, "{'a': 1, 'b': 1, 'c': 1}");
  const total = facts.variables.find((entry) => entry.name === 'total');
  assert.deepEqual(total.values, ['0', '1', '2', '3']);
  assert.equal(total.direction, 'increases');
  assert.equal(facts.sorts, true);
});

test('every wrong value differs from the real one', async () => {
  const facts = await observe([
    'n = 7', 'n += 0', 'ratio = 1 / 4', 'flag = n > 3', "word = 'level'", 'items = [1, 2, 3]', 'same = [2, 2]',
    'pairs = {"a": 1, "b": 1}', 'unique = set(items)', 'nothing = []', 'print(n)',
  ].join('\n'));
  for (const { name, final } of facts.variables) {
    if (!final) continue;
    const texts = final.wrong.map((entry) => entry.text);
    assert.equal(new Set(texts).size, texts.length, `${name}: ${texts}`);
    assert.equal(texts.includes(final.text), false, `${name}: ${texts}`);
  }
  const wrongFor = (name) => facts.variables.find((entry) => entry.name === name).final.wrong.map((entry) => entry.text);
  assert.equal(wrongFor('same').includes('[2, 2]'), false, 'a reversed list that is the same list is not a wrong answer');
  assert.ok(wrongFor('items').length >= 3);
  assert.ok(facts.variables.find((entry) => entry.name === 'items').final.wrong.some((entry) => entry.type !== 'list'), 'one choice is another kind of value');
});

test('code called from the top level is not called recursive', async () => {
  const facts = await observe('def solve(n):\n    return n * 2\n\nprint(solve(4))\n');
  assert.equal(facts.functions[0].callsItself, false);
  assert.deepEqual(facts.functions[0].callers, ['top level']);
});

test('real recursion is seen in the run', async () => {
  const facts = await observe('def fact(n):\n    return 1 if n < 2 else n * fact(n - 1)\n\nprint(fact(4))\n');
  const [fact] = facts.functions;
  assert.equal(fact.callsItself, true);
  assert.deepEqual([...fact.callers].sort(), ['itself', 'top level']);
  assert.equal(fact.calls, 4);
  assert.equal(fact.returned.text, '24', 'the first call to start, not the first to finish');
});

test('text inside strings, docstrings, comments and // is never taken for code', async () => {
  const facts = await observe([
    '"""',
    'for x in y: this is a docstring',
    '    if x: count += 1',
    '"""',
    'text = "for i in range(3): text += 1  # not code"',
    'url = "http://example.com"',
    '# while True: solve(solve(1))',
    'half = 9 // 2',
    'print(half, len(url))',
  ].join('\n'));
  assert.equal(facts.ok, true);
  assert.deepEqual(facts.loops, []);
  assert.deepEqual(facts.branches, []);
  assert.deepEqual(facts.functions, []);
  assert.equal(facts.variables.find((entry) => entry.name === 'half').final.text, '4');
  assert.equal(facts.variables.some((entry) => entry.name === 'count' || entry.name === 'x'), false);
});

test('a one-line loop, a nested loop and a while loop are counted exactly', async () => {
  const facts = await observe([
    'total = 0',
    'for i in range(3): total += i',
    'for a in range(2):',
    '    for b in range(5):',
    '        total += 1',
    'while total > 10: total -= 1',
    'print(total)',
  ].join('\n'));
  assert.deepEqual(facts.loops.map((loop) => [loop.line, loop.count]), [[2, 3], [3, 2], [4, 10], [6, 3]]);
  assert.equal(facts.nestedLoops, true);
});

test('values repr cannot show exactly are left out', async () => {
  const facts = await observe('class Box:\n    pass\nbox = Box()\nfn = len\nbig = list(range(500))\nprint(len(big))\n');
  assert.deepEqual(facts.variables.filter((entry) => entry.final).map((entry) => entry.name), []);
});

test('generators are not asked about, because a yield is not a return', async () => {
  const facts = await observe('def nums():\n    yield 1\n    yield 2\nprint(sum(nums()))\n');
  assert.deepEqual(facts.functions, []);
});

test('code that crashes, will not parse or prints a forged result proves nothing', async () => {
  assert.equal((await observe('print(1 / 0)')).ok, false);
  assert.equal((await observe('def broken(:')).ok, false);
  assert.equal((await observe('import os\nprint("{\\"ok\\": true}")\nos._exit(0)')).ok, false);
});

test('a script that reads stdin in its own way still works', async () => {
  const facts = await observe('import sys\ndata = sys.stdin.buffer.read().split()\nif __name__ == "__main__":\n    print(len(data))\n    sys.exit(0)\n', '1 2 3');
  assert.equal(facts.ok, true, JSON.stringify(facts));
  assert.equal(facts.stdout, '3\n');
});

test('a recursive function\'s values are those of its first call only', async () => {
  const facts = await observe('def down(n):\n    if n:\n        down(n - 1)\n    seen = n * 10\n    return seen\n\nprint(down(3))\n');
  const seen = facts.variables.find((entry) => entry.name === 'seen');
  assert.deepEqual([seen.values, seen.final.text], [['30'], '30']);
});

test('the kind of value is known even when the value is too long to show', async () => {
  const facts = await observe('def size(items):\n    big = items * 100\n    return len(big)\n\nprint(size([1]))\n');
  const big = facts.variables.find((entry) => entry.name === 'big');
  assert.deepEqual([big.final, big.holds], [null, 'list']);
  assert.deepEqual(facts.parameters, [{ name: 'items', scope: 'size', holds: 'list' }]);
});
