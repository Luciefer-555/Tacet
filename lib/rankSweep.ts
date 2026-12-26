import { answerKindOf } from '@/lib/problemTemplates';
import { Types } from 'mongoose';

import Problem from '@/models/problem';
import RankJob from '@/models/rankJob';
import Submission from '@/models/submission';
import User from '@/models/user';
import ApprovalAudit from '@/models/approvalAudit';
import { refreshRankJob, startRankJob } from '@/lib/rankingJobs';
import { rankingEligibility } from '@/lib/rankingResultPolicy';
import { getAppBaseUrl, sendEmail } from '@/lib/email';
import { blindReviewRow, blindStudentFields } from '@/lib/blindReview';
import { tierLabel, tierOfPassRate } from '@/lib/correctnessTier';
import {
  isResultsReleased,
  rankNoticeEmail,
  rankingProgressOf,
  rankingStateOf,
  type RankNoticeKind,
  type RankingCounts,
  type RankingProgress,
} from '@/lib/resultRelease';

/**
 * The deadline sweep (D-53): rank a challenge automatically once it closes,
 * and tell its owner once when the draft is ready, or once when ranking gave
 * up after every retry.
 *
 * Driven by the host cron through POST /api/internal/rank-sweep. Every piece
 * of state is in MongoDB, so a restart loses nothing, and every step is an
 * atomic claim, so overlapping sweeps are harmless:
 *  - a challenge is worked on only under a short lease (`autoRank.leaseUntil`),
 *    taken with one findOneAndUpdate;
 *  - a ranking job is unique per challenge while running (RankJob's partial
 *    unique index), and results are applied with guarded writes;
 *  - the notice is sent only by whoever claims `autoRank.noticeClaimUntil`
 *    while `noticeSentAt` is empty, and a failed send is tried again once that
 *    claim runs out.
 *
 * Each sweep polls at most `batch` running jobs and works on at most `batch`
 * challenges, so one slow ranking service response holds one sweep for at
 * most the ranking service timeout, never an unbounded queue.
 */

const LEASE_MS = 5 * 60 * 1000;
const NOTICE_CLAIM_MS = 10 * 60 * 1000;
/** Challenges that closed longer ago than this are not picked up (D-53). */
export const SWEEP_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

export interface RankNotice {
  kind: RankNoticeKind;
  email: string;
  title: string;
  problemId: string;
}

export type RankNoticeSender = (notice: RankNotice) => Promise<void>;

/** The real sender: the owner's email through the existing mail path. Never carries a result. */
export async function sendRankNotice(notice: RankNotice): Promise<void> {
  const { subject, body, links } = rankNoticeEmail({ kind: notice.kind, title: notice.title, appBaseUrl: getAppBaseUrl() });
  await sendEmail({ to: notice.email, subject, body, links });
}

export interface SweepResult {
  polled: number;
  claimed: number;
  started: number;
  notified: number;
}

const PROBLEM_FIELDS = '_id title description requiredSkills problemFormat templateKind language postedBy resultsReleasedAt';

/** The fields a sweep reads from a claimed challenge (PROBLEM_FIELDS). */
interface SweptProblem {
  _id: Types.ObjectId;
  title?: string;
  description?: string;
  requiredSkills?: unknown[];
  problemFormat?: string;
  templateKind?: string;
  language?: string | null;
  postedBy: Types.ObjectId;
  resultsReleasedAt?: Date | null;
}

function sweepableFilter(now: Date) {
  return {
    closesAt: { $lte: now, $gte: new Date(now.getTime() - SWEEP_WINDOW_MS) },
    'autoRank.doneAt': null,
    $or: [{ 'autoRank.leaseUntil': null }, { 'autoRank.leaseUntil': { $lte: now } }],
  };
}

