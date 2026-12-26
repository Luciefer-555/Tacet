import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

/**
 * The deadline sweep and result release against a real mongod and a local
 * stand-in for the ranking service. Nothing here reaches NVIDIA.
 */

let mongod;
let fake;
let sweep;
let ApprovalAudit;

// The stand-in ranking service. `mode` decides how it answers.
const service = { mode: 'ok', posts: 0, jobs: new Map(), deferAfter: null, deferred: new Map(), sent: [] };

function startFakeRankingService() {
  return new Promise((resolve) => {
    const server = http.createServer(async (request, response) => {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const send = (status, payload) => { response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(payload)); };
      if (service.mode === 'down') return send(503, { error: 'down' });
      if (request.method === 'POST' && request.url === '/rank-jobs') {
        service.posts += 1;
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        const jobId = `job-${service.posts}`;
        service.sent.push(body.submissions.map((submission) => submission.id));
        // 'deferAfter': the first job reached its start cutoff after that many submissions.
        const cut = service.posts === 1 && service.deferAfter != null ? service.deferAfter : body.submissions.length;
        service.deferred.set(jobId, body.submissions.slice(cut).map((submission) => submission.id));
        service.jobs.set(jobId, body.submissions.slice(0, cut).map((submission, index) => (
          // 'judgeFailsLast': the service's judge gave up on the last submission of the batch.
          service.mode === 'judgeFailsLast' && index === body.submissions.length - 1
            ? { submissionId: submission.id, status: 'judge_failed', finalScore: null, rationale: 'The AI judge did not return a usable score after 3 attempts. Retry ranking for this submission.', flags: ['judge_failed'] }
            : { submissionId: submission.id, status: 'scored', finalScore: 90 - index, rationale: 'fake', flags: [] }
        )));
        return send(202, { jobId, status: 'running' });
      }
      const jobId = decodeURIComponent((request.url ?? '').slice('/rank-jobs/'.length));
      if (!service.jobs.has(jobId)) return send(404, {});
      if (service.mode === 'slow') return send(200, { jobId, status: 'running' });
      return send(200, { jobId, status: 'done', results: service.jobs.get(jobId), deferred: service.deferred.get(jobId) ?? [] });
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

test.before(async () => {
  fake = await startFakeRankingService();
  process.env.RANKING_SERVICE_URL = `http://127.0.0.1:${fake.address().port}`;
  process.env.RANKING_SERVICE_SECRET = 'test-only-ranking-secret';
  process.env.NEO4J_URI = 'bolt://127.0.0.1:1';
  process.env.NEO4J_USER = 'test';
  process.env.NEO4J_PASSWORD = 'test';
  mongod = await MongoMemoryServer.create();
  const url = new URL(mongod.getUri());
  url.pathname = '/rank_sweep_test';
  await mongoose.connect(url.toString());
  sweep = await import('../lib/rankSweep.ts');
  ApprovalAudit = (await import('../models/approvalAudit.ts')).default;
});

test.after(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
  await new Promise((resolve) => fake.close(resolve));
});

test.beforeEach(async () => {
  await mongoose.connection.db.dropDatabase();
  service.mode = 'ok';
  service.posts = 0;
  service.jobs.clear();
  service.deferAfter = null;
  service.deferred.clear();
  service.sent = [];
});

const db = () => mongoose.connection.db;
const HOUR = 60 * 60 * 1000;
let serial = 0;

async function insertOwner() {
  serial += 1;
  const { insertedId } = await db().collection('users').insertOne({
    username: `Mentor ${serial}`, email: `mentor-${serial}@example.test`, role: 'mentor', profileId: `tacet@SWP${String(serial).padStart(3, '0')}`,
    phone: `91000${String(serial).padStart(5, '0')}`, collegeId: 'SVCE', mentorApprovalStatus: 'approved',
  });
  return insertedId;
}

/** A coding challenge whose deadline is `closesInMs` from now, with `passing` gate-passing submissions. */
async function insertChallenge({ closesInMs = -HOUR, passing = 2, failing = 0 } = {}) {
  const owner = await insertOwner();
  const { insertedId: problemId } = await db().collection('problems').insertOne({
    title: `Challenge ${serial}`, description: 'd', problemFormat: 'coding', postedBy: owner, postedByRole: 'mentor',
    collegeId: 'SVCE', closesAt: new Date(Date.now() + closesInMs), status: 'open',
  });
  const rows = [];
  for (let i = 0; i < passing + failing; i += 1) {
    rows.push({
      problemId, studentId: new mongoose.Types.ObjectId(), code: 'print(1)', language: 'python',
      correctnessScore: i < passing ? 1 : 0, status: i < passing ? 'submitted' : 'failed_gate',
      rankingStatus: 'unranked', rankingAttempts: 0, submittedAt: new Date(Date.now() - 2 * HOUR),
    });
  }
  if (rows.length) await db().collection('submissions').insertMany(rows);
  return { problemId, owner };
}

function mailbox() {
  const sent = [];
  return { sent, notify: async (notice) => { sent.push(notice); } };
}

/** Run sweeps until nothing changes, at most `limit` times, advancing the clock past every lease. */
async function sweepUntilQuiet(mail, { limit = 8, batch = 3 } = {}) {
  let now = new Date();
  for (let i = 0; i < limit; i += 1) {
    await sweep.runRankSweep({ now, batch, notify: mail.notify });
    now = new Date(now.getTime() + 10 * 60 * 1000);
  }
}

test('a closed challenge is ranked, held as a draft, and its owner is told once that it is ready', async () => {
  const { problemId } = await insertChallenge();
  const mail = mailbox();
  await sweepUntilQuiet(mail);

  assert.equal(service.posts, 1, 'ranked exactly once');
  const scored = await db().collection('submissions').countDocuments({ problemId, status: 'scored' });
  assert.equal(scored, 2);
  const problem = await db().collection('problems').findOne({ _id: problemId });
  assert.equal(problem.resultsReleasedAt ?? null, null, 'results start as a draft');
  assert.ok(problem.autoRank.doneAt, 'the sweep is finished with this challenge');
  assert.equal(mail.sent.length, 1);
  assert.equal(mail.sent[0].kind, 'ready');
  assert.match(mail.sent[0].email, /^mentor-\d+@example\.test$/);
});

test('a challenge that has not closed is left alone', async () => {
  await insertChallenge({ closesInMs: HOUR });
  const mail = mailbox();
  await sweepUntilQuiet(mail, { limit: 3 });
  assert.equal(service.posts, 0);
  assert.equal(mail.sent.length, 0);
});

test('two sweeps at once rank once and email once', async () => {
  await insertChallenge();
  const mail = mailbox();
  let now = new Date();
  for (let i = 0; i < 6; i += 1) {
    await Promise.all([
      sweep.runRankSweep({ now, batch: 3, notify: mail.notify }),
      sweep.runRankSweep({ now, batch: 3, notify: mail.notify }),
      sweep.runRankSweep({ now, batch: 3, notify: mail.notify }),
    ]);
    now = new Date(now.getTime() + 10 * 60 * 1000);
  }
  assert.equal(service.posts, 1, 'the ranking service was asked once');
  assert.equal(await db().collection('rankjobs').countDocuments({}), 1);
  assert.equal(mail.sent.length, 1, 'the owner was emailed once');
});

test('a second trigger after the work is done ranks nothing and emails nothing', async () => {
  await insertChallenge();
  const mail = mailbox();
  await sweepUntilQuiet(mail);
  await sweepUntilQuiet(mail);
  assert.equal(service.posts, 1);
  assert.equal(mail.sent.length, 1);
});

test('state lives in the database: a sweep that stops half way is finished by the next one', async () => {
  await insertChallenge();
  const mail = mailbox();
  service.mode = 'slow';
  const now = new Date();
  await sweep.runRankSweep({ now, batch: 3, notify: mail.notify });
  assert.equal(await db().collection('rankjobs').countDocuments({ status: 'running' }), 1);
  // A restart: nothing in memory survives. The next sweeps pick the job up from Mongo.
  service.mode = 'ok';
  await sweepUntilQuiet(mail);
  assert.equal(service.posts, 1, 'the running job was polled, not started again');
  assert.equal(mail.sent.length, 1);
});

test('one sweep starts at most `batch` challenges', async () => {
  for (let i = 0; i < 5; i += 1) await insertChallenge();
  service.mode = 'slow';
  const result = await sweep.runRankSweep({ now: new Date(), batch: 2, notify: mailbox().notify });
  assert.equal(result.started, 2);
  assert.equal(service.posts, 2);
  assert.ok(result.polled <= 2);
});

test('a ranking service outage leaves a visible failed state; after every retry fails the owner is told once', async () => {
  const { problemId } = await insertChallenge();
  const mail = mailbox();
  service.mode = 'down';
  // Far enough apart that every back-off (30 s .. 30 min) has passed between sweeps.
  let now = new Date();
  for (let i = 0; i < 14; i += 1) {
    await sweep.runRankSweep({ now, batch: 3, notify: mail.notify });
    now = new Date(now.getTime() + 40 * 60 * 1000);
    if (i === 0) {
      const overview = await sweep.rankingOverview(problemId);
      assert.equal(overview.ranking.state, 'failed', 'a failed attempt is visible straight away');
      assert.match(overview.ranking.error, /unavailable/i);
    }
  }
  assert.equal(await db().collection('submissions').countDocuments({ problemId, rankingStatus: 'failed' }), 2);
  const overview = await sweep.rankingOverview(problemId);
  assert.equal(overview.ranking.state, 'failed');
  assert.equal(mail.sent.length, 1);
  assert.equal(mail.sent[0].kind, 'failed');
});

test('release is refused while a submission was given up on, as for a judge failure', async () => {
  const { problemId, owner } = await insertChallenge({ passing: 3 });
  const { startRankJob, refreshRankJob } = await import('../lib/rankingJobs.ts');
  const problem = await db().collection('problems').findOne({ _id: problemId });
  await refreshRankJob(await startRankJob(problem, owner.toString()));
  // One submission exhausted every retry during an outage (MAX_RANKING_ATTEMPTS).
  await db().collection('submissions').updateOne(
    { problemId, status: 'scored' },
    { $set: { status: 'submitted', aiScore: null, rankingStatus: 'failed' } },
  );
  const result = await sweep.releaseResults(problemId, { userId: owner.toString(), role: 'mentor' });
  assert.deepEqual(result, { status: 'ranking_failed', count: 1 });
});

test('the owner can retry after a failure, and the retry ranks', async () => {
  const { problemId, owner } = await insertChallenge();
  const mail = mailbox();
  service.mode = 'down';
  let now = new Date();
  for (let i = 0; i < 14; i += 1) {
    await sweep.runRankSweep({ now, batch: 3, notify: mail.notify });
    now = new Date(now.getTime() + 40 * 60 * 1000);
  }
  service.mode = 'ok';
  const problem = await db().collection('problems').findOne({ _id: problemId });
  const { startRankJob, refreshRankJob } = await import('../lib/rankingJobs.ts');
  const job = await startRankJob(problem, owner.toString());
  assert.ok(job, 'a manual retry picks up the submissions the sweep gave up on');
  await refreshRankJob(job);
  assert.equal(await db().collection('submissions').countDocuments({ problemId, status: 'scored' }), 2);
  assert.equal((await sweep.rankingOverview(problemId)).ranking.state, 'ranked');
});

test('a closed challenge with no rankable work is finished without a ranking call or an email', async () => {
  await insertChallenge({ passing: 0, failing: 2 });
  const mail = mailbox();
  await sweepUntilQuiet(mail);
  assert.equal(service.posts, 0);
  assert.equal(mail.sent.length, 0);
});

test('a written-answer challenge is never ranked, and the sweep is finished with it', async () => {
  const { problemId } = await insertChallenge({ passing: 0 });
  await db().collection('problems').updateOne({ _id: problemId }, { $set: { problemFormat: 'open_ended', templateKind: 'written' } });
  await db().collection('submissions').insertOne({
    problemId, studentId: new mongoose.Types.ObjectId(), content: 'my answer', answerKind: 'written',
    status: 'submitted', rankingStatus: 'unranked', submittedAt: new Date(Date.now() - 2 * HOUR),
  });
  const mail = mailbox();
  await sweepUntilQuiet(mail);
  assert.equal(service.posts, 0, 'no model is asked to order written answers');
  assert.equal(mail.sent.length, 0);
  assert.ok((await db().collection('problems').findOne({ _id: problemId })).autoRank.doneAt);
});

test('a failed email is tried again later and then sent once', async () => {
  await insertChallenge();
  let calls = 0;
  const sent = [];
  const flaky = async (notice) => { calls += 1; if (calls === 1) throw new Error('mail down'); sent.push(notice); };
  let now = new Date();
  for (let i = 0; i < 10; i += 1) {
    await sweep.runRankSweep({ now, batch: 3, notify: flaky });
    now = new Date(now.getTime() + 15 * 60 * 1000);
  }
  assert.equal(calls, 2);
  assert.equal(sent.length, 1);
});

test('release is owner-scoped by the caller, refuses while there is nothing to release, and happens once', async () => {
  const { problemId, owner } = await insertChallenge();
  const ownerSession = { userId: owner.toString(), role: 'mentor' };

  const early = await sweep.releaseResults(problemId, ownerSession);
  assert.equal(early.status, 'nothing_to_release');

  await sweepUntilQuiet(mailbox());
  const first = await sweep.releaseResults(problemId, ownerSession);
  assert.equal(first.status, 'released');
  const second = await sweep.releaseResults(problemId, ownerSession);
  assert.equal(second.status, 'already_released');
  assert.equal(second.releasedAt.getTime(), first.releasedAt.getTime());

  const audits = await ApprovalAudit.find({ subjectId: problemId }).lean();
  assert.equal(audits.length, 1, 'one release, one audit record');
  assert.equal(audits[0].decision, 'release_results');
  assert.equal(audits[0].decidedBy.toString(), owner.toString());
  assert.equal(audits[0].fromStatus, 'draft');
  assert.equal(audits[0].toStatus, 'released');
});

test('release waits for a running ranking to finish', async () => {
  const { problemId, owner } = await insertChallenge();
  await sweepUntilQuiet(mailbox());
  // A re-rank in progress: releasing now would publish half a list.
  await db().collection('rankjobs').insertOne({
    problemId, requestedBy: owner, status: 'running', snapshot: [], createdAt: new Date(), serviceJobId: 'x',
  });
  const result = await sweep.releaseResults(problemId, { userId: owner.toString(), role: 'mentor' });
  assert.equal(result.status, 'ranking_running');
});

test('two releases at once write one audit record', async () => {
  const { problemId, owner } = await insertChallenge();
  await sweepUntilQuiet(mailbox());
  const session = { userId: owner.toString(), role: 'mentor' };
  const results = await Promise.all([1, 2, 3].map(() => sweep.releaseResults(problemId, session)));
  assert.equal(results.filter((result) => result.status === 'released').length, 1);
  assert.equal(await ApprovalAudit.countDocuments({ subjectId: problemId }), 1);
});

test('no "ready to review" email for results the owner already released', async () => {
  const { problemId, owner } = await insertChallenge();
  const { startRankJob, refreshRankJob } = await import('../lib/rankingJobs.ts');
  const problem = await db().collection('problems').findOne({ _id: problemId });
  await refreshRankJob(await startRankJob(problem, owner.toString()));
  assert.equal((await sweep.releaseResults(problemId, { userId: owner.toString() })).status, 'released');
  const mail = mailbox();
  await sweepUntilQuiet(mail);
  assert.equal(mail.sent.length, 0);
  assert.ok((await db().collection('problems').findOne({ _id: problemId })).autoRank.doneAt, 'the sweep is finished with it');
});

test('a judge failure is kept as a visible state, never a 0, and blocks release while its retry is pending', async () => {
  const { problemId, owner } = await insertChallenge({ passing: 3 });
  service.mode = 'judgeFailsLast';
  const { startRankJob, refreshRankJob } = await import('../lib/rankingJobs.ts');
  const problem = await db().collection('problems').findOne({ _id: problemId });
  await refreshRankJob(await startRankJob(problem, owner.toString(), { manual: false }));

  const rows = await db().collection('submissions').find({ problemId }).toArray();
  const failed = rows.filter((row) => row.rankingStatus === 'judge_failed');
  assert.equal(failed.length, 1);
  assert.equal(failed[0].aiScore ?? null, null, 'no score was stored for it');
  assert.notEqual(failed[0].status, 'scored');
  assert.deepEqual(failed[0].aiFlags, ['judge_failed']);
  assert.equal(failed[0].judgeAttempts, 1);
  assert.ok(failed[0].rankingRetryAt > new Date(), 'the next automatic attempt waits out a back-off');
  assert.equal(rows.filter((row) => row.status === 'scored').length, 2, 'the others keep their scores');

  const overview = await sweep.rankingOverview(problemId);
  assert.equal(overview.counts.judgeFailed, 1);
  assert.equal(overview.ranking.state, 'failed');
  assert.match(overview.ranking.error, /judge/i);

  const session = { userId: owner.toString(), role: 'mentor' };
  const blocked = await sweep.releaseResults(problemId, session);
  assert.deepEqual(blocked, { status: 'judge_failed', count: 1 }, 'still in progress: the 409 stays');
  assert.equal((await db().collection('problems').findOne({ _id: problemId })).resultsReleasedAt ?? null, null);

  // The owner retries; this time the judge answers.
  service.mode = 'ok';
  const job = await startRankJob(problem, owner.toString());
  assert.equal(job.snapshot.length, 1, 'only the judge-failed submission is sent again');
  await refreshRankJob(job);
  assert.equal(await db().collection('submissions').countDocuments({ problemId, status: 'scored' }), 3);
  assert.equal((await sweep.rankingOverview(problemId)).ranking.state, 'ranked');
  assert.equal((await sweep.releaseResults(problemId, session)).status, 'released');
});

test('a submission the judge fails three times across sweeps is AI review unavailable, never a score', async () => {
  const { problemId } = await insertChallenge({ passing: 3 });
  const mail = mailbox();
  service.mode = 'judgeFailsLast';
  await sweepUntilQuiet(mail, { limit: 12 });

  const rows = await db().collection('submissions').find({ problemId }).toArray();
  const unavailable = rows.filter((row) => row.rankingStatus === 'ai_unavailable');
  assert.equal(unavailable.length, 1);
  assert.equal(unavailable[0].judgeAttempts, 3);
  assert.equal(unavailable[0].aiScore ?? null, null, 'never a score, never 0');
  assert.notEqual(unavailable[0].status, 'scored');
  assert.equal(unavailable[0].correctnessScore, 1, 'its test result stands');
  assert.equal(service.posts, 3, 'one first attempt and two automatic retries, then the sweep stops');
  assert.equal(mail.sent.length, 1, 'the owner is told once');

  const overview = await sweep.rankingOverview(problemId);
  assert.equal(overview.counts.aiUnavailable, 1);
  assert.equal(overview.counts.judgeFailed, 0);
  assert.equal(overview.ranking.state, 'ranked', 'nothing is left in progress');

  const { listProblemSubmissions } = await import('../lib/reviewSubmissions.ts');
  const { submissions } = await listProblemSubmissions({ _id: problemId, problemFormat: 'coding' }, 1, 20, 'mentor');
  assert.equal(String(submissions.at(-1)._id), String(unavailable[0]._id), 'it sorts after the scored ones in its tier');
});

test('release lists the AI-unavailable submissions and goes ahead once the owner confirms that list', async () => {
  const { problemId, owner } = await insertChallenge({ passing: 3 });
  service.mode = 'judgeFailsLast';
  await sweepUntilQuiet(mailbox(), { limit: 12 });
  const unavailable = await db().collection('submissions').findOne({ problemId, rankingStatus: 'ai_unavailable' });
  const session = { userId: owner.toString(), role: 'mentor' };

  const asked = await sweep.releaseResults(problemId, session);
  assert.equal(asked.status, 'needs_confirmation');
  assert.deepEqual(asked.unavailable.map((row) => String(row.submissionId)), [String(unavailable._id)]);
  assert.equal((await db().collection('problems').findOne({ _id: problemId })).resultsReleasedAt ?? null, null);

  const stale = await sweep.releaseResults(problemId, session, { acknowledgedUnavailableIds: [new mongoose.Types.ObjectId().toString()] });
  assert.equal(stale.status, 'needs_confirmation', 'a confirmation of a different list is not a confirmation of this one');

  const released = await sweep.releaseResults(problemId, session, { acknowledgedUnavailableIds: [String(unavailable._id)] });
  assert.equal(released.status, 'released');
  const [audit] = await ApprovalAudit.find({ subjectId: problemId }).lean();
  assert.match(audit.reason, /1 submission.*AI review unavailable/);

  // The owner can still retry it later; the result then updates in place.
  service.mode = 'ok';
  const { startRankJob, refreshRankJob } = await import('../lib/rankingJobs.ts');
  const problem = await db().collection('problems').findOne({ _id: problemId });
  const job = await startRankJob(problem, owner.toString());
  assert.deepEqual(job.snapshot.map((entry) => String(entry.submissionId)), [String(unavailable._id)]);
  await refreshRankJob(job);
  const after = await db().collection('submissions').findOne({ _id: unavailable._id });
  assert.equal(after.status, 'scored');
  assert.equal(after.rankingStatus, 'ranked');
});

test('release with only AI-unavailable submissions works after the confirmation', async () => {
  const { problemId, owner } = await insertChallenge({ passing: 1 });
  service.mode = 'judgeFailsLast';
  const mail = mailbox();
  await sweepUntilQuiet(mail, { limit: 12 });
  const session = { userId: owner.toString(), role: 'mentor' };
  assert.equal(mail.sent.length, 1, 'the owner is told the results wait for them, though nothing was scored');
  assert.equal(mail.sent[0].kind, 'ready');
  const asked = await sweep.releaseResults(problemId, session);
  assert.equal(asked.status, 'needs_confirmation');
  const ids = asked.unavailable.map((row) => String(row.submissionId));
  assert.equal((await sweep.releaseResults(problemId, session, { acknowledgedUnavailableIds: ids })).status, 'released');
});

test('a better attempt resets the judge attempts, so it gets its own three', async () => {
  const { problemId } = await insertChallenge({ passing: 1 });
  service.mode = 'judgeFailsLast';
  await sweepUntilQuiet(mailbox(), { limit: 12 });
  const row = await db().collection('submissions').findOne({ problemId });
  assert.equal(row.rankingStatus, 'ai_unavailable');
  const { STAGE_RESET_SCORING } = await import('../lib/stageStore.ts');
  assert.equal(STAGE_RESET_SCORING.judgeAttempts, 0);
  assert.equal(STAGE_RESET_SCORING.rankingStatus, 'unranked');
});

test('a stale failure on a submission that is no longer eligible does not block release', async () => {
  const { problemId, owner } = await insertChallenge({ passing: 2, failing: 2 });
  const { startRankJob, refreshRankJob } = await import('../lib/rankingJobs.ts');
  const problem = await db().collection('problems').findOne({ _id: problemId });
  await refreshRankJob(await startRankJob(problem, owner.toString()));
  // Left over from an earlier round: neither can be ranked any more, so no
  // retry will ever reach them.
  const ineligible = await db().collection('submissions').find({ problemId, status: 'failed_gate' }).toArray();
  await db().collection('submissions').updateOne({ _id: ineligible[0]._id }, { $set: { rankingStatus: 'judge_failed' } });
  await db().collection('submissions').updateOne({ _id: ineligible[1]._id }, { $set: { rankingStatus: 'failed' } });
  const overview = await sweep.rankingOverview(problemId);
  assert.equal(overview.ranking.state, 'ranked');
  const result = await sweep.releaseResults(problemId, { userId: owner.toString(), role: 'mentor' });
  assert.equal(result.status, 'released');
});

test('a better attempt submitted while ranking runs is not marked with the old attempt\'s judge failure', async () => {
  const { problemId, owner } = await insertChallenge({ passing: 1 });
  service.mode = 'judgeFailsLast';
  const { startRankJob, refreshRankJob } = await import('../lib/rankingJobs.ts');
  const problem = await db().collection('problems').findOne({ _id: problemId });
  const job = await startRankJob(problem, owner.toString());
  // What lib/stageStore.ts does for an improved attempt during the job.
  await db().collection('submissions').updateOne(
    { problemId },
    { $set: { submittedAt: new Date(), rankingStatus: 'unranked', aiScore: null, rankStale: true } },
  );
  await refreshRankJob(job);
  const row = await db().collection('submissions').findOne({ problemId });
  assert.equal(row.rankingStatus, 'unranked', 'the new attempt waits for its own ranking');
  const result = await sweep.releaseResults(problemId, { userId: owner.toString(), role: 'mentor' });
  assert.notEqual(result.status, 'judge_failed');
});

test('a chunk the service deferred is requeued without an attempt and the next chunk starts at once', async () => {
  const { problemId, owner } = await insertChallenge({ passing: 5 });
  service.deferAfter = 2;
  const { startRankJob, refreshRankJob } = await import('../lib/rankingJobs.ts');
  const problem = await db().collection('problems').findOne({ _id: problemId });
  const first = await startRankJob(problem, owner.toString());
  await refreshRankJob(first);

  assert.equal(service.posts, 2, 'the next chunk was started without waiting for a sweep');
  assert.equal(service.sent[1].length, 3, 'only the deferred submissions are sent again');
  const progress = (await sweep.rankingOverview(problemId)).progress;
  assert.deepEqual(progress, { ranked: 2, total: 5 }, 'the owner sees 2 of 5 ranked while the next chunk runs');

  const next = await db().collection('rankjobs').findOne({ problemId, status: 'running' });
  await refreshRankJob(next);
  const rows = await db().collection('submissions').find({ problemId }).toArray();
  assert.equal(rows.filter((row) => row.status === 'scored').length, 5);
  assert.ok(rows.every((row) => (row.rankingAttempts ?? 0) === 0), 'a deferral is not a failed attempt');
  assert.deepEqual((await sweep.rankingOverview(problemId)).progress, { ranked: 5, total: 5 });
});

test('a job the service finished is applied even when the poll comes after the 10-minute deadline', async () => {
  // Nobody has the page open: only the 5-minute sweep polls, and its second
  // poll can land just past ten minutes although the service finished in nine.
  const { problemId, owner } = await insertChallenge({ passing: 2 });
  const { startRankJob, refreshRankJob } = await import('../lib/rankingJobs.ts');
  const problem = await db().collection('problems').findOne({ _id: problemId });
  const job = await startRankJob(problem, owner.toString());
  await db().collection('rankjobs').updateOne({ _id: job._id }, { $set: { createdAt: new Date(Date.now() - 601 * 1000) } });
  const late = await db().collection('rankjobs').findOne({ _id: job._id });
  const finished = await refreshRankJob(late);
  assert.equal(finished.status, 'done');
  const rows = await db().collection('submissions').find({ problemId }).toArray();
  assert.equal(rows.filter((row) => row.status === 'scored').length, 2);
  assert.ok(rows.every((row) => (row.rankingAttempts ?? 0) === 0), 'no attempt used');
});

test('a job still running past the deadline is failed and requeued', async () => {
  const { problemId, owner } = await insertChallenge({ passing: 1 });
  service.mode = 'slow';
  const { startRankJob, refreshRankJob } = await import('../lib/rankingJobs.ts');
  const problem = await db().collection('problems').findOne({ _id: problemId });
  const job = await startRankJob(problem, owner.toString());
  await db().collection('rankjobs').updateOne({ _id: job._id }, { $set: { createdAt: new Date(Date.now() - 601 * 1000) } });
  const failed = await refreshRankJob(await db().collection('rankjobs').findOne({ _id: job._id }));
  assert.equal(failed.status, 'failed');
  assert.match(failed.error, /10 minutes/);
});
