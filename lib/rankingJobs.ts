import { Types } from 'mongoose';
import Submission from '@/models/submission';
import Problem from '@/models/problem';
import RankJob from '@/models/rankJob';
import { rankingServiceHeaders } from '@/lib/rankingService';
import { buildJudgeFailedWrites, buildRankWrites, filterDeferredIds, filterJudgeFailures, filterRankingResults, rankingEligibility, rankingProblemSecurityTagged, type RankSnapshotEntry } from '@/lib/rankingResultPolicy';
export { publicRankJob } from '@/lib/rankingResultPolicy';
import { syncSubmission } from '@/lib/graphSync';
import { answerKindOf } from '@/lib/problemTemplates';
import {
  rankingStatusWritesForJobEnd,
  rankingStatusWritesForJobStart,
  submissionsDueForRanking,
} from '@/lib/rankingQueue';

/** The job fields the queue and the callers read back off a failed job. */
type RankJobRow = {
  _id: unknown;
  status: string;
  rankedCount?: number | null;
  error?: string | null;
  createdAt?: Date | string;
  finishedAt?: Date | string | null;
  snapshot?: RankSnapshotEntry[];
};

/** Just enough of a submission for the queue: its id and how many tries it has had. */
type AttemptRow = { _id: Types.ObjectId; rankingAttempts?: number; judgeAttempts?: number };
/** The queue's writes, as Submission.bulkWrite wants them. */
type SubmissionBulkWrites = Parameters<typeof Submission.bulkWrite>[0];

async function attemptRowsFor(ids: unknown[]): Promise<AttemptRow[]> {
  return (await Submission.find({ _id: { $in: ids } })
    .select('_id rankingAttempts judgeAttempts')
    .lean()) as unknown as AttemptRow[];
}

async function attemptsFor(ids: unknown[]): Promise<Record<string, number>> {
  const rows = await attemptRowsFor(ids);
  return Object.fromEntries(rows.map((row) => [String(row._id), row.rankingAttempts ?? 0]));
}

/** How many judge failures each submission has had, for statusAfterJudgeFailure. */
async function judgeAttemptsFor(ids: unknown[]): Promise<Record<string, number>> {
  if (ids.length === 0) return {};
  const rows = await attemptRowsFor(ids);
  return Object.fromEntries(rows.map((row) => [String(row._id), row.judgeAttempts ?? 0]));
}

async function applyQueueWrites(writes: ReturnType<typeof rankingStatusWritesForJobStart>): Promise<void> {
  if (writes.length === 0) return;
  await Submission.bulkWrite(writes as unknown as SubmissionBulkWrites, { ordered: false });
}

const RANKING_SERVICE_URL = process.env.RANKING_SERVICE_URL ?? 'http://localhost:8001';
const SERVICE_TIMEOUT_MS = 15_000;
/** A job still running after this is failed so the reviewer can rank again. */
const RANK_JOB_DEADLINE_MS = 10 * 60 * 1000;
/** Most code sent to the ranking service per submission (the service rejects more). */
const MAX_RANKED_CODE_CHARS = 64 * 1024;

export const RANK_JOB_MESSAGES = Object.freeze({
  unavailable: 'Ranking service is unavailable. Try again shortly.',
  interrupted: 'Ranking was interrupted. Run it again.',
  failed: 'Ranking failed. Try again shortly.',
  timedOut: 'Ranking took longer than 10 minutes. Run it again.',
});

function isPastDeadline(job: { createdAt: Date | string }) {
  return Date.now() - new Date(job.createdAt).getTime() > RANK_JOB_DEADLINE_MS;
}

/**
 * Put a failed job's submissions back in the queue with a longer wait. A rate
 * limit or a dead service must never cost a student their ranking, so nothing
 * here marks a submission as finished.
 */
async function requeueJobSubmissions(job: { snapshot?: RankSnapshotEntry[] }) {
  const ids = (job.snapshot ?? []).map((entry) => entry.submissionId);
  if (ids.length === 0) return;
  await applyQueueWrites(rankingStatusWritesForJobEnd(ids, [], new Date(), await attemptsFor(ids)));
}

async function failJob(jobId: unknown, error: string) {
  const failed = (await RankJob.findOneAndUpdate(
    { _id: jobId, status: 'running' },
    { $set: { status: 'failed', error, finishedAt: new Date() } },
    { new: true },
  ).lean()) as unknown as RankJobRow | null;
  // Only the job that actually moved to failed requeues its submissions, so a
  // second caller racing on the same job does not count the attempt twice.
  if (failed) await requeueJobSubmissions(failed);
  return failed;
}

