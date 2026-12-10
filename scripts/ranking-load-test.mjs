#!/usr/bin/env node
/**
 * Ranking queue load test (Phase A step 6).
 *
 * Pushes N fake submissions through the real queue — `lib/rankingJobs.ts`,
 * `lib/rankingQueue.ts`, the real Mongoose models — against a fake ranking
 * service that paces its model calls exactly as the real one does, and reports
 * how long the batch takes to drain and whether every submission is still
 * accounted for.
 *
 * It starts its own throwaway `mongod` (mongodb-memory-server) and its own
 * fake service on an ephemeral port, so it touches no deployed system and
 * needs no configuration.
 *
 *   node scripts/ranking-load-test.mjs
 *   node scripts/ranking-load-test.mjs --submissions 50 --per-minute 40
 *   node scripts/ranking-load-test.mjs --minute-ms 2000     # a fast rehearsal
 *
 * `--minute-ms` shortens the limiter's window so the shape of the result can be
 * checked in seconds; the default is a real minute, which is the only run whose
 * drain time means anything. The report states which it was.
 *
 * Exit code 1 if a submission is lost or the batch does not drain.
 */

import { createServer } from 'node:http';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

function numberAfter(flag, fallback) {
  const index = process.argv.indexOf(flag);
  if (index === -1) return fallback;
  const value = Number(process.argv[index + 1]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

const SUBMISSIONS = Math.floor(numberAfter('--submissions', 50));
const PER_MINUTE = Math.floor(numberAfter('--per-minute', 40));
/** Two model calls per submission: the lean panel is two agents. */
const CALLS_PER_SUBMISSION = Math.floor(numberAfter('--calls-per-submission', 2));
const MINUTE_MS = Math.floor(numberAfter('--minute-ms', 60_000));

/**
 * The fake ranking service. It accepts a batch, then charges each submission
 * its model calls through a sliding-window limiter before returning a score —
 * the same shape of back-pressure `ranking-service/nim_transport.py` applies.
 */
function startFakeRankingService({ perMinute, minuteMs, callsPerSubmission }) {
  const jobs = new Map();
  let callTimes = [];
  let modelCalls = 0;
  let rateLimitedWaits = 0;

  async function spendCall() {
    for (;;) {
      const now = Date.now();
      callTimes = callTimes.filter((at) => now - at < minuteMs);
      if (callTimes.length < perMinute) {
        callTimes.push(now);
        modelCalls += 1;
        return;
      }
      rateLimitedWaits += 1;
      const waitFor = minuteMs - (now - callTimes[0]) + 5;
      await new Promise((resolve) => setTimeout(resolve, Math.max(5, waitFor)));
    }
  }

  async function runJob(jobId, submissions) {
    const results = [];
    for (const submission of submissions) {
      for (let call = 0; call < callsPerSubmission; call += 1) await spendCall();
      const passed = (submission.testResults ?? []).filter((result) => result.passed).length;
      const total = Math.max(1, (submission.testResults ?? []).length);
      results.push({
        submissionId: submission.id,
        finalScore: Math.round((passed / total) * 100),
        rationale: 'load test',
        flags: [],
      });
    }
    jobs.set(jobId, { status: 'done', results });
  }

  const server = createServer((request, response) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      const url = request.url ?? '';
      if (request.method === 'POST' && url === '/rank-jobs') {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        const jobId = `load-${jobs.size + 1}`;
        jobs.set(jobId, { status: 'running', results: [] });
        void runJob(jobId, body.submissions ?? []);
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ jobId }));
        return;
      }
      const match = url.match(/^\/rank-jobs\/(.+)$/);
      if (request.method === 'GET' && match) {
        const job = jobs.get(decodeURIComponent(match[1]));
        if (!job) {
          response.writeHead(404, { 'Content-Type': 'application/json' });
          response.end(JSON.stringify({ error: 'no such job' }));
          return;
        }
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify(job));
        return;
      }
      response.writeHead(404);
      response.end();
    });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}`,
        stop: () => new Promise((done) => server.close(done)),
        stats: () => ({ modelCalls, rateLimitedWaits }),
      });
    });
  });
}

const mongo = await MongoMemoryServer.create({ binary: { version: '7.0.14' }, instance: { dbName: 'tacet_load' } });
const service = await startFakeRankingService({
  perMinute: PER_MINUTE,
  minuteMs: MINUTE_MS,
  callsPerSubmission: CALLS_PER_SUBMISSION,
});

// The queue reads both at import time, so they are set before anything is loaded.
process.env.MONGODB_URI = mongo.getUri('tacet_load');
process.env.RANKING_SERVICE_URL = service.url;
process.env.RANKING_SERVICE_SECRET ??= 'load-test-local-only';
// The queue's module graph reaches the graph sync and the app's own config,
// both of which throw on missing values by design (no secret fallbacks). These
// are throwaway locals for this process: nothing here is contacted, because the
// load test only exercises the queue.
process.env.NODE_ENV ??= 'test';
process.env.NEO4J_URI ??= 'bolt://127.0.0.1:7687';
process.env.NEO4J_USER ??= 'neo4j';
process.env.NEO4J_PASSWORD ??= 'load-test-local-only';
process.env.NEO4J_DATABASE ??= 'neo4j';
process.env.JWT_SECRET ??= 'load-test-local-only-not-a-real-secret';
process.env.APP_BASE_URL ??= 'http://127.0.0.1:3000';

const { drainReport } = await import('../lib/rankingLoad.ts');
const { startRankJob, refreshRankJob } = await import('../lib/rankingJobs.ts');
const { default: Submission } = await import('../models/submission.ts');
const { default: RankJob } = await import('../models/rankJob.ts');

await mongoose.connect(process.env.MONGODB_URI);

const problemId = new mongoose.Types.ObjectId();
const problem = {
  _id: problemId,
  title: 'Load test problem',
  description: 'Return the sum of two numbers.',
  problemFormat: 'coding',
  requiredSkills: [],
  language: 'python',
};

await Submission.insertMany(
  Array.from({ length: SUBMISSIONS }, (unused, index) => {
    const passes = index % 6; // a spread of pass rates, 0 to 5 of 5
    return {
      _id: new mongoose.Types.ObjectId(),
      problemId,
      studentId: new mongoose.Types.ObjectId(),
      code: `def solve(a, b):\n    return a + b  # submission ${index}`,
      language: 'python',
      testResults: Array.from({ length: 5 }, (ignored, caseIndex) => ({
        passed: caseIndex < passes,
        hidden: caseIndex > 1,
      })),
      correctnessScore: passes / 5,
      correctnessTier: null,
      correctnessGatePassed: passes > 0,
      status: 'submitted',
      rankingStatus: 'unranked',
      submittedAt: new Date(Date.now() + index),
    };
  }),
);

