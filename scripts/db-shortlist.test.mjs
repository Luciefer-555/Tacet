import assert from 'node:assert/strict';
import test from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

/** SQL and MongoDB submissions follow the blind rules coding submissions follow. */

const oid = () => new mongoose.Types.ObjectId();
const company = { userId: String(oid()), role: 'hiring_manager', companyId: 'COMP_A' };
const otherCompany = { userId: String(oid()), role: 'hiring_manager', companyId: 'COMP_B' };
const mentor = { userId: String(oid()), role: 'mentor', collegeId: 'COLLEGE_A' };
const otherMentor = { userId: String(oid()), role: 'mentor', collegeId: 'COLLEGE_A' };

let mongod;
let review;
let shared;
let DbSubmission;

test.before(async () => {
  mongod = await MongoMemoryServer.create();
  const url = new URL(mongod.getUri());
  url.pathname = '/db_shortlist_test';
  await mongoose.connect(url.toString());
  review = await import('../lib/dbReviewSubmissions.ts');
  shared = await import('../lib/reviewSubmissions.ts');
  ({ default: DbSubmission } = await import('../models/dbSubmission.ts'));
});

test.after(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

const collection = (name) => mongoose.connection.db.collection(name);
const PEOPLE = [
  { username: 'Asha Rao', email: 'asha@student.test', collegeName: 'Asha College' },
  { username: 'Bilal Khan', email: 'bilal@student.test', collegeName: 'Bilal College' },
  { username: 'Chitra Iyer', email: 'chitra@student.test', collegeName: 'Chitra College' },
];

/** One challenge with a late pass, an early pass and a failed query, in that order. */
async function seed(owner) {
  const problem = {
    _id: oid(), title: 'Slow query', dbType: 'sql', postedBy: new mongoose.Types.ObjectId(owner.userId),
    postedByRole: owner.role, companyId: owner.companyId ?? null, collegeId: owner.collegeId ?? null,
  };
  await collection('dbproblems').insertOne(problem);
  const rows = [];
  for (const [index, [passed, minute]] of [[true, 30], [true, 10], [false, 5]].entries()) {
    const student = { _id: oid(), ...PEOPLE[index] };
    await collection('users').insertOne({ ...student, profileId: `tacet@${student._id}`, phone: String(student._id), role: 'student' });
    const row = {
      _id: oid(), problemId: problem._id, studentId: student._id, dbType: 'sql', query: `SELECT ${index}`,
      actualResult: [{ n: index }], passed, status: passed ? 'scored' : 'failed_gate', submittedAt: new Date(Date.UTC(2026, 11, 1, 10, minute)),
    };
    await collection('dbsubmissions').insertOne(row);
    rows.push({ ...row, student });
  }
  return { problem: { _id: problem._id }, id: String(problem._id), late: rows[0], early: rows[1], failed: rows[2], rows };
}

const list = async (seeded, viewer = company) => (await review.listDbSubmissions(seeded.problem, viewer.role)).submissions;
const shortlist = (seeded, row, on, by = company) => shared.setSubmissionShortlisted(seeded.problem, String(row._id), by.userId, on, DbSubmission);

function assertHidden(payload, student, where) {
  const text = JSON.stringify(payload);
  for (const needle of [student.username, student.email, student.collegeName, String(student._id)]) {
    assert.ok(!text.includes(needle), `${where} shows ${needle}`);
  }
}

test('before shortlisting a company sees numbered candidates and the work, and nobody', async () => {
  const seeded = await seed(company);
  const rows = await list(seeded);
  assert.deepEqual(rows.map((row) => row.candidateLabel), ['Candidate #1', 'Candidate #2', 'Candidate']);
  assert.deepEqual(rows.map((row) => row.query), ['SELECT 1', 'SELECT 0', 'SELECT 2'], 'right answers first, the earliest on top');
  assert.ok(rows.every((row) => row.shortlisted === false));
  for (const { student } of seeded.rows) assertHidden(rows, student, 'the list');
});

test('shortlisting shows the name, email and college of that candidate only, and never the student id', async () => {
  const seeded = await seed(company);
  const saved = await shortlist(seeded, seeded.early, true);
  assert.equal(saved.shortlisted, true);
  const rows = await list(seeded);
  assert.equal(rows[0].shortlisted, true);
  assert.equal(rows[0].name, 'Bilal Khan');
  assert.equal(rows[0].email, 'bilal@student.test');
  assert.equal(rows[0].collegeName, 'Bilal College');
  assert.ok(!JSON.stringify(rows).includes(String(seeded.early.student._id)), 'the student id is an identifier');
  assertHidden(rows, seeded.late.student, 'the list');
  assertHidden(rows, seeded.failed.student, 'the list');
});

test('taking a candidate off the shortlist hides them again', async () => {
  const seeded = await seed(company);
  await shortlist(seeded, seeded.early, true);
  const removed = await shortlist(seeded, seeded.early, false);
  assert.deepEqual([removed.shortlisted, removed.shortlistedAt], [false, null]);
  assertHidden(await list(seeded), seeded.early.student, 'the list');
  assertHidden(await review.exportDbRows(seeded.problem, 'hiring_manager'), seeded.early.student, 'the export');
  assert.equal((await collection('dbsubmissions').findOne({ _id: seeded.early._id })).shortlistedBy, null);
});

test('only the owner finds the challenge', async () => {
  const seeded = await seed(company);
  assert.equal(String((await review.findOwnedDbProblem(company, seeded.id))._id), seeded.id);
  for (const viewer of [otherCompany, mentor, { ...company, companyId: undefined }, { userId: company.userId, role: 'student', collegeId: 'COLLEGE_A' }]) {
    assert.equal(await review.findOwnedDbProblem(viewer, seeded.id), null, JSON.stringify(viewer));
  }
  assert.equal(await review.findOwnedDbProblem(company, 'not-an-id'), null);
  const taught = await seed(mentor);
  assert.ok(await review.findOwnedDbProblem(mentor, taught.id));
  assert.equal(await review.findOwnedDbProblem(otherMentor, taught.id), null);
});

test('a submission of another challenge cannot be shortlisted through this one', async () => {
  const mine = await seed(company);
  const theirs = await seed(otherCompany);
  assert.equal(await shortlist(mine, theirs.early, true), null);
  assert.equal((await collection('dbsubmissions').findOne({ _id: theirs.early._id })).shortlistedAt, undefined);
});

test('the export carries candidate numbers and no contact until a candidate is shortlisted', async () => {
  const seeded = await seed(company);
  const before = await review.exportDbRows(seeded.problem, 'hiring_manager');
  assert.deepEqual(before.map((row) => [row.rank, row.name, row.contact, row.passPercent]), [
    [1, 'Candidate #1', '', 100], [2, 'Candidate #2', '', 100], [null, 'Candidate', '', 0],
  ]);
  await shortlist(seeded, seeded.late, true);
  const after = await review.exportDbRows(seeded.problem, 'hiring_manager');
  assert.deepEqual(after.map((row) => [row.name, row.contact]), [['Candidate #1', ''], ['Asha Rao', 'asha@student.test'], ['Candidate', '']]);
  assert.ok(!JSON.stringify(after).includes(String(seeded.late.student._id)));
});

test('a mentor keeps seeing their own students', async () => {
  const seeded = await seed(mentor);
  assert.deepEqual((await list(seeded, mentor)).map((row) => row.name), ['Bilal Khan', 'Asha Rao', 'Chitra Iyer']);
  assert.equal((await review.exportDbRows(seeded.problem, 'mentor'))[0].contact, 'bilal@student.test');
});

test('an unknown role is treated as a company', async () => {
  const seeded = await seed(company);
  for (const role of [undefined, 'recruiter']) {
    assertHidden((await review.listDbSubmissions(seeded.problem, role)).submissions, seeded.early.student, String(role));
  }
});
