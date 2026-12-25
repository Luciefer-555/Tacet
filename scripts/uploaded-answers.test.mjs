import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

/**
 * Files uploaded before names were random are called `<student id>_<time>.pdf`.
 * A reviewer opens an answer by its submission id and never sees that name, and
 * a script gives the old files random names without deleting anything.
 */

let mongod;
let uri;
let uploads;
let review;
let runMigration;

test.before(async () => {
  mongod = await MongoMemoryServer.create();
  const url = new URL(mongod.getUri());
  url.pathname = '/uploaded_answers_test';
  uri = url.toString();
  await mongoose.connect(uri);
  uploads = await import('../lib/uploadedAnswers.ts');
  review = await import('../lib/reviewSubmissions.ts');
  ({ runRenameOldAnswerFiles: runMigration } = await import('./rename-old-answer-files.mjs'));
});

test.after(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

const oid = () => new mongoose.Types.ObjectId();
const collection = (name) => mongoose.connection.db.collection(name);
const company = { userId: String(oid()), role: 'hiring_manager', companyId: 'COMP_A' };
const mentor = { userId: String(oid()), role: 'mentor', collegeId: 'COLLEGE_A' };

async function seed({ owner = { companyId: 'COMP_A', postedByRole: 'hiring_manager', postedBy: oid() }, name } = {}) {
  const student = oid();
  const file = name ?? `${student}_1700000000000.pdf`;
  const problem = { _id: oid(), title: 'Essay', problemFormat: 'open_ended', ...owner };
  const submission = { _id: oid(), problemId: problem._id, studentId: student, fileUrl: `/uploads/submissions/${file}`, fileType: 'pdf', status: 'submitted', submittedAt: new Date() };
  await collection('problems').insertOne(problem);
  await collection('submissions').insertOne(submission);
  return { student: String(student), file, problem, submissionId: String(submission._id) };
}

test('a reviewer is given an address with the submission id, never the file name', async () => {
  for (const name of [undefined, 'a1b2c3d4-0000-4000-8000-000000000000.pdf']) {
    const { student, file, problem, submissionId } = await seed({ name });
    for (const role of ['hiring_manager', 'mentor']) {
      const detail = await review.getProblemSubmission(problem, submissionId, role);
      assert.equal(detail.fileUrl, `/uploads/answers/${submissionId}`, role);
      assert.ok(!JSON.stringify(detail).includes(file), role);
    }
    assert.ok(!JSON.stringify(await review.getProblemSubmission(problem, submissionId, 'hiring_manager')).includes(student));
  }
});

test('an answer without a file still has none', async () => {
  const { problem, submissionId } = await seed();
  await collection('submissions').updateOne({ _id: new mongoose.Types.ObjectId(submissionId) }, { $set: { fileUrl: null } });
  assert.equal((await review.getProblemSubmission(problem, submissionId, 'hiring_manager')).fileUrl, null);
  assert.equal(await uploads.openableAnswerFile(company, { submissionId }), null);
});

test('only the student and the owner of the challenge open the file by its submission id', async () => {
  const { student, file, submissionId } = await seed();
  const taught = await seed({ owner: { postedBy: new mongoose.Types.ObjectId(mentor.userId), postedByRole: 'mentor', collegeId: 'COLLEGE_A' } });
  const open = (viewer, id = submissionId) => uploads.openableAnswerFile(viewer, { submissionId: id });
  assert.equal(await open({ userId: student, role: 'student' }), file);
  assert.equal(await open(company), file);
  assert.equal(await open(mentor, taught.submissionId), taught.file);
  for (const [viewer, id, why] of [
    [{ userId: String(oid()), role: 'student' }, submissionId, 'another student'],
    [{ ...company, companyId: 'COMP_B' }, submissionId, 'another company'],
    [{ ...company, companyId: undefined }, taught.submissionId, 'a company account without a company'],
    [mentor, submissionId, 'a mentor who does not own it'],
    [{ ...mentor, userId: String(oid()) }, taught.submissionId, 'a colleague'],
    [company, String(oid()), 'an unknown submission'],
    [company, 'not-an-id', 'a malformed id'],
  ]) assert.equal(await open(viewer, id), null, why);
});

test('a company cannot use an address that names the student, so guessing one confirms nothing', async () => {
  const old = await seed();
  const recent = await seed({ name: 'b1b2c3d4-0000-4000-8000-000000000000.pdf' });
  assert.equal(await uploads.openableAnswerFile(company, { name: old.file }), null);
  assert.equal(await uploads.openableAnswerFile(company, { name: recent.file }), recent.file);
  assert.equal(await uploads.openableAnswerFile({ userId: old.student, role: 'student' }, { name: old.file }), old.file, 'the student keeps their link');
});

async function withFiles(run) {
  await collection('submissions').deleteMany({});
  const directory = await mkdtemp(path.join(tmpdir(), 'tacet-answers-'));
  const lines = [];
  const migrate = (argv) => runMigration({ argv, env: { MONGODB_URI: uri }, directory, log: (line) => lines.push(line) });
  try {
    await run({ directory, lines, migrate });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test('the script only reports by default: no file and no record changes, and nothing it prints names a student', () => withFiles(async ({ directory, lines, migrate }) => {
  const old = await seed();
  await writeFile(path.join(directory, old.file), 'the answer');
  const before = await collection('submissions').find().toArray();
  assert.deepEqual(await migrate([]), { applied: false, found: 1, renamed: 0, missing: 0 });
  assert.deepEqual(await collection('submissions').find().toArray(), before);
  assert.deepEqual(await readdir(directory), [old.file]);
  assert.match(lines.join('\n'), /Dry run/);
  assert.ok(!lines.join('\n').includes(old.student));
}));

test('with --apply an old answer gets a random name, the old file stays, and a second run finds nothing', () => withFiles(async ({ directory, lines, migrate }) => {
  const old = await seed();
  const lost = await seed();
  const recent = await seed({ name: 'c1b2c3d4-0000-4000-8000-000000000000.pdf' });
  await writeFile(path.join(directory, old.file), 'the answer');
  assert.deepEqual(await migrate(['--apply']), { applied: true, found: 2, renamed: 1, missing: 1 });

  const urlOf = async ({ submissionId }) => (await collection('submissions').findOne({ _id: new mongoose.Types.ObjectId(submissionId) })).fileUrl;
  const url = await urlOf(old);
  assert.match(url, /^\/uploads\/submissions\/[a-f0-9]{8}-[a-f0-9-]{27}\.pdf$/);
  const renamed = url.split('/').pop();
  assert.equal(await readFile(path.join(directory, renamed), 'utf8'), 'the answer');
  assert.deepEqual((await readdir(directory)).sort(), [old.file, renamed].sort(), 'nothing is deleted');
  assert.equal(await urlOf(lost), `/uploads/submissions/${lost.file}`, 'a record whose file is gone is left alone');
  assert.equal(await urlOf(recent), `/uploads/submissions/${recent.file}`);
  for (const seeded of [old, lost]) assert.ok(!lines.join('\n').includes(seeded.student));
  assert.equal(await uploads.openableAnswerFile(company, { submissionId: old.submissionId }), renamed);

  assert.deepEqual(await migrate(['--apply']), { applied: true, found: 1, renamed: 0, missing: 1 });
}));

test('the script needs a database address and has no way to delete', async () => {
  await assert.rejects(runMigration({ argv: [], env: {}, directory: tmpdir(), log: () => {} }), /MONGODB_URI is required/);
  const source = await readFile(new URL('./rename-old-answer-files.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /unlink|\brm\(|rmdir|rename\(|deleteOne|deleteMany|\$unset/);
});
