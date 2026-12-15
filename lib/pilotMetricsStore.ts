/**
 * The database side of pilot instrumentation (Phase A step 4).
 *
 * Every query here groups or counts, so no student row is ever loaded. It is a
 * separate module from `lib/pilotMetrics.ts` on purpose: that one is pure and
 * carries the arithmetic and the privacy property, this one carries the
 * aggregations, and the route carries only the authorization.
 */

import { connectToDatabase } from '@/lib/mongodb';
import PacmanSession from '@/models/pacmanSession';
import { buildPilotMetrics, type PilotMetrics } from '@/lib/pilotMetrics';
import Problem from '@/models/problem';
import DeletionRecord from '@/models/deletionRecord';
import ProblemUnlock from '@/models/problemUnlock';
import RankJob from '@/models/rankJob';
import Submission from '@/models/submission';

/**
 * How many recent ranking jobs the wait figures are drawn from. Bounded so the
 * endpoint stays cheap as the pilot grows; recent jobs are what a pilot review
 * asks about anyway.
 */
const JOB_SAMPLE = 500;

/**
 * Scope note: `challengesSubmitted` and the tier distribution count coding
 * submissions. SQL and MongoDB problems grade through a different pipeline
 * (`models/dbSubmission.ts`) and carry no correctness tier, so folding them in
 * would leave the tier buckets adding up to less than the total, which reads as
 * missing data rather than as a different pipeline.
 */
export async function loadPilotMetrics(): Promise<PilotMetrics> {
  await connectToDatabase();

  const gradedOnly = { runOnly: { $ne: true } } as const;

  const [
    challengesStarted,
    challengesSubmitted,
    tierGroups,
    jobs,
    failedJobs,
    failedSubmissions,
    queuedSubmissions,
    companyGroups,
    deletionGroups,
    pacmanRows,
  ] = await Promise.all([
    ProblemUnlock.countDocuments({}),
    Submission.countDocuments(gradedOnly),
    Submission.aggregate<{ _id: number | null; count: number }>([
      { $match: gradedOnly },
      { $group: { _id: '$correctnessTier', count: { $sum: 1 } } },
    ]),
    RankJob.find({}, { createdAt: 1, finishedAt: 1, _id: 0 })
      .sort({ createdAt: -1 })
      .limit(JOB_SAMPLE)
      .lean(),
    RankJob.countDocuments({ status: 'failed' }),
    Submission.countDocuments({ rankingStatus: 'failed' }),
    Submission.countDocuments({ rankingStatus: { $in: ['queued', 'ranking'] } }),
    Problem.aggregate<{ _id: string; problems: number }>([
      { $match: { companyId: { $nin: [null, ''] } } },
      { $group: { _id: '$companyId', problems: { $sum: 1 } } },
    ]),
    // Deletions are grouped by reason only. A deletion record holds no student
    // id to group by, which is the point: a tally of deletions that could name
    // the deleted would defeat the deletion.
    DeletionRecord.aggregate<{ _id: string; deletions: number }>([
      { $group: { _id: '$reason', deletions: { $sum: 1 } } },
    ]),
    // Debate rounds, reduced to three fields before they leave the query. The
    // transcript and the candidate are never read, so a metrics payload cannot
    // become a second copy of a student's work.
    PacmanSession.aggregate<{ status: string; endedReason: string | null; injectionAttempts: number; judged: boolean }>([
      // Counts and booleans only. No band, no axis, no transcript: an
      // instrumentation row that held a score would be a second copy of a
      // candidate's result that no deletion path was written for.
      {
        $project: {
          _id: 0,
          status: 1,
          endedReason: 1,
          injectionAttempts: { $size: { $ifNull: ['$injectionAttempts', []] } },
          judged: { $eq: [{ $ifNull: ['$judge.scored', false] }, true] },
        },
      },
    ]),
  ]);

  return buildPilotMetrics({
    challengesStarted,
    challengesSubmitted,
    tierCounts: tierGroups.map((group) => ({ tier: group._id, count: group.count })),
    jobs: jobs.map((job) => ({ createdAt: job.createdAt, finishedAt: job.finishedAt })),
    failedJobs,
    failedSubmissions,
    queuedSubmissions,
    problemsPerCompany: companyGroups.map((group) => ({ companyId: group._id, problems: group.problems })),
    deletions: deletionGroups.map((group) => ({ reason: group._id, deletions: group.deletions })),
    pacman: pacmanRows,
  });
}
