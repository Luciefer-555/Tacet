import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { inflateRawSync, crc32 } from 'node:zlib';
import { resolve } from 'node:path';

import { createZip } from '../lib/zipWriter.ts';
import {
  PORTFOLIO_MAX_ITEMS,
  eligibleForPortfolio,
  selectPortfolioItems,
  solutionFileName,
  portfolioReadme,
  portfolioGitignore,
  buildPortfolioRepo,
} from '../lib/portfolio.ts';

/** Read a store/deflate zip back out, so a test can assert on real archive bytes. */
function readZip(buffer) {
  const entries = new Map();
  let offset = 0;
  while (offset + 4 <= buffer.length && buffer.readUInt32LE(offset) === 0x04034b50) {
    const method = buffer.readUInt16LE(offset + 8);
    const storedCrc = buffer.readUInt32LE(offset + 14);
    const compSize = buffer.readUInt32LE(offset + 18);
    const nameLen = buffer.readUInt16LE(offset + 26);
    const extraLen = buffer.readUInt16LE(offset + 28);
    const name = buffer.subarray(offset + 30, offset + 30 + nameLen).toString('utf8');
    const dataStart = offset + 30 + nameLen + extraLen;
    const raw = buffer.subarray(dataStart, dataStart + compSize);
    const content = method === 8 ? inflateRawSync(raw) : Buffer.from(raw);
    assert.equal(crc32(content), storedCrc, `crc mismatch for ${name}`);
    entries.set(name, content.toString('utf8'));
    offset = dataStart + compSize;
  }
  return entries;
}

const SUBMISSION = {
  _id: 'sub-1',
  code: 'print(sum(int(x) for x in input().split()))\n',
  language: 'python',
  correctnessScore: 1, // fractions, as stored: 1 = every test passed
  attemptsUsed: 2,
  submittedAt: new Date('2026-12-01T10:30:00Z'),
  problem: {
    _id: 'prob-1',
    title: 'Ingest Feed Report',
    difficulty: 'Medium',
    problemFormat: 'coding',
  },
};

test('zip writer produces a readable archive with exact contents', () => {
  const zip = createZip([
    { path: 'README.md', content: '# Hello\n' },
    { path: 'src/main.py', content: 'print(1)\n' },
  ]);
  const entries = readZip(zip);
  assert.deepEqual([...entries.keys()], ['README.md', 'src/main.py']);
  assert.equal(entries.get('README.md'), '# Hello\n');
  assert.equal(entries.get('src/main.py'), 'print(1)\n');
  // End-of-central-directory signature must terminate the archive.
  assert.equal(zip.readUInt32LE(zip.length - 22), 0x06054b50);
  assert.equal(zip.readUInt16LE(zip.length - 12), 2, 'entry count in EOCD');
});

test('zip writer is byte-for-byte deterministic', () => {
  const entries = [{ path: 'a.txt', content: 'same' }];
  assert.ok(createZip(entries).equals(createZip(entries)));
});

test('zip writer refuses an absolute or traversing path', () => {
  assert.throws(() => createZip([{ path: '../escape.txt', content: 'x' }]), /path/i);
  assert.throws(() => createZip([{ path: '/etc/passwd', content: 'x' }]), /path/i);
});

test('only a graded coding submission with code is eligible', () => {
  assert.equal(eligibleForPortfolio(SUBMISSION), true);
  assert.equal(eligibleForPortfolio({ ...SUBMISSION, code: '' }), false);
  assert.equal(eligibleForPortfolio({ ...SUBMISSION, code: null }), false);
  assert.equal(eligibleForPortfolio({ ...SUBMISSION, correctnessScore: null }), false);
  assert.equal(eligibleForPortfolio({ ...SUBMISSION, runOnly: true }), false);
});

test('nothing is selected unless the student opted that submission in', () => {
  const submissions = [SUBMISSION, { ...SUBMISSION, _id: 'sub-2' }];

  // Portfolio switched off: nothing, even with ids listed.
  assert.deepEqual(
    selectPortfolioItems({ enabled: false, includedSubmissionIds: ['sub-1', 'sub-2'] }, submissions),
    []
  );

  // Enabled but nothing opted in: still nothing.
  assert.deepEqual(selectPortfolioItems({ enabled: true, includedSubmissionIds: [] }, submissions), []);

  // Only the opted-in one.
  const picked = selectPortfolioItems({ enabled: true, includedSubmissionIds: ['sub-2'] }, submissions);
  assert.equal(picked.length, 1);
  assert.equal(picked[0]._id, 'sub-2');
});

test('selection caps the number of items', () => {
  const many = Array.from({ length: PORTFOLIO_MAX_ITEMS + 5 }, (_, i) => ({ ...SUBMISSION, _id: `s${i}` }));
  const picked = selectPortfolioItems(
    { enabled: true, includedSubmissionIds: many.map((s) => s._id) },
    many
  );
  assert.equal(picked.length, PORTFOLIO_MAX_ITEMS);
});

