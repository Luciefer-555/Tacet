import test from 'node:test';
import assert from 'node:assert/strict';
import { planMentorClassMigration } from './classes-migration-lib.mjs';

const record = (overrides = {}) => ({
  _id: 'mentor-problem-1',
  postedByRole: 'mentor',
  problemType: 'class_assignment',
  classId: 'class-1',
  visibility: 'restricted',
  ...overrides,
});

test('migration preserves unique active codes and does not reactivate revoked or expired links', () => {
  const rows = planMentorClassMigration({
    standard: [record({ shareCode: 'KEEP2345', shareExpiresAt: new Date('2030-01-01'), shareRevokedAt: new Date('2025-01-01') })],
    generateCode: () => 'NEWCODE2',
  });
  assert.equal(rows[0].update.$set.problemType, 'mentor_challenge');
  assert.equal(rows[0].update.$set.shareCode, 'KEEP2345');
  assert.equal(rows[0].update.$set.shareRevokedAt, undefined);
  assert.deepEqual(rows[0].update.$unset, { classId: '' });
});

test('migration resolves a share-code collision across problems and dbproblems', () => {
  const rows = planMentorClassMigration({
    standard: [record({ _id: 'standard-1', shareCode: 'COLLIDE1' })],
    database: [record({ _id: 'database-1', shareCode: 'COLLIDE1' })],
    generateCode: (() => { const codes = ['REPAAC22', 'REPAAC23']; return () => codes.shift(); })(),
  });
  assert.deepEqual(rows.map((row) => row.update.$set.shareCode), ['REPAAC22', 'REPAAC23']);
  assert.notEqual(rows[0].update.$set.shareCode, rows[1].update.$set.shareCode);
});

test('migration reserves codes used by records outside the migration', () => {
  const rows = planMentorClassMigration({
    standard: [record({ _id: 'standard-target', shareCode: null })],
    database: [record({ _id: 'company-record', postedByRole: 'hiring_manager', problemType: 'company', classId: null, shareCode: 'TAKEN222' })],
    generateCode: (() => { const codes = ['TAKEN222', 'FRESH222']; return () => codes.shift(); })(),
  });
  assert.equal(rows[0].update.$set.shareCode, 'FRESH222');
});

test('migration is idempotent and ignores non-mentor class-shaped records', () => {
  const rows = planMentorClassMigration({
    standard: [record({ legacyClassMigrationVersion: 1 }), record({ _id: 'company', postedByRole: 'hiring_manager' })],
    generateCode: () => 'UNUSED22',
  });
  assert.equal(rows.length, 0);
});
