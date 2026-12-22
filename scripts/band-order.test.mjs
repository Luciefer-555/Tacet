import test from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

import {
  RANKED_LIST_SORT,
  aiScoreBand,
  aiScoreBandRank,
  correctnessTierStage,
  finalRankingOrder,
} from '../lib/correctnessTier.ts';

/**
 * Inside a tier, the AI panel orders by band, not by raw score (D-59).
 *
 * Three live runs over the same six submissions moved one solution's score
 * from 45 to 62 to 73 and swapped two clean solutions at 95/98 and 100/100
 * (docs/LIVE-CHECKS-2026-12.md). A raw-score order reproduces that noise.
 * Everyone but the owner already sees bands only; the order now uses the same
 * bands, and a tie inside a band goes to the earlier submission, which is the
 * one thing that never changes between runs.
 */

const day = (n) => `2026-12-${String(n).padStart(2, '0')}T10:00:00Z`;

test('the band rank matches the band everyone sees', () => {
  assert.equal(aiScoreBandRank(100), 9);
  assert.equal(aiScoreBandRank(90), 9);
  assert.equal(aiScoreBandRank(89.9), 8);
  assert.equal(aiScoreBandRank(0), 0);
  assert.equal(aiScoreBandRank(140), 9);
  assert.equal(aiScoreBandRank(-5), 0);
  assert.equal(aiScoreBandRank(null), null);
  assert.equal(aiScoreBandRank(Number.NaN), null);
  for (const score of [0, 9, 10, 45, 62, 73, 89, 90, 100]) {
    assert.equal(aiScoreBand(score).split('-')[0], String(aiScoreBandRank(score) * 10), `band of ${score}`);
  }
});

test('noise inside a band cannot reorder: the earlier submission wins the band', () => {
  // Run 1 of the live check scored clean-b 98 and clean-a 95; run 2 the reverse.
  const runOne = [
    { _id: 'clean-a', correctnessTier: 4, aiScore: 95, submittedAt: day(5) },
    { _id: 'clean-b', correctnessTier: 4, aiScore: 98, submittedAt: day(6) },
  ];
  const runTwo = [
    { _id: 'clean-a', correctnessTier: 4, aiScore: 100, submittedAt: day(5) },
    { _id: 'clean-b', correctnessTier: 4, aiScore: 92, submittedAt: day(6) },
  ];
  assert.deepEqual(finalRankingOrder(runOne).map((row) => row._id), ['clean-a', 'clean-b']);
  assert.deepEqual(finalRankingOrder(runTwo).map((row) => row._id), ['clean-a', 'clean-b']);
});

test('a different band still orders, and tier still beats any band', () => {
  const rows = [
    { _id: 'tier3-band9', correctnessTier: 3, aiScore: 99, submittedAt: day(1) },
    { _id: 'tier4-band7', correctnessTier: 4, aiScore: 75, submittedAt: day(2) },
    { _id: 'tier4-band9', correctnessTier: 4, aiScore: 91, submittedAt: day(3) },
    { _id: 'tier4-unscored', correctnessTier: 4, aiScore: null, submittedAt: day(1) },
  ];
  assert.deepEqual(
    finalRankingOrder(rows).map((row) => row._id),
    ['tier4-band9', 'tier4-band7', 'tier4-unscored', 'tier3-band9'],
  );
});

test('the database sorts by the band rank, never the raw score', () => {
  assert.deepEqual(Object.keys(RANKED_LIST_SORT), [
    'stagesCompleted', 'correctnessTier', 'deepestStageIndex', 'aiInjectionRank', 'aiScoreBandRank', 'submittedAt',
  ]);
  assert.equal(RANKED_LIST_SORT.aiScoreBandRank, -1);
  assert.ok(!('aiScore' in RANKED_LIST_SORT), 'a raw score would carry the noise back into the order');
});

test('the database order and the in-memory order agree, missing fields included', async () => {
  process.env.MONGOMS_DOWNLOAD_DIR ??= `${process.env.USERPROFILE ?? process.env.HOME}/.cache/mongodb-binaries`;
  const mongod = await MongoMemoryServer.create();
  try {
    const url = new URL(mongod.getUri());
    url.pathname = '/band_order_test';
    await mongoose.connect(url.toString());
    const rows = [
      { _id: 'a', correctnessTier: 4, aiScore: 95, submittedAt: new Date(day(6)) },
      { _id: 'b', correctnessTier: 4, aiScore: 98, submittedAt: new Date(day(7)) },
      { _id: 'c', correctnessTier: 4, aiScore: 90, submittedAt: new Date(day(5)) },
      { _id: 'd', correctnessTier: 4, aiScore: 78, submittedAt: new Date(day(1)) },
      { _id: 'e', correctnessTier: 4, submittedAt: new Date(day(1)) },
      { _id: 'f', correctnessTier: 4, aiScore: null, submittedAt: new Date(day(2)) },
      { _id: 'g', correctnessScore: 0.6, aiScore: 99, submittedAt: new Date(day(1)) },
      { _id: 'h', correctnessTier: 4, aiScore: 0, submittedAt: new Date(day(9)) },
    ];
    const collection = mongoose.connection.db.collection('rows');
    await collection.insertMany(rows);
    const fromDb = await collection.aggregate([correctnessTierStage(), { $sort: RANKED_LIST_SORT }]).toArray();
    assert.deepEqual(fromDb.map((row) => row._id), finalRankingOrder(rows).map((row) => row._id));
    assert.deepEqual(fromDb.map((row) => row._id), ['c', 'a', 'b', 'd', 'h', 'e', 'f', 'g']);
  } finally {
    await mongoose.disconnect();
    await mongod.stop();
  }
});
