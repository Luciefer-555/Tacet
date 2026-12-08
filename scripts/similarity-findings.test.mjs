import test from 'node:test';
import assert from 'node:assert/strict';

import { namedFindings, MAX_COMPARED_SUBMISSIONS } from '../lib/similarityFindings.ts';

/**
 * What a mentor is shown for spec 2. A finding names two students and how
 * similar their work is, and nothing else: no verdict, no penalty, no code.
 * The code itself is a second, deliberate request.
 */

const pairs = [
  { score: 0.91, studentIds: ['s1', 's2'], submissionIds: ['a', 'b'] },
  { score: 0.72, studentIds: ['s2', 's3'], submissionIds: ['b', 'c'] },
];

const students = [
  { _id: 's1', username: 'Asha', collegeName: 'SVCE' },
  { _id: 's2', username: 'Ben', collegeName: 'SVCE' },
];

test('a finding carries each student name and a whole-number percentage', () => {
  const findings = namedFindings(pairs, students);
  assert.equal(findings[0].similarityPercent, 91);
  assert.deepEqual(findings[0].students.map((student) => student.name), ['Asha', 'Ben']);
  assert.deepEqual(findings[0].submissionIds, ['a', 'b']);
});

test('a student the lookup did not return is still named, never dropped', () => {
  const findings = namedFindings(pairs, students);
  assert.equal(findings.length, 2, 'a missing name must not remove a finding');
  assert.equal(findings[1].students[1].name, 'Unknown student');
  assert.equal(findings[1].students[1].id, 's3');
});

test('a finding holds no code and no verdict', () => {
  const finding = namedFindings(pairs, students)[0];
  assert.deepEqual(Object.keys(finding).sort(), ['similarityPercent', 'students', 'submissionIds']);
  assert.doesNotMatch(JSON.stringify(finding), /code|reject|verdict|penal|cheat/i);
});

test('the comparison is capped, because it is quadratic', () => {
  assert.ok(MAX_COMPARED_SUBMISSIONS >= 100, 'a pilot cohort must fit');
  assert.ok(MAX_COMPARED_SUBMISSIONS <= 500, 'an uncapped n-squared comparison is a denial of service');
});

test('no submissions means no findings, not an error', () => {
  assert.deepEqual(namedFindings([], []), []);
});
