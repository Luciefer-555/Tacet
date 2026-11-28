import { Types } from 'mongoose';
import Submission from '@/models/submission';
import RankJob from '@/models/rankJob';
import { rankingServiceHeaders } from '@/lib/rankingService';
import { buildRankWrites, filterRankingResults, rankingEligibility, type RankSnapshotEntry } from '@/lib/rankingResultPolicy';
export { publicRankJob } from '@/lib/rankingResultPolicy';
import { syncSubmission } from '@/lib/graphSync';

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

async function failJob(jobId: unknown, error: string) {
  return RankJob.findOneAndUpdate(
    { _id: jobId, status: 'running' },
    { $set: { status: 'failed', error, finishedAt: new Date() } },
    { new: true },
  ).lean();
}

/**
 * Start ranking a problem's eligible submissions in the ranking service.
 * Returns the running job (an existing one is reused) or null when nothing is eligible.
 */
export async function startRankJob(problem: any, requestedBy: string) {
  const existing = await RankJob.findOne({ problemId: problem._id, status: 'running' }).lean();
  if (existing) {
    // Join a live job; a job past its deadline is failed first and a new one starts.
    if (!isPastDeadline(existing)) return existing;
    await failJob(existing._id, RANK_JOB_MESSAGES.timedOut);
  }

  const isCoding = problem.problemFormat === 'coding';
  const eligible = await Submission.find({ problemId: problem._id, ...rankingEligibility(isCoding) })
    .select('_id content code language testResults submittedAt')
    .lean();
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
        },
        submissions: eligible.map((submission: any) => ({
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
  if (isPastDeadline(job)) return failJob(job._id, RANK_JOB_MESSAGES.timedOut);
  if (!job.serviceJobId) return failJob(job._id, RANK_JOB_MESSAGES.unavailable);

  let response: Response;
  try {
    response = await fetch(`${RANKING_SERVICE_URL}/rank-jobs/${encodeURIComponent(job.serviceJobId)}`, {
      headers: rankingServiceHeaders(),
      signal: AbortSignal.timeout(SERVICE_TIMEOUT_MS),
    });
  } catch {
    return job; // transient: keep running and let the next poll retry
  }
  if (response.status === 404) return failJob(job._id, RANK_JOB_MESSAGES.interrupted);
  if (!response.ok) return job;

  const body = await response.json();
  if (body.status === 'running') return job;
  if (body.status !== 'done') return failJob(job._id, RANK_JOB_MESSAGES.failed);

  const problemId = String(job.problemId);
  const snapshot: RankSnapshotEntry[] = job.snapshot ?? [];
  const sorted = filterRankingResults(body.results, snapshot.map((entry) => String(entry.submissionId)));
  const writes = buildRankWrites(problemId, sorted, snapshot);
  const outcome = writes.length ? await Submission.bulkWrite(writes, { ordered: false }) : null;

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
  return finished ?? RankJob.findById(job._id).lean();
}