test('solution file name uses the language extension', () => {
  assert.equal(solutionFileName('ingest-feed-report', 'python'), 'ingest-feed-report/solution.py');
  assert.equal(solutionFileName('x', 'java'), 'x/Solution.java');
  assert.equal(solutionFileName('x', 'cpp'), 'x/solution.cpp');
  assert.equal(solutionFileName('x', 'c'), 'x/solution.c');
  assert.equal(solutionFileName('x', 'rust'), 'x/solution.rs');
  assert.equal(solutionFileName('x', 'unknown-lang'), 'x/solution.txt');
});

test('README is written in our own words and never repeats the problem statement', () => {
  const readme = portfolioReadme(
    { username: 'Asha R', headline: 'Backend and data work' },
    [{ ...SUBMISSION, slug: 'ingest-feed-report' }]
  );
  assert.match(readme, /Asha R/);
  assert.match(readme, /Backend and data work/);
  assert.match(readme, /Ingest Feed Report/);
  assert.match(readme, /python/i);
  assert.match(readme, /100%/);
  assert.match(readme, /2026-12-01/);
  assert.match(readme, /TACET/);
  // The statement text is the problem author's, not the student's: never copied in.
  assert.doesNotMatch(readme, /statement/i);
});

test('a pipe or bracket in a challenge title does not break the README table', () => {
  const readme = portfolioReadme({ username: 'Asha R', headline: '' }, [
    { ...SUBMISSION, slug: 'parse-a-b', problem: { title: 'Parse a|b [records]', difficulty: 'Easy' } },
  ]);
  const row = readme.split('\n').find((line) => line.includes('Parse a'));
  assert.ok(row, 'the row should be present');
  assert.match(row, /Parse a\\\|b \\\[records\\\]/, 'pipe and brackets must be escaped');
  // Only unescaped pipes are column separators: six columns means seven of them.
  const separators = (row.match(/(^|[^\\])\|/g) ?? []).length;
  assert.equal(separators, 7, `row gained a column: ${row}`);
});

test('gitignore covers the usual build output', () => {
  const ignore = portfolioGitignore();
  for (const line of ['node_modules/', '__pycache__/', 'target/', '*.class']) {
    assert.ok(ignore.split('\n').includes(line), `${line} should be ignored`);
  }
});

test('the repo bundle holds a README, a .gitignore and one solution file per item', () => {
  const { fileName, zip, itemCount } = buildPortfolioRepo(
    { username: 'Asha R', headline: '', profileId: 'tacet@asha' },
    { enabled: true, includedSubmissionIds: ['sub-1'] },
    [SUBMISSION]
  );
  assert.equal(itemCount, 1);
  assert.match(fileName, /^tacet-portfolio-[a-z0-9-]+\.zip$/);
  const entries = readZip(zip);
  assert.deepEqual([...entries.keys()].sort(), ['.gitignore', 'README.md', 'ingest-feed-report/solution.py']);
  assert.equal(entries.get('ingest-feed-report/solution.py'), SUBMISSION.code);
});

test('an export with nothing opted in produces no archive', () => {
  const result = buildPortfolioRepo(
    { username: 'Asha R', headline: '', profileId: 'tacet@asha' },
    { enabled: true, includedSubmissionIds: [] },
    [SUBMISSION]
  );
  assert.equal(result.itemCount, 0);
  assert.equal(result.zip, null);
});

test('hidden test case content never reaches the archive', () => {
  const withHidden = {
    ...SUBMISSION,
    testResults: [{ input: 'SECRET-HIDDEN-INPUT', expectedOutput: 'SECRET-HIDDEN-OUTPUT', hidden: true, passed: true }],
  };
  const { zip } = buildPortfolioRepo(
    { username: 'Asha R', headline: '', profileId: 'tacet@asha' },
    { enabled: true, includedSubmissionIds: ['sub-1'] },
    [withHidden]
  );
  const text = [...readZip(zip).values()].join('\n');
  assert.doesNotMatch(text, /SECRET-HIDDEN/);
});

/**
 * The portfolio is download-only: the server never sends a student's solution
 * anywhere. This guard fails the moment any portfolio file gains an outbound
 * call, which is the one thing the feature promises it will not do.
 */
test('no portfolio file makes an outbound network call', () => {
  const files = [
    'lib/portfolio.ts',
    'lib/zipWriter.ts',
    'app/api/user/portfolio/route.ts',
    'app/api/user/portfolio/export/route.ts',
  ];
  const forbidden = [/\bfetch\s*\(/, /\baxios\b/, /node:https?/, /require\(['"]https?['"]\)/, /github\.com/i, /XMLHttpRequest/];
  for (const file of files) {
    const source = readFileSync(resolve(process.cwd(), file), 'utf-8');
    for (const pattern of forbidden) {
      assert.doesNotMatch(source, pattern, `${file} must not reach the network (${pattern})`);
    }
  }
});

test('the portfolio page has no push-to-GitHub action', () => {
  const page = readdirSync(resolve(process.cwd(), 'app', 'portfolio'));
  assert.ok(page.includes('page.tsx'), 'app/portfolio/page.tsx should exist');
  const source = readFileSync(resolve(process.cwd(), 'app', 'portfolio', 'page.tsx'), 'utf-8');
  assert.doesNotMatch(source, /api\.github\.com/);
  assert.doesNotMatch(source, /accessToken|personalAccessToken|githubToken/i);
});