export async function runRankSweep({
  now = new Date(),
  batch,
  notify = sendRankNotice,
}: {
  now?: Date;
  batch: number;
  notify?: RankNoticeSender;
}): Promise<SweepResult> {
  // 1. Advance running jobs, oldest first. A failed poll is logged and left
  //    for the next sweep; it never stops the rest of this one.
  const running = await RankJob.find({ status: 'running' }).sort({ createdAt: 1 }).limit(batch).lean();
  await Promise.all(running.map((job) => refreshRankJob(job).catch(() => {
    console.error('Rank sweep: polling a ranking job failed; the next sweep will try again.');
  })));

  // 2. Claim closed challenges, least recently looked at first, so a challenge
  //    waiting out a back-off cannot keep newer ones from their turn.
  const filter = sweepableFilter(now);
  const candidates = await Problem.find(filter)
    .sort({ 'autoRank.checkedAt': 1, closesAt: 1 })
    .limit(batch)
    .select('_id')
    .lean();
  const leaseUntil = new Date(now.getTime() + LEASE_MS);
  const claims = await Promise.all(candidates.map((candidate) => Problem.findOneAndUpdate(
    { _id: candidate._id, ...filter },
    { $set: { 'autoRank.leaseUntil': leaseUntil, 'autoRank.checkedAt': now } },
    { new: true },
  ).select(PROBLEM_FIELDS).lean<SweptProblem>()));
  const claimed = claims.filter((claim): claim is SweptProblem => claim !== null);

  const outcomes = await Promise.all(claimed.map(async (problem) => {
    try {
      return await advanceProblem(problem, now, notify);
    } catch {
      console.error('Rank sweep: a challenge could not be advanced; the next sweep will try again.');
      return { started: false, notified: false };
    } finally {
      await Problem.updateOne(
        { _id: problem._id, 'autoRank.leaseUntil': leaseUntil },
        { $set: { 'autoRank.leaseUntil': null } },
      );
    }
  }));

  return {
    polled: running.length,
    claimed: claimed.length,
    started: outcomes.filter((outcome) => outcome.started).length,
    notified: outcomes.filter((outcome) => outcome.notified).length,
  };
}

/** One step for one claimed challenge. Called only under its lease. */
async function advanceProblem(problem: SweptProblem, now: Date, notify: RankNoticeSender) {
  const problemId = problem._id;
  if (await RankJob.exists({ problemId, status: 'running' })) return { started: false, notified: false };

  // Written answers are read by the company, never ranked (D-77): nothing to wait for.
  if (answerKindOf(problem) === 'written') {
    await Problem.updateOne({ _id: problemId }, { $set: { 'autoRank.doneAt': now } });
    return { started: false, notified: false };
  }

  // Not manual: wait out each back-off, and stop after the last retry.
  const job = await startRankJob(problem, String(problem.postedBy), { manual: false, now });
  if (job) return { started: true, notified: false };

  const eligibility = rankingEligibility(problem.problemFormat === 'coding');
  const pending = await Submission.countDocuments({
    problemId,
    ...eligibility,
    // A judge failure short of MAX_JUDGE_ATTEMPTS is waiting for its next automatic attempt.
    rankingStatus: { $in: ['unranked', 'queued', 'ranking', 'judge_failed'] },
  });
  if (pending > 0) return { started: false, notified: false }; // waiting out a back-off

  const [ranked, failed, unavailable] = await Promise.all([
    Submission.countDocuments({ problemId, status: 'scored' }),
    // Given up on during an outage: the owner's retry is needed. AI review
    // unavailable does not block the release, so the challenge is ready (D-65).
    Submission.countDocuments({ problemId, ...eligibility, rankingStatus: 'failed' }),
    Submission.countDocuments({ problemId, ...eligibility, rankingStatus: 'ai_unavailable' }),
  ]);
  if (ranked === 0 && failed === 0 && unavailable === 0) {
    // Nothing that could be ranked: no draft, nothing to tell anyone.
    await Problem.updateOne({ _id: problemId }, { $set: { 'autoRank.doneAt': now } });
    return { started: false, notified: false };
  }

  const kind: RankNoticeKind = failed > 0 ? 'failed' : 'ready';
  if (kind === 'ready' && isResultsReleased(problem)) {
    // The owner already reviewed and released these; "ready to review" would be wrong.
    await Problem.updateOne({ _id: problemId }, { $set: { 'autoRank.doneAt': now } });
    return { started: false, notified: false };
  }
  return { started: false, notified: await sendNoticeOnce(problem, kind, now, notify) };
}

async function sendNoticeOnce(problem: SweptProblem, kind: RankNoticeKind, now: Date, notify: RankNoticeSender): Promise<boolean> {
  const claim = await Problem.findOneAndUpdate(
    {
      _id: problem._id,
      'autoRank.noticeSentAt': null,
      $or: [{ 'autoRank.noticeClaimUntil': null }, { 'autoRank.noticeClaimUntil': { $lte: now } }],
    },
    { $set: { 'autoRank.noticeClaimUntil': new Date(now.getTime() + NOTICE_CLAIM_MS), 'autoRank.noticeKind': kind } },
    { new: true },
  ).select('_id').lean();
  if (!claim) return false;

  const owner = await User.findById(problem.postedBy).select('email').lean() as { email?: string } | null;
  if (!owner?.email) {
    // No one to tell. The state is still on the challenge page.
    console.error('Rank sweep: the challenge owner has no email address; the ranking notice was not sent.');
    await Problem.updateOne({ _id: problem._id }, { $set: { 'autoRank.doneAt': now } });
    return false;
  }

  try {
    await notify({ kind, email: owner.email, title: String(problem.title ?? 'Your challenge'), problemId: String(problem._id) });
  } catch {
    // The claim runs out and a later sweep sends it.
    console.error('Rank sweep: the ranking notice could not be sent; a later sweep will try again.');
    return false;
  }
  await Problem.updateOne(
    { _id: problem._id },
    { $set: { 'autoRank.noticeSentAt': now, 'autoRank.doneAt': now } },
  );
  return true;
}