const eligible = await Submission.countDocuments({ problemId, correctnessGatePassed: true });
console.log(`${SUBMISSIONS} submissions seeded, ${eligible} of them eligible for ranking (a submission with no passing test is not ranked).`);
console.log(`limit: ${PER_MINUTE} model calls per ${MINUTE_MS}ms window, ${CALLS_PER_SUBMISSION} calls per submission.`);
if (MINUTE_MS !== 60_000) console.log('NOTE: the limiter window is shortened, so the drain time below is a rehearsal, not a measurement.');

const startedAt = Date.now();
let job = await startRankJob(problem, new mongoose.Types.ObjectId().toString());
if (!job) {
  console.error('no job started: nothing was eligible.');
  process.exitCode = 1;
} else {
  // Poll exactly as the reviewer's panel does.
  let polls = 0;
  while (job && job.status === 'running') {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    polls += 1;
    job = await refreshRankJob(await RankJob.findById(job._id).lean());
    if (polls % 15 === 0) console.log(`  still draining after ${Math.round((Date.now() - startedAt) / 1000)}s`);
    if (polls > 1200) break;
  }

  const finishedAt = Date.now();
  // Only the eligible ones: a submission with no passing test is never ranked
  // by policy, so counting it as unresolved would report a loss that is not one.
  const grouped = await Submission.aggregate([
    { $match: { problemId, correctnessGatePassed: true } },
    { $group: { _id: '$rankingStatus', count: { $sum: 1 } } },
  ]);
  const counts = Object.fromEntries(grouped.map((row) => [row._id ?? 'unranked', row.count]));
  const { modelCalls, rateLimitedWaits } = service.stats();

  const report = drainReport({
    submissions: eligible,
    counts,
    startedAt,
    finishedAt,
    modelCalls,
    perMinute: PER_MINUTE,
  });

  console.log('');
  console.log(`job status:      ${job?.status ?? 'unknown'}`);
  console.log(`drained in:      ${report.drainedSeconds}s`);
  console.log(`model calls:     ${report.modelCalls} in ${report.pacedWaves} wave(s); the limit forced ${rateLimitedWaits} wait(s)`);
  console.log(`by status:       ${Object.entries(report.counts).map(([name, value]) => `${name}=${value}`).join(' ')}`);
  console.log(`accounted for:   ${report.accountedFor} of ${report.submissions} eligible (${SUBMISSIONS - eligible} not rankable by policy)`);
  console.log(`lost:            ${report.lost}`);
  console.log(`unexpected:      ${report.unexpected}`);
  console.log(`every submission resolved: ${report.complete ? 'yes' : 'no'}`);

  if (report.lost > 0 || report.unexpected > 0 || !report.complete) {
    console.error('FAIL: the batch did not drain with every submission accounted for.');
    process.exitCode = 1;
  } else {
    console.log('PASS: nothing was lost.');
  }
}

await mongoose.disconnect();
await service.stop();
await mongo.stop();
