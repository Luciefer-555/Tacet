import assert from 'node:assert/strict';
import test from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

/**
 * The notes beside the ranked list (similar work, attack attempts, AI prompts)
 * follow the same blind rule as the list: a company reads a label until it
 * shortlists the candidate, and the label is the one the list uses.
 */

let mongod;
let similarity;
let injection;
let aiRounds;
const oid = () => new mongoose.Types.ObjectId();
const problem = { _id: oid(), problemFormat: 'coding' };
const students = [
  { _id: oid(), profileId: 'tacet@AAA111', phone: '+910000000001', role: 'student', username: 'Asha Rao', collegeName: 'SVCE', email: 'asha@svce.test' },
  { _id: oid(), profileId: 'tacet@BBB222', phone: '+910000000002', role: 'student', username: 'Ben Iyer', collegeName: 'SVCE', email: 'ben@svce.test' },
];
const code = 'def total(values):\n    result = 0\n    for value in values:\n        if value > 0:\n            result += value\n    return result\n\nprint(total([1, 2, 3]))\n';

const submissions = students.map((student, index) => ({
  _id: oid(), problemId: problem._id, studentId: student._id, code, language: 'python', status: 'scored',
  // Ben ranks first.
  correctnessTier: index, correctnessScore: 50 + index * 50, submittedAt: new Date(2026, 0, 1 + index),
}));
const collection = (name) => mongoose.connection.db.collection(name);
const shortlist = (value) => collection('submissions').updateOne({ _id: submissions[1]._id }, value ? { $set: { shortlistedAt: value } } : { $unset: { shortlistedAt: '' } });

/** Everything these notes answer, for one viewer. */
async function everything(role) {
  return {
    report: await similarity.loadSimilarityReport(problem, role),
    side: await similarity.loadSideBySide(problem, submissions.map((row) => String(row._id)), role),
    injection: await injection.loadOwnerInjectionRows(problem, role),
    ai: await aiRounds.loadOwnerAiRounds(problem, role),
  };
}

test.before(async () => {
  mongod = await MongoMemoryServer.create();
  const url = new URL(mongod.getUri());
  url.pathname = '/company_blindness_test';
  await mongoose.connect(url.toString());
  similarity = await import('../lib/similarityStore.ts');
  injection = await import('../lib/injectionStore.ts');
  aiRounds = await import('../lib/aiRoundStore.ts');
  const { default: User } = await import('../models/user.ts');
  const { default: Submission } = await import('../models/submission.ts');
  const { default: InjectionAttempt } = await import('../models/injectionAttempt.ts');
  const { default: AiRound } = await import('../models/aiRound.ts');
  await User.collection.insertMany(students);
  await Submission.collection.insertMany(submissions);
  await InjectionAttempt.collection.insertMany(students.map((student) => ({ problemId: problem._id, studentId: student._id, attempts: [] })));
  await AiRound.collection.insertMany(students.map((student) => ({ problemId: problem._id, studentId: student._id, stage: 1, prompts: [] })));
});

test.after(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

test('a company reads no name, college or student id before it shortlists anyone', async () => {
  const seen = await everything('hiring_manager');
  assert.equal(seen.report.findings.length, 1, 'the two programs are the same');
  assert.equal(seen.injection.length, 2);
  assert.equal(seen.ai.length, 2);
  const text = JSON.stringify(seen);
  for (const student of students) {
    for (const secret of [student.username, student.collegeName, student.email, String(student._id)]) {
      assert.equal(text.includes(secret), false, `${secret} reached a company`);
    }
  }
});

test('the label is the rank the company sees in its list', async () => {
  const seen = await everything('hiring_manager');
  const byId = new Map(seen.side.submissions.map((row) => [row.id, row.studentName]));
  assert.equal(byId.get(String(submissions[1]._id)), 'Candidate #1');
  assert.equal(byId.get(String(submissions[0]._id)), 'Candidate #2');
  for (const rows of [seen.injection, seen.ai, seen.report.findings[0].students.map((student) => ({ studentName: student.name }))]) {
    assert.deepEqual(rows.map((row) => row.studentName).sort(), ['Candidate #1', 'Candidate #2']);
  }
});

test('shortlisting reveals that candidate only, and undoing it hides them again', async () => {
  await shortlist(new Date());
  const text = JSON.stringify(await everything('hiring_manager'));
  assert.ok(text.includes('Ben Iyer'));
  assert.equal(text.includes('Asha Rao'), false);
  assert.equal(text.includes(String(students[1]._id)), false, 'the student id is never sent, shortlisted or not');
  await shortlist(null);
  assert.equal(JSON.stringify(await everything('hiring_manager')).includes('Ben Iyer'), false);
});

test('an unknown viewer is treated as a company, and a mentor still reads names', async () => {
  assert.equal(/Asha|Ben|SVCE/.test(JSON.stringify(await everything(undefined))), false);
  const seen = await everything('mentor');
  assert.deepEqual(seen.injection.map((row) => row.studentName).sort(), ['Asha Rao', 'Ben Iyer']);
  assert.deepEqual(seen.ai.map((row) => row.studentName).sort(), ['Asha Rao', 'Ben Iyer']);
  assert.deepEqual(seen.side.submissions.map((row) => row.studentName).sort(), ['Asha Rao', 'Ben Iyer']);
  assert.deepEqual(seen.report.findings[0].students.map((student) => student.college), ['SVCE', 'SVCE']);
});

test('a skill profile shows a company the scores, and the name only after a shortlist', async () => {
  const { loadSkillProfile } = await import('../lib/skillProfileStore.ts');
  await collection('problems').insertOne({ _id: problem._id, title: 'Totals', companyId: 'COMP_A', problemFormat: 'coding', language: 'python', shareCode: 'ABCDEFGH' });
  const company = { userId: String(oid()), role: 'hiring_manager', companyId: 'COMP_A' };
  const read = async () => (await loadSkillProfile(company, String(students[1]._id)));

  const before = await read();
  assert.equal(before.allowed, true);
  assert.equal(before.student.username, 'Candidate');
  await shortlist(new Date());
  assert.equal((await read()).student.username, 'Ben Iyer');
  await shortlist(null);

  // A name the student published is theirs to publish.
  await collection('users').updateOne({ _id: students[1]._id }, { $set: { skillProfile: { public: true } } });
  assert.equal((await read()).student.username, 'Ben Iyer');
});

test('the address of an uploaded answer does not name the student', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../app/api/submissions/create/route.ts', import.meta.url), 'utf8');
  const name = source.match(/const savedFilename = (.*);/)?.[1];
  assert.ok(name, 'the upload path moved: check it again');
  assert.doesNotMatch(name, /userId|session|studentId/);
});