export interface RankingOverview {
  ranking: { state: ReturnType<typeof rankingStateOf>['state']; error: string | null };
  released: boolean;
  releasedAt: Date | null;
  deadlinePassed: boolean;
  counts: RankingCounts;
  /** "n of m ranked" for the owner while the chunks run. */
  progress: RankingProgress;
}

/**
 * Failures that block the release: only on submissions a retry can still
 * reach (rankingEligibility, as advanceProblem counts them). A stale status on
 * a submission that can no longer be ranked would otherwise block it forever.
 */
async function blockingRankingFailures(problemId: Types.ObjectId, problemFormat: string | undefined) {
  const eligibility = rankingEligibility(problemFormat === 'coding');
  const [judgeFailed, failed, aiUnavailable] = await Promise.all([
    Submission.countDocuments({ problemId, ...eligibility, rankingStatus: 'judge_failed' }),
    Submission.countDocuments({ problemId, ...eligibility, rankingStatus: 'failed' }),
    Submission.countDocuments({ problemId, ...eligibility, rankingStatus: 'ai_unavailable' }),
  ]);
  return { judgeFailed, failed, aiUnavailable };
}

/** The AI-unavailable submissions a release would go past, oldest first (D-65). */
async function unavailableSubmissionIds(problemId: Types.ObjectId, problemFormat: string | undefined): Promise<string[]> {
  const rows = await Submission.find({
    problemId, ...rankingEligibility(problemFormat === 'coding'), rankingStatus: 'ai_unavailable',
  }).sort({ submittedAt: 1 }).select('_id').lean() as Array<{ _id: Types.ObjectId }>;
  return rows.map((row) => String(row._id));
}

/** What the challenge owner's ranked page shows about ranking and release. */
export async function rankingOverview(problemId: unknown, now: Date = new Date()): Promise<RankingOverview> {
  const id = new Types.ObjectId(String(problemId));
  const [runningJob, latestJob, grouped, problem] = await Promise.all([
    RankJob.findOne({ problemId: id, status: 'running' }).select('_id status').lean<{ status?: string }>(),
    RankJob.findOne({ problemId: id }).sort({ createdAt: -1 }).select('status error').lean<{ status?: string; error?: string | null }>(),
    Submission.aggregate([
      { $match: { problemId: id } },
      { $group: { _id: '$rankingStatus', n: { $sum: 1 } } },
    ]),
    Problem.findById(id).select('resultsReleasedAt closesAt problemFormat').lean() as Promise<{ resultsReleasedAt?: Date | null; closesAt?: Date | null; problemFormat?: string } | null>,
  ]);
  const countOf = (status: string) => (grouped as Array<{ _id: string; n: number }>).find((row) => row._id === status)?.n ?? 0;
  const blocking = await blockingRankingFailures(id, problem?.problemFormat);
  const counts: RankingCounts = {
    ranked: countOf('ranked'),
    failed: blocking.failed,
    queued: countOf('queued'),
    ranking: countOf('ranking'),
    judgeFailed: blocking.judgeFailed,
    aiUnavailable: blocking.aiUnavailable,
  };
  const closesAt = problem?.closesAt ? new Date(problem.closesAt) : null;
  return {
    ranking: rankingStateOf({ runningJob, latestJob, counts }),
    released: isResultsReleased(problem),
    releasedAt: problem?.resultsReleasedAt ?? null,
    deadlinePassed: Boolean(closesAt && closesAt.getTime() <= now.getTime()),
    counts,
    progress: rankingProgressOf(counts),
  };
}

/**
 * The submissions the owner is asked to confirm, as the owner list shows them:
 * a company sees no student identity unless the candidate is shortlisted.
 */
export async function unavailableConfirmationRows(problemId: unknown, ids: string[], viewerRole: string) {
  const rows = (await Submission.find({ _id: { $in: ids }, problemId })
    .select('_id studentId correctnessTier correctnessScore submittedAt shortlistedAt')
    .sort({ submittedAt: 1 })
    .populate('studentId', blindStudentFields(viewerRole))
    .lean()) as unknown as Array<{ _id: Types.ObjectId; correctnessTier?: number; correctnessScore?: number; submittedAt?: Date }>;
  return rows.map((row) => {
    const blinded = blindReviewRow(row as never, { viewerRole }) as { name?: string };
    return {
      submissionId: String(row._id),
      ...(blinded.name ? { name: blinded.name } : {}),
      // Rows from before tiers were stored carry only the pass rate, as in publicScoreView.
      correctnessTierLabel: tierLabel(typeof row.correctnessTier === 'number' ? row.correctnessTier : tierOfPassRate(row.correctnessScore)),
      submittedAt: row.submittedAt ?? null,
    };
  });
}

