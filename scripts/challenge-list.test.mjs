import assert from 'node:assert/strict';
import test from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

/** The owner's challenge list, and the submission list of a SQL or MongoDB challenge, one page at a time. */

const oid = () => new mongoose.Types.ObjectId();
const company = { userId: String(oid()), role: 'hiring_manager', companyId: 'COMP_A' };
const mentor = { userId: String(oid()), role: 'mentor', collegeId: 'COLLEGE_A' };

let mongod;
let challenges;
let review;

test.before(async () => {
  mongod = await MongoMemoryServer.create();
  const url = new URL(mongod.getUri());
  url.pathname = '/challenge_list_test';
  await mongoose.connect(url.toString());
  challenges = await import('../lib/challengeList.ts');
  review = await import('../lib/dbReviewSubmissions.ts');
});

test.after(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

const collection = (name) => mongoose.connection.db.collection(name);
const minute = (value) => new Date(Date.UTC(2026, 11, 1, 10, value));

async function insert(kind, title, at, owner = {}) {
  const _id = oid();
  await collection(kind).insertOne({
    _id, title, description: 'About it.', difficulty: 'Easy', status: 'open', companyId: 'COMP_A', postedBy: oid(), postedByRole: 'hiring_manager',
    createdAt: minute(at), ...(kind === 'problems' ? { problemFormat: 'coding', gradingMode: 'stdin_stdout', language: 'python' } : { dbType: 'sql', referenceQuery: 'SELECT secret' }), ...owner,
  });
  return _id;
}

test('coding and database challenges come newest first in one paged list, each exactly once', async () => {
  await insert('problems', 'one', 1);
  const two = await insert('dbproblems', 'two', 2);
  await insert('problems', 'three', 3);
  await insert('dbproblems', 'four', 4);
  await insert('problems', 'five', 5);
  await insert('problems', 'someone else', 6, { companyId: 'COMP_B' });
  await collection('dbsubmissions').insertMany([{ problemId: two, studentId: oid() }, { problemId: two, studentId: oid() }]);

  const pages = [];
  for (const page of [1, 2, 3]) pages.push(await challenges.listOwnedChallenges(company, page, 2));
  assert.deepEqual(pages.map((page) => page.problems.map((row) => row.title)), [['five', 'four'], ['three', 'two'], ['one']]);
  assert.deepEqual(pages.map((page) => [page.page, page.pageSize, page.total, page.hasMore]), [[1, 2, 5, true], [2, 2, 5, true], [3, 2, 5, false]]);

  const database = pages[1].problems[1];
  assert.deepEqual([database.id, database.format, database.isDbProblem, database.submissionCount, database.state], [String(two), 'sql', true, 2, 'open']);
  const coding = pages[0].problems[0];
  assert.deepEqual([coding.format, coding.gradingMode, coding.language, coding.isDbProblem, coding.submissionCount], ['coding', 'stdin_stdout', 'python', false, 0]);
  assert.doesNotMatch(JSON.stringify(pages), /SELECT secret/);
});

test('challenges posted in the same moment do not repeat or go missing between pages', async () => {
  const same = { companyId: 'COMP_SAME', createdAt: minute(9) };
  for (let index = 0; index < 6; index += 1) await insert(index % 2 ? 'problems' : 'dbproblems', `same ${index}`, 9, same);
  const seen = [];
  for (const page of [1, 2, 3]) seen.push(...(await challenges.listOwnedChallenges({ ...company, companyId: 'COMP_SAME' }, page, 2)).problems.map((row) => row.title));
  assert.equal(new Set(seen).size, 6);
});

test('a mentor lists their own, and an owner without a company or college lists nothing', async () => {
  const own = { postedBy: new mongoose.Types.ObjectId(mentor.userId), postedByRole: 'mentor', collegeId: 'COLLEGE_A', companyId: null };
  await insert('problems', 'taught', 1, own);
  await insert('dbproblems', 'taught sql', 2, own);
  await insert('problems', 'a colleague', 3, { ...own, postedBy: oid() });
  assert.deepEqual((await challenges.listOwnedChallenges(mentor, 1, 50)).problems.map((row) => row.title), ['taught sql', 'taught']);
  for (const viewer of [{ ...company, companyId: undefined }, { ...mentor, collegeId: undefined }]) {
    assert.deepEqual(await challenges.listOwnedChallenges(viewer, 1, 50), { problems: [], page: 1, pageSize: 50, total: 0, hasMore: false });
  }
});

test('database submissions come in pages, and candidate numbers go on where the last page stopped', async () => {
  const problem = { _id: oid() };
  for (const [index, passed] of [true, true, true, false].entries()) {
    await collection('dbsubmissions').insertOne({ problemId: problem._id, studentId: oid(), dbType: 'sql', query: `Q${index}`, passed, status: 'scored', submittedAt: minute(index) });
  }
  const pages = [];
  for (const page of [1, 2]) pages.push(await review.listDbSubmissions(problem, 'hiring_manager', page, 2));
  assert.deepEqual(pages.map((page) => page.submissions.map((row) => row.candidateLabel)), [['Candidate #1', 'Candidate #2'], ['Candidate #3', 'Candidate']]);
  assert.deepEqual(pages.map((page) => [page.page, page.pageSize, page.total, page.hasMore]), [[1, 2, 4, true], [2, 2, 4, false]]);
});
