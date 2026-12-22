// Hardening of the original pilot problems (the ones written by hand in
// problems/pilot/, before the problem library): the library's own checks, the
// case generator's drift check, and a few answers worked out by hand.
//
// The set was eight; its two Rust problems are not listed because their
// references need a Rust toolchain to run, and expected outputs are never typed
// in without running the reference.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { defineLibrarySuite } from './problem-library/suite.mjs';
import { firstFailure, loadLibraryProblem } from './problem-library/checks.mjs';

const ORIGINAL = [
  { slug: 'ai-context-window-trim', layer: 0, track: 'ai' },
  { slug: 'ai-embedding-topk', layer: 0, track: 'ai' },
  { slug: 'python-ingest-feed-report', layer: 0, track: 'python' },
  { slug: 'python-retry-backoff-schedule', layer: 0, track: 'python', fixedShapeInput: true },
  { slug: 'security-log-redaction', layer: 0, track: 'security' },
  { slug: 'security-token-claim-check', layer: 0, track: 'security' },
];

defineLibrarySuite(ORIGINAL);

test('the original problems match a fresh run of their case generator', () => {
  const result = spawnSync(process.env.TACET_PYTHON || 'python', ['-I', 'scripts/pilot-original/build.py', '--check'], { encoding: 'utf8' });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
});

for (const { slug } of ORIGINAL) {
  test(`${slug}: printing the visible answers back is rejected`, async () => {
    const { raw } = loadLibraryProblem(slug);
    const known = raw.testCases.filter((c) => !c.hidden).map((c) => [c.input, c.expectedOutput]);
    const hardCoded = `import sys\nKNOWN = dict(${JSON.stringify(known)})\nprint(KNOWN.get(sys.stdin.read(), ""))\n`;
    assert.notEqual(await firstFailure(hardCoded, raw.testCases.filter((c) => c.hidden)), -1);
  });
}

const range = (n) => Array.from({ length: n }, (_, i) => i).join('\n');

// Each answer below was worked out from the statement, not copied from a run.
const BY_HAND = {
  'ai-context-window-trim': [
    // Budget 4: "last one" costs 2 (2 left), the 7-word message does not fit, so stop.
    ['4\nuser:small\nuser:very long message of many words right here\nuser:last one\n', 'user:last one'],
    // "same words" costs 2; budget 4 holds two of the five copies.
    [`4\n${'user:same words\n'.repeat(5)}`, 'user:same words\nuser:same words'],
    // "System" is not "system"; "ratio 3:1 now" is 3 words and uses the whole budget.
    ['3\nSystem:keep me not\nuser:ratio 3:1 now\n', 'user:ratio 3:1 now'],
  ],
  'ai-embedding-topk': [
    // Four identical vectors tie; ASCII order puts "B" before "a10" before "a2".
    ['3\n1 2\nb 2 4\nB 2 4\na10 2 4\na2 2 4\n', 'B\na10\na2'],
    // cos(long) = 100 / sqrt(20000) = 0.707, cos(aligned) = 1.
    ['1\n1 0\nlong 100 100\naligned 1 0\n', 'aligned'],
    // A zero query scores everything 0, so ids decide.
    ['2\n0 0\nb 1 1\na 5 5\n', 'a\nb'],
  ],
  'python-ingest-feed-report': [
    // Rows 1 to 4 break the amount format; row 5 has four fields because of its comma.
    ['id,email,amount\n1,a@b.com,1.000\n2,a@b.com,12.00x\n3,a@b.com,.50\n4,a@b.com,5.\n5,a@b.com,1,234.00\n',
      'row 1: amount\nrow 2: amount\nrow 3: amount\nrow 4: amount\nrow 5: fields\nok 0'],
    // A blank line between rows is a row with one field.
    ['id,email,amount\n1,a@b.com,1.00\n\n2,a@b.com,2.00\n', 'row 2: fields\nok 2'],
  ],
  'python-retry-backoff-schedule': [
    // Waits 2, 4, 8 give 0, 2, 6, 14, and 14 is exactly the deadline.
    ['2 100 14 10\n', '0\n2\n6\n14'],
    // The cap is below the base, so every wait is 4.
    ['30 4 12 10\n', '0\n4\n8\n12'],
    // One second apart, 1500 attempts.
    ['1 1 100000 1500\n', range(1500)],
  ],
  'security-log-redaction': [
    // Seven characters after sk- stay, eight go.
    ['a sk-abcdefg b\na sk-abcdefgh b\nsk-ABCDEFGH12-tail\n', 'a sk-abcdefg b\na [REDACTED] b\n[REDACTED]-tail'],
    ['bearer abc\nroot@localhost\nto a@b.co,c@d.io\n', 'bearer abc\nroot@localhost\nto ***@b.co,***@d.io'],
    ['a\n\nBearer x\n', 'a\n\nBearer [REDACTED]'],
  ],
  'security-token-claim-check': [
    // The first failing check is named: alg before expiry before audience.
    ['100\np|none|1|x\nq|RS256|1|x\n', 'p REJECT alg\nq REJECT expired'],
    ['100\nd|ES256|101|tacet\nd|ES256|101|tacet\n', 'd ACCEPT\nd ACCEPT'],
    ['100\ne|RS256|101|\nf|RS256|101|tacet2\n', 'e REJECT aud\nf REJECT aud'],
  ],
};

for (const [slug, cases] of Object.entries(BY_HAND)) {
  test(`${slug}: published answers match the ones worked out by hand`, () => {
    const published = new Map(loadLibraryProblem(slug).raw.testCases.map((c) => [c.input, c.expectedOutput]));
    for (const [input, expected] of cases) assert.equal(published.get(input), expected, JSON.stringify(input));
  });
}

// An exact second opinion on the ranking: compare sign(dot) * dot^2 / |d|^2 as
// fractions, which orders like cosine similarity without any rounding.
test('ai-embedding-topk: every published ranking matches exact arithmetic', () => {
  for (const { input, expectedOutput } of loadLibraryProblem('ai-embedding-topk').raw.testCases) {
    const [k, queryLine, ...rows] = input.trimEnd().split('\n');
    if (input.includes('.')) continue; // the one public example with halves
    const query = queryLine.split(' ').map(BigInt);
    const zeroQuery = query.every((v) => v === 0n);
    const docs = rows.map((row) => {
      const [id, ...values] = row.split(' ');
      const vector = values.map(BigInt);
      const dot = vector.reduce((sum, v, i) => sum + v * query[i], 0n);
      const norm = vector.reduce((sum, v) => sum + v * v, 0n);
      return norm === 0n || zeroQuery ? { id, top: 0n, bottom: 1n } : { id, top: dot < 0n ? -dot * dot : dot * dot, bottom: norm };
    });
    docs.sort((a, b) => {
      const difference = b.top * a.bottom - a.top * b.bottom;
      if (difference !== 0n) return difference > 0n ? 1 : -1;
      return a.id < b.id ? -1 : 1;
    });
    assert.equal(docs.slice(0, Number(k)).map((d) => d.id).join('\n'), expectedOutput);
  }
});
