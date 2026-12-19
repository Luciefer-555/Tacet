import test from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

import { runReleaseExisting } from './release-existing-ranked.mjs';

/**
 * The pre-deploy step for D-53. Challenges ranked before results became a
 * draft were already visible to students; this releases exactly those, so the
 * deploy does not hide what they could see yesterday. Dry run unless --apply.
 */

let mongod;
let uri;
let connection;

test.before(async () => {
  mongod = await MongoMemoryServer.create();
  const url = new URL(mongod.getUri());
  url.pathname = '/release_existing_test';
  uri = url.toString();
  connection = await mongoose.createConnection(uri).asPromise();
});

test.after(async () => {
  await connection.close();
  if (mongod) await mongod.stop();
});

test.beforeEach(async () => {
  await connection.db.dropDatabase();
});

const logs = () => {
  const lines = [];
  return { lines, log: (line) => lines.push(line) };
};

async function seed() {
  const problems = connection.collection('problems');
  const submissions = connection.collection('submissions');
  const make = async (title, extra = {}) => (await problems.insertOne({ title, postedBy: new mongoose.Types.ObjectId(), ...extra })).insertedId;

  // Field absent, as on every challenge created before the deploy.
  const rankedBefore = await make('Ranked before deploy');
  const rankedTwice = await make('Ranked, two scored submissions');
  const neverRanked = await make('Submitted but never ranked');
  const empty = await make('No submissions');
  const alreadyReleased = await make('Already released', { resultsReleasedAt: new Date('2026-12-01T00:00:00Z') });
  const explicitNull = await make('Field present and null', { resultsReleasedAt: null });

  const sub = (problemId, status) => ({ problemId, studentId: new mongoose.Types.ObjectId(), status, submittedAt: new Date() });
  await submissions.insertMany([
    sub(rankedBefore, 'scored'),
    sub(rankedTwice, 'scored'), sub(rankedTwice, 'scored'), sub(rankedTwice, 'submitted'),
    sub(neverRanked, 'submitted'), sub(neverRanked, 'failed_gate'),
    sub(alreadyReleased, 'scored'),
    sub(explicitNull, 'scored'),
  ]);
  return { rankedBefore, rankedTwice, neverRanked, empty, alreadyReleased, explicitNull };
}

const releasedAt = async (id) => (await connection.collection('problems').findOne({ _id: id })).resultsReleasedAt ?? null;

test('without MONGODB_URI it refuses to run', async () => {
  await assert.rejects(() => runReleaseExisting({ argv: [], env: {}, log: () => {} }), /MONGODB_URI/);
});

test('a dry run lists what it would release and writes nothing', async () => {
  const ids = await seed();
  const { lines, log } = logs();
  const result = await runReleaseExisting({ argv: [], env: { MONGODB_URI: uri }, log });

  assert.equal(result.applied, false);
  assert.equal(result.released, 0);
  assert.equal(result.candidates, 3);
  assert.match(lines.join('\n'), /Dry run/);
  assert.match(lines.join('\n'), /would release/);
  assert.equal(await releasedAt(ids.rankedBefore), null);
  assert.equal(await connection.collection('approvalaudits').countDocuments({}), 0);
});

test('--apply releases only challenges that already have ranked results and were not released', async () => {
  const ids = await seed();
  const result = await runReleaseExisting({ argv: ['--apply'], env: { MONGODB_URI: uri }, log: () => {} });

  assert.equal(result.applied, true);
  assert.equal(result.released, 3);
  assert.ok(await releasedAt(ids.rankedBefore));
  assert.ok(await releasedAt(ids.rankedTwice));
  assert.ok(await releasedAt(ids.explicitNull));
  assert.equal(await releasedAt(ids.neverRanked), null, 'nothing was ranked, so nothing was visible');
  assert.equal(await releasedAt(ids.empty), null);
  assert.equal(
    (await releasedAt(ids.alreadyReleased)).toISOString(), '2026-12-01T00:00:00.000Z',
    'an existing release date is never overwritten',
  );
});

test('each release writes one audit record that says it came from the deploy script', async () => {
  const ids = await seed();
  await runReleaseExisting({ argv: ['--apply'], env: { MONGODB_URI: uri }, log: () => {} });

  const audits = await connection.collection('approvalaudits').find({}).toArray();
  assert.equal(audits.length, 3);
  const forTwice = audits.filter((audit) => audit.subjectId.equals(ids.rankedTwice));
  assert.equal(forTwice.length, 1, 'one record per challenge, not per submission');
  assert.equal(forTwice[0].subjectKind, 'challenge');
  assert.equal(forTwice[0].decision, 'release_results');
  assert.equal(forTwice[0].fromStatus, 'draft');
  assert.equal(forTwice[0].toStatus, 'released');
  assert.equal(forTwice[0].decidedVia, 'bootstrap');
  assert.equal(forTwice[0].decidedBy, null);
  assert.match(forTwice[0].reason, /before D-53/);
  assert.ok(forTwice[0].reason.length <= 500);
});

test('running it again changes nothing', async () => {
  await seed();
  await runReleaseExisting({ argv: ['--apply'], env: { MONGODB_URI: uri }, log: () => {} });
  const second = await runReleaseExisting({ argv: ['--apply'], env: { MONGODB_URI: uri }, log: () => {} });
  assert.equal(second.candidates, 0);
  assert.equal(second.released, 0);
  assert.equal(await connection.collection('approvalaudits').countDocuments({}), 3);
});

test('with nothing to release it says so', async () => {
  const { lines, log } = logs();
  const result = await runReleaseExisting({ argv: ['--apply'], env: { MONGODB_URI: uri }, log });
  assert.equal(result.candidates, 0);
  assert.match(lines.join('\n'), /Nothing to release/);
});

test('the output names no student, email or submission', async () => {
  await seed();
  const { lines, log } = logs();
  await runReleaseExisting({ argv: [], env: { MONGODB_URI: uri }, log });
  assert.doesNotMatch(lines.join('\n'), /@|studentId|mongodb:\/\//);
});

test('a challenge its owner releases mid-run, in the same millisecond, is not claimed or audited by the script', async () => {
  const ids = await seed();
  const now = new Date('2026-12-20T10:00:00.000Z');
  const owner = new mongoose.Types.ObjectId();
  // The owner clicks Release after the script has chosen its candidates and before it writes,
  // and the click lands on the very millisecond the script stamps its releases with.
  const afterSelect = async () => {
    await connection.collection('problems').updateOne(
      { _id: ids.rankedTwice },
      { $set: { resultsReleasedAt: now, resultsReleasedBy: owner } },
    );
  };
  const result = await runReleaseExisting({ argv: ['--apply'], env: { MONGODB_URI: uri }, log: () => {}, now, afterSelect });

  assert.equal(result.released, 2, 'the owner released one of the three, so the script released two');
  const kept = await connection.collection('problems').findOne({ _id: ids.rankedTwice });
  assert.equal(String(kept.resultsReleasedBy), String(owner), 'the owner\'s release is left as it was');
  const audits = await connection.collection('approvalaudits').find({ subjectKind: 'challenge' }).toArray();
  assert.equal(audits.length, 2);
  assert.ok(!audits.some((audit) => String(audit.subjectId) === String(ids.rankedTwice)), 'the owner\'s release gets no bootstrap record');
});
