import test from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongoClient, ObjectId } from 'mongodb';

import { buildAttemptPushUpdate } from '../lib/submissionAttempts.ts';

/**
 * A better single-shot attempt gets its own AI review (D-65): a submission the
 * judge gave up on goes back to unranked with its judge attempts cleared. A
 * worse attempt leaves the state as it was.
 */

let mongod;
let client;
let rows;

test.before(async () => {
  mongod = await MongoMemoryServer.create();
  client = await MongoClient.connect(mongod.getUri());
  rows = client.db('attempt_judge_reset').collection('submissions');
});

test.after(async () => {
  await client?.close();
  await mongod?.stop();
});

const attempt = (passRate) => ({
  code: 'print(2)', language: 'python', testResults: [], passRate, createdAt: new Date('2026-12-23T10:00:00Z'),
});

async function gaveUpOn(rankingStatus) {
  const _id = new ObjectId();
  await rows.insertOne({
    _id, code: 'print(1)', language: 'python', correctnessScore: 0.5, status: 'submitted', submittedAt: new Date('2026-12-22T10:00:00Z'),
    attempts: [{ attemptNo: 1, code: 'print(1)', passRate: 0.5 }], aiScore: null, rankingStatus, judgeAttempts: 3,
  });
  return _id;
}

for (const status of ['ai_unavailable', 'judge_failed']) {
  test(`a better attempt of a ${status} submission is unranked again with no judge attempts`, async () => {
    const _id = await gaveUpOn(status);
    const { filter, pipeline } = buildAttemptPushUpdate({ _id }, attempt(1), 3);
    await rows.updateOne(filter, pipeline);
    const row = await rows.findOne({ _id });
    assert.equal(row.rankingStatus, 'unranked');
    assert.equal(row.judgeAttempts, 0);
  });
}

test('a worse attempt leaves an unavailable AI review as it was', async () => {
  const _id = await gaveUpOn('ai_unavailable');
  const { filter, pipeline } = buildAttemptPushUpdate({ _id }, attempt(0.2), 3);
  await rows.updateOne(filter, pipeline);
  const row = await rows.findOne({ _id });
  assert.equal(row.rankingStatus, 'ai_unavailable');
  assert.equal(row.judgeAttempts, 3);
});

test('a better attempt of a ranked submission keeps its status; it is marked stale instead', async () => {
  const _id = new ObjectId();
  await rows.insertOne({ _id, code: 'c', correctnessScore: 0.5, attempts: [{ attemptNo: 1 }], aiScore: 70, rankingStatus: 'ranked' });
  const { filter, pipeline } = buildAttemptPushUpdate({ _id }, attempt(1), 3);
  await rows.updateOne(filter, pipeline);
  const row = await rows.findOne({ _id });
  assert.equal(row.rankingStatus, 'ranked');
  assert.equal(row.rankStale, true);
});