export type ReleaseOutcome =
  | { status: 'released'; releasedAt: Date }
  | { status: 'already_released'; releasedAt: Date | null }
  | { status: 'nothing_to_release' }
  | { status: 'ranking_running' }
  | { status: 'judge_failed'; count: number }
  | { status: 'ranking_failed'; count: number }
  | { status: 'needs_confirmation'; unavailable: Array<{ submissionId: string }> }
  | { status: 'not_found' };

export interface ReleaseOptions {
  /**
   * The AI-unavailable submissions the owner saw listed and confirmed. The
   * release goes ahead only if this is exactly the current list (D-65).
   */
  acknowledgedUnavailableIds?: string[];
}

/**
 * Release a challenge's ranked results to its students: one atomic write and
 * one audit record. The caller has already checked that `actor` owns the
 * challenge (lib/reviewSubmissions findOwnedProblem); this function does not
 * repeat that check, and it must not be reached without it.
 *
 * Idempotent: a second release, or two at once, changes nothing and writes no
 * second audit record.
 */
export async function releaseResults(
  problemId: unknown,
  actor: { userId: string },
  { acknowledgedUnavailableIds }: ReleaseOptions = {},
): Promise<ReleaseOutcome> {
  const id = new Types.ObjectId(String(problemId));
  const current = await Problem.findById(id).select('resultsReleasedAt problemFormat').lean() as { resultsReleasedAt?: Date | null; problemFormat?: string } | null;
  if (!current) return { status: 'not_found' };
  if (current.resultsReleasedAt) return { status: 'already_released', releasedAt: current.resultsReleasedAt };

  // Releasing while a re-rank runs would publish half a list.
  if (await RankJob.exists({ problemId: id, status: 'running' })) return { status: 'ranking_running' };
  // A submission the AI judge could not score has no place in the list yet;
  // releasing now would publish an order with a hole in it.
  // The same for one given up on after every retry during an outage.
  const blocking = await blockingRankingFailures(id, current.problemFormat);
  if (blocking.judgeFailed > 0) return { status: 'judge_failed', count: blocking.judgeFailed };
  if (blocking.failed > 0) return { status: 'ranking_failed', count: blocking.failed };
  // AI review unavailable (D-65): no score, test tier kept. Released past only
  // once the owner has confirmed exactly this list; a list that changed since
  // they saw it is asked about again.
  const unavailable = blocking.aiUnavailable > 0 ? await unavailableSubmissionIds(id, current.problemFormat) : [];
  if (unavailable.length > 0) {
    const confirmed = new Set(acknowledgedUnavailableIds ?? []);
    const sameList = confirmed.size === unavailable.length && unavailable.every((submissionId) => confirmed.has(submissionId));
    if (!sameList) return { status: 'needs_confirmation', unavailable: unavailable.map((submissionId) => ({ submissionId })) };
  }
  if (unavailable.length === 0 && await Submission.countDocuments({ problemId: id, status: 'scored' }) === 0) {
    return { status: 'nothing_to_release' };
  }

  const releasedAt = new Date();
  const actorId = new Types.ObjectId(actor.userId);
  const claimed = await Problem.findOneAndUpdate(
    { _id: id, resultsReleasedAt: null },
    { $set: { resultsReleasedAt: releasedAt, resultsReleasedBy: actorId } },
    { new: true },
  ).select('_id').lean();
  if (!claimed) {
    const after = await Problem.findById(id).select('resultsReleasedAt').lean() as { resultsReleasedAt?: Date | null } | null;
    return { status: 'already_released', releasedAt: after?.resultsReleasedAt ?? null };
  }

  try {
    await ApprovalAudit.create({
      subjectId: id,
      subjectKind: 'challenge',
      decision: 'release_results',
      fromStatus: 'draft',
      toStatus: 'released',
      reason: unavailable.length > 0
        ? `Released past ${unavailable.length} submission(s) with AI review unavailable, as confirmed by the owner.`
        : null,
      decidedVia: 'owner',
      decidedBy: actorId,
      decidedAt: releasedAt,
    });
  } catch (error) {
    // No release without its record: undo the claim and let the caller fail.
    await Problem.updateOne(
      { _id: id, resultsReleasedAt: releasedAt },
      { $set: { resultsReleasedAt: null, resultsReleasedBy: null } },
    );
    throw error;
  }
  return { status: 'released', releasedAt };
}
