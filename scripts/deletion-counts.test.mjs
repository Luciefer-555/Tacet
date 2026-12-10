import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import {
  DELETION_REASONS,
  deletionCounts,
  buildPilotMetrics,
  emptyPilotMetrics,
  leafNumbers,
} from '../lib/pilotMetrics.ts';

const ROOT = path.resolve(import.meta.dirname, '..');

test('a deletion is recorded by reason, and the reasons are closed', () => {
  assert.deepEqual([...DELETION_REASONS].sort(), ['request', 'retention']);
});

test('deletion counts separate what a student asked for from what the sweep took', () => {
  const counts = deletionCounts([
    { reason: 'request', deletions: 4 },
    { reason: 'retention', deletions: 11 },
  ]);
  assert.equal(counts.onRequest, 4);
  assert.equal(counts.afterRetention, 11);
  assert.equal(counts.total, 15);
});

test('an unknown reason is counted in the total but never invented as a bucket', () => {
  const counts = deletionCounts([{ reason: 'something-else', deletions: 2 }]);
  assert.equal(counts.onRequest, 0);
  assert.equal(counts.afterRetention, 0);
  assert.equal(counts.total, 2);
});

test('no deletions is zero, not absent', () => {
  const counts = deletionCounts([]);
  assert.deepEqual(counts, { onRequest: 0, afterRetention: 0, total: 0 });
});

test('the pilot metrics carry the deletion counts', () => {
  const metrics = buildPilotMetrics({
    challengesStarted: 2,
    challengesSubmitted: 1,
    tierCounts: [],
    jobs: [],
    failedJobs: 0,
    failedSubmissions: 0,
    queuedSubmissions: 0,
    problemsPerCompany: [],
    deletions: [{ reason: 'request', deletions: 1 }],
  });
  assert.equal(metrics.deletions.onRequest, 1);
  assert.equal(metrics.deletions.total, 1);
});

test('an empty pilot reports zero deletions like everything else', () => {
  const empty = emptyPilotMetrics();
  assert.deepEqual(empty.deletions, { onRequest: 0, afterRetention: 0, total: 0 });
  // Still counts only: nothing in the payload is anything but a number.
  for (const value of leafNumbers(empty.deletions)) {
    assert.equal(value, 0);
  }
});

test('a deletion record holds no identity at all', () => {
  const schema = readFileSync(path.join(ROOT, 'models/deletionRecord.ts'), 'utf8');
  for (const forbidden of ['studentId', 'userId', 'email', 'username', 'name', 'profileId', 'collegeId', 'ip']) {
    assert.ok(
      !new RegExp(`^\\s*${forbidden}\\s*:`, 'm').test(schema),
      `${forbidden} must not be a field on the deletion record: the whole point is a tally with nobody in it`
    );
  }
  // What it does hold: when, why, and how much.
  assert.match(schema, /deletedAt/);
  assert.match(schema, /reason/);
  assert.match(schema, /documentsDeleted/);
});
