import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import {
  createFocusTracker,
  INTEGRITY_EVENTS,
  integrityCounters,
  integrityEventSchema,
  integrityNote,
  LARGE_PASTE_CHARS,
  pasteEventType,
} from '../lib/integritySignals.ts';

/**
 * Integrity signals are a note for the company: counts and times, never what
 * was pasted, and nothing that grades, ranks or accepts a submission reads them.
 */

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (file) => readFileSync(path.join(ROOT, file), 'utf8');

test('a paste is large from the named threshold up', () => {
  assert.equal(pasteEventType(LARGE_PASTE_CHARS - 1), 'paste');
  assert.equal(pasteEventType(LARGE_PASTE_CHARS), 'large_paste');
});

test('a large paste counts as a paste too', () => {
  assert.deepEqual(integrityCounters('paste'), { pasteCount: 1 });
  assert.deepEqual(integrityCounters('large_paste'), { pasteCount: 1, largePasteCount: 1 });
  assert.deepEqual(integrityCounters('focus_loss'), { focusLossCount: 1 });
});

test('hiding the tab and losing the window are one departure, until the student comes back', () => {
  const tracker = createFocusTracker();
  assert.equal(tracker.left(), true, 'the first signal is the departure');
  assert.equal(tracker.left(), false, 'the second signal of the same departure is not another one');
  tracker.returned();
  assert.equal(tracker.left(), true);
});

test('an event carries its type and nothing else, so pasted text cannot be sent', () => {
  for (const type of INTEGRITY_EVENTS) assert.equal(integrityEventSchema.safeParse({ type }).success, true);
  assert.equal(integrityEventSchema.safeParse({ type: 'paste', text: 'print(1)' }).success, false);
  assert.equal(integrityEventSchema.safeParse({ type: 'paste', at: '2020-01-01' }).success, false, 'the server sets the time');
  assert.equal(integrityEventSchema.safeParse({ type: 'copy' }).success, false);
});

test('the note states the counts in plain words, and a missing record says so', () => {
  assert.equal(integrityNote({ pasteCount: 2, largePasteCount: 1, focusLossCount: 3 }), 'Pasted 2 times (1 large). Left the page 3 times.');
  assert.equal(integrityNote({ pasteCount: 1, largePasteCount: 0, focusLossCount: 1 }), 'Pasted 1 time. Left the page 1 time.');
  assert.equal(integrityNote(null), 'No pastes and no time away from the page were recorded.');
});

test('nothing that grades, ranks, releases or accepts a submission reads integrity signals', () => {
  const allowed = new Set([
    'lib/integritySignals.ts', 'lib/integrityStore.ts', 'lib/reviewSubmissions.ts', 'lib/dataRetention.ts', 'lib/dataRetentionStore.ts',
    'lib/rateLimitMode.ts', 'lib/recoveryRateLimit.ts',
    'app/api/integrity/[problemId]/route.ts', 'lib/dbReviewSubmissions.ts', 'models/integrityLog.ts',
  ]);
  const files = ['lib', 'app/api', 'models', 'ranking-service'].flatMap((dir) =>
    readdirSync(path.join(ROOT, dir), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && /\.(ts|py)$/.test(entry.name) && !/venv|node_modules/.test(entry.parentPath))
      .map((entry) => path.relative(ROOT, path.join(entry.parentPath, entry.name)).replaceAll('\\', '/')));
  assert.ok(files.includes('app/api/submissions/create/route.ts'), 'the scan reaches the submission route');
  const readers = files.filter((file) => !allowed.has(file) && /integrity(Log|Store|Signals|Note)|IntegrityLog|focusLossCount|pasteCount/.test(read(file)));
  assert.deepEqual(readers, []);
});

test('the ranked list and the CSV export carry no integrity signal', () => {
  const source = read('lib/reviewSubmissions.ts');
  const list = source.slice(source.indexOf('export async function listProblemSubmissions'), source.indexOf('export async function getProblemSubmission'));
  const csv = source.slice(source.indexOf('export async function exportRankedRows'));
  assert.doesNotMatch(list, /integrity/i);
  assert.doesNotMatch(csv, /integrity/i);
  const database = read('lib/dbReviewSubmissions.ts');
  assert.doesNotMatch(database.slice(database.indexOf('export async function exportDbRows')), /integrity/i);
});

test('the editor never blocks a paste and never waits for the log', () => {
  const hook = read('components/integrity-log.tsx');
  assert.doesNotMatch(hook, /preventDefault|stopPropagation|return true/);
  assert.match(hook, /\.catch\(\(\) => \{\}\)/, 'a failed log call is swallowed');
  assert.doesNotMatch(hook, /body: JSON\.stringify\(\{[^}]*text/, 'pasted text is never sent');
});