/**
 * Start ranking a problem's eligible submissions in the ranking service.
 * Returns the running job (an existing one is reused) or null when nothing is eligible.
 */
export async function startRankJob(
  problem: any,
  requestedBy: string,
  { manual = true, now = new Date() }: { manual?: boolean; now?: Date } = {},
) {
  const existing = await RankJob.findOne({ problemId: problem._id, status: 'running' }).lean();
  if (existing) {
    // Join a live job; a job past its deadline is failed first and a new one starts.
    if (!isPastDeadline(existing)) return existing;
    await failJob(existing._id, RANK_JOB_MESSAGES.timedOut);
  }

  const isCoding = problem.problemFormat === 'coding';
  const stageDefinitions = await Problem.findById(problem._id).select('stages skillTags templateKind').lean() as
    { stages?: Array<{ title?: string; description?: string }>; skillTags?: unknown; templateKind?: string } | null;
  // Answer-based challenges (D-77) are ordered by their key or reviewed by the company, never by a model.
  if (answerKindOf(stageDefinitions)) return null;
  const candidates = await Submission.find({ problemId: problem._id, ...rankingEligibility(isCoding) })
    .select('_id content code language testResults submittedAt rankingStatus rankingRetryAt rankingAttempts deepestStageIndex stageTiers')
    .lean();
  // Queued-and-due or never ranked. One already being ranked belongs to a live
  // job, and ranked or given-up ones are finished.
  // A reviewer pressed the button, so the backoff does not hold anything back
  // and a submission given up on is tried again. The deadline sweep passes
  // manual: false, so it waits out the backoff and stops after the last retry.
  const eligible = submissionsDueForRanking(
    candidates as unknown as Array<{ _id: Types.ObjectId; rankingStatus?: string; rankingRetryAt?: Date | null }>,
    now,
    { manual },
  );
  if (eligible.length === 0) return null;

  let job: any;
  try {
    job = (await RankJob.create({
      problemId: problem._id,
      requestedBy: new Types.ObjectId(requestedBy),
      snapshot: eligible.map((submission: any) => ({ submissionId: submission._id, submittedAt: submission.submittedAt })),
    })).toObject();
  } catch (error: any) {
    if (error?.code !== 11000) throw error;
    return RankJob.findOne({ problemId: problem._id, status: 'running' }).lean();
  }

  const queuedIds = eligible.map((submission) => submission._id);
  await applyQueueWrites(rankingStatusWritesForJobStart(queuedIds));

  try {
    const response = await fetch(`${RANKING_SERVICE_URL}/rank-jobs`, {
      method: 'POST',
      headers: rankingServiceHeaders('application/json'),
      signal: AbortSignal.timeout(SERVICE_TIMEOUT_MS),
      body: JSON.stringify({
        problem: {
          title: problem.title,
          description: problem.description,
          requiredSkills: problem.requiredSkills ?? [],
          problemFormat: problem.problemFormat ?? 'open_ended',
          language: problem.language ?? null,
          securityTagged: rankingProblemSecurityTagged(stageDefinitions?.skillTags),
        },
        submissions: eligible.map((submission: any) => ({
          ...(submission.stageTiers?.length ? {
            stageIndex: submission.deepestStageIndex,
            stageTitle: stageDefinitions?.stages?.[submission.deepestStageIndex]?.title,
            stageDescription: stageDefinitions?.stages?.[submission.deepestStageIndex]?.description,
          } : {}),
          id: submission._id.toString(),
          content: (isCoding ? (submission.code ?? '') : (submission.content ?? '')).slice(0, MAX_RANKED_CODE_CHARS),
          code: submission.code == null ? null : String(submission.code).slice(0, MAX_RANKED_CODE_CHARS),
          language: submission.language ?? null,
          // The ranking model needs correctness context, never the hidden
          // cases, expected output, or the student's raw execution output.
          testResults: (submission.testResults ?? []).map((result: any) => ({
            passed: Boolean(result.passed),
            hidden: Boolean(result.hidden),
          })),
        })),
      }),
    });
    const body = response.ok ? await response.json() : null;
    if (!body || typeof body.jobId !== 'string') return failJob(job._id, RANK_JOB_MESSAGES.unavailable);
    return RankJob.findOneAndUpdate({ _id: job._id }, { $set: { serviceJobId: body.jobId } }, { new: true }).lean();
  } catch {
    return failJob(job._id, RANK_JOB_MESSAGES.unavailable);
  }
}

