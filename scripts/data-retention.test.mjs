import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import {
  RETENTION_MONTHS,
  DELETION_TARGETS,
  UNTOUCHED_BY_DELETION,
  lastActivityOf,
  retentionCutoff,
  isPastRetention,
  deletionPlan,
  deletionSummary,
} from '../lib/dataRetention.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const STUDENT = '6b1a37216b30174596e38df6';

test('the retention window is twelve months', () => {
  assert.equal(RETENTION_MONTHS, 12);
});

test('last activity is the most recent thing the student actually did', () => {
  const joined = new Date('2026-01-01T00:00:00Z');
  const submitted = new Date('2026-06-15T00:00:00Z');
  const loggedOut = new Date('2026-08-01T00:00:00Z');
  assert.equal(
    lastActivityOf({ joinedAt: joined, loggedOutAt: loggedOut, lastSubmissionAt: submitted }).toISOString(),
    loggedOut.toISOString()
  );
  // A student who joined and never did anything else is measured from joining,
  // so an abandoned account still ages out rather than living for ever.
  assert.equal(lastActivityOf({ joinedAt: joined }).toISOString(), joined.toISOString());
});

test('a missing joinedAt does not make an account immortal or instantly expired', () => {
  assert.equal(lastActivityOf({}), null);
  // Nothing is known about this account, so the sweep must not guess. It is
  // reported, not deleted.
  assert.equal(isPastRetention({}, new Date('2030-01-01T00:00:00Z')), false);
});

test('the cutoff is twelve months before now, and the boundary is not past it', () => {
  const now = new Date('2027-06-15T00:00:00Z');
  assert.equal(retentionCutoff(now).toISOString(), '2026-06-15T00:00:00.000Z');
  // Exactly twelve months is still inside the window: the sweep deletes what
  // is older than the window, never what is at its edge.
  assert.equal(isPastRetention({ joinedAt: new Date('2026-06-15T00:00:00Z') }, now), false);
  assert.equal(isPastRetention({ joinedAt: new Date('2026-06-14T23:59:59Z') }, now), true);
  assert.equal(isPastRetention({ joinedAt: new Date('2027-01-01T00:00:00Z') }, now), false);
});

test('the plan covers every collection that holds something about the student', () => {
  const plan = deletionPlan(STUDENT);
  const collections = plan.map((step) => step.model);
  for (const target of DELETION_TARGETS) {
    assert.ok(collections.includes(target.model), `${target.model} is not in the plan`);
  }
  // Every step names the field it matches on, so a plan can be read without
  // reading the code that runs it.
  for (const step of plan) {
    assert.ok(step.field, `${step.model} has no field`);
    assert.deepEqual(step.filter, { [step.field]: STUDENT });
  }
});

test('the grading audit is never touched, because it is append-only', () => {
  const plan = deletionPlan(STUDENT);
  assert.ok(!plan.some((step) => step.model === 'GradingAudit'));
  assert.ok(UNTOUCHED_BY_DELETION.some((entry) => entry.model === 'GradingAudit'));
  // And the reason is written down where the next person will read it.
  const entry = UNTOUCHED_BY_DELETION.find((item) => item.model === 'GradingAudit');
  assert.match(entry.reason, /append-only|cannot be (rewritten|changed)/i);
});

test('every untouched collection has a stated reason', () => {
  for (const entry of UNTOUCHED_BY_DELETION) {
    assert.ok(entry.reason && entry.reason.length > 20, `${entry.model} has no real reason`);
  }
});

test('an invalid id produces no plan at all, rather than a plan that matches everything', () => {
  assert.deepEqual(deletionPlan('not-an-id'), []);
  assert.deepEqual(deletionPlan(''), []);
  assert.deepEqual(deletionPlan(null), []);
});

test('the summary counts what was removed and names what was left', () => {
  const summary = deletionSummary([
    { model: 'Submission', field: 'studentId', deleted: 3 },
    { model: 'HintRound', field: 'studentId', deleted: 0 },
  ]);
  assert.equal(summary.documentsDeleted, 3);
  assert.equal(summary.collectionsTouched, 1);
  assert.ok(summary.untouched.includes('GradingAudit'));
});

test('the sweep script refuses to write unless it is told to, twice', () => {
  const source = readFileSync(path.join(ROOT, 'scripts/retention-sweep.mjs'), 'utf8');
  // Dry run is the default, and deleting needs an explicit flag.
  assert.match(source, /--apply/);
  assert.match(source, /dryRun/);
  // No destructive call may run without the flag being checked first.
  const deleteIndex = source.search(/deleteMany|deleteOne/);
  const flagIndex = source.search(/--apply/);
  assert.ok(flagIndex !== -1 && flagIndex < deleteIndex, 'the apply flag must be read before anything deletes');
  // Required configuration, no fallback.
  assert.match(source, /MONGODB_URI/);
  assert.ok(!/MONGODB_URI\s*\|\|\s*['"]/.test(source), 'the sweep must not fall back to a default connection string');
});