/** Advance a running job by asking the ranking service; applies results when the batch is done. */
export async function refreshRankJob(job: any) {
  if (job.status !== 'running') return job;
  // Past the deadline the service is still asked once: a chunk that finished in
  // time is applied even when the only poll (the 5-minute sweep) comes late.
  const late = isPastDeadline(job);
  if (!job.serviceJobId) return failJob(job._id, late ? RANK_JOB_MESSAGES.timedOut : RANK_JOB_MESSAGES.unavailable);

  let response: Response;
  try {
    response = await fetch(`${RANKING_SERVICE_URL}/rank-jobs/${encodeURIComponent(job.serviceJobId)}`, {
      headers: rankingServiceHeaders(),
      signal: AbortSignal.timeout(SERVICE_TIMEOUT_MS),
    });
  } catch {
    // Transient: keep running and let the next poll retry, unless time is up.
    return late ? failJob(job._id, RANK_JOB_MESSAGES.timedOut) : job;
  }
  if (response.status === 404) return failJob(job._id, RANK_JOB_MESSAGES.interrupted);
  if (!response.ok) return late ? failJob(job._id, RANK_JOB_MESSAGES.timedOut) : job;

  const body = await response.json();
  if (body.status === 'running') return late ? failJob(job._id, RANK_JOB_MESSAGES.timedOut) : job;
  if (body.status !== 'done') return failJob(job._id, RANK_JOB_MESSAGES.failed);

  const problemId = String(job.problemId);
  const snapshot: RankSnapshotEntry[] = job.snapshot ?? [];
  const sentIds = snapshot.map((entry) => String(entry.submissionId));
  const sorted = filterRankingResults(body.results, sentIds);
  const writes = buildRankWrites(problemId, sorted, snapshot);
  const outcome = writes.length ? await Submission.bulkWrite(writes, { ordered: false }) : null;
  // A judge failure is stored as a state with no score, never as a number.
  const judgeFailures = filterJudgeFailures(body.results, sentIds);
  const judgeFailedWrites = buildJudgeFailedWrites(problemId, judgeFailures, snapshot);
  if (judgeFailedWrites.length) await Submission.bulkWrite(judgeFailedWrites, { ordered: false });

  // Not started before the service's start cutoff: the next chunk takes them.
  const deferredIds = filterDeferredIds(body.deferred, sentIds);

  // Per-submission status: the ones that came back with a result are ranked,
  // judge failures wait out a back-off for the next automatic attempt (or,
  // after MAX_JUDGE_ATTEMPTS, are AI review unavailable), deferred ones are queued for the
  // next chunk, and anything else the service skipped goes round again with a
  // back-off rather than being lost.
  const heldIds = snapshot.map((entry) => entry.submissionId);
  await applyQueueWrites(rankingStatusWritesForJobEnd(
    heldIds,
    sorted.map((result) => result.submissionId),
    new Date(),
    await attemptsFor(heldIds),
    judgeFailures.map((failure) => failure.submissionId),
    Object.fromEntries(snapshot.map((entry) => [String(entry.submissionId), new Date(entry.submittedAt)])),
    deferredIds,
    await judgeAttemptsFor(judgeFailures.map((failure) => failure.submissionId)),
  ));

  // Writes are guarded, so a repeated poll after a crash here re-applies nothing.
  const finished = await RankJob.findOneAndUpdate(
    { _id: job._id, status: 'running' },
    { $set: { status: 'done', rankedCount: outcome?.modifiedCount ?? 0, finishedAt: new Date() } },
    { new: true },
  ).lean();

  if (finished && sorted.length) {
    const scored = await Submission.find({ _id: { $in: sorted.map((result) => new Types.ObjectId(result.submissionId)) }, status: 'scored' })
      .select('_id studentId aiScore submittedAt')
      .lean();
    const rankOf = new Map(sorted.map((result, index) => [result.submissionId, index + 1]));
    for (const submission of scored as any[]) {
      syncSubmission({
        id: submission._id.toString(),
        studentId: submission.studentId.toString(),
        problemId,
        aiScore: submission.aiScore,
        rank: rankOf.get(submission._id.toString()) ?? null,
        submittedAt: submission.submittedAt,
      }).catch((err: unknown) => console.error('Neo4j sync failed for ranked submission:', err));
    }
  }
  if (finished && deferredIds.length) {
    // The next chunk starts now rather than at the next sweep. Not manual, so
    // nothing waiting out a back-off or given up on is pulled in with it.
    const problem = await Problem.findById(job.problemId).lean();
    if (problem) {
      await startRankJob(problem, String(job.requestedBy), { manual: false }).catch((err: unknown) => {
        // The deferred ones stay queued; the next sweep or poll starts them.
        console.error('Starting the next ranking chunk failed:', err instanceof Error ? err.name : 'error');
      });
    }
  }
  return finished ?? RankJob.findById(job._id).lean();
}
