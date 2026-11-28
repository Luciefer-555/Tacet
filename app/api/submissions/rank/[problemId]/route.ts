import { NextResponse } from 'next/server';
import { Types } from 'mongoose';

import { connectToDatabase } from '@/lib/mongodb';
import Problem from '@/models/problem';
import RankJob from '@/models/rankJob';
import { requireAuth, AuthError, type SessionPayload } from '@/lib/auth';
import { publicRankJob, refreshRankJob, startRankJob } from '@/lib/rankingJobs';

const notFound = () => NextResponse.json({ success: false, error: 'Problem not found.' }, { status: 404 });

/** Only the owning hiring manager's company, or the mentor who posted it in their college. */
async function findOwnedProblem(session: SessionPayload, problemId: string) {
  if ((session.role === 'hiring_manager' && !session.companyId) ||
      (session.role === 'mentor' && !session.collegeId)) {
    return null;
  }
  const ownerScope = session.role === 'hiring_manager'
    ? { companyId: session.companyId }
    : { postedBy: new Types.ObjectId(session.userId), postedByRole: 'mentor', collegeId: session.collegeId };
  return Problem.findOne({ _id: problemId, ...ownerScope }).lean();
}

/** POST: start ranking in the background (or join the running job). Returns 202 with the job. */
export async function POST(
  _req: Request,
  context: { params: Promise<{ problemId: string }> }
) {
  let session;
  try {
    session = await requireAuth(['hiring_manager', 'mentor']);
  } catch (err) {
    if (err instanceof AuthError) return err;
    throw err;
  }

  const { problemId } = await context.params;
  if (!Types.ObjectId.isValid(problemId)) {
    return NextResponse.json({ success: false, error: 'Invalid problemId format.' }, { status: 400 });
  }

  try {
    await connectToDatabase();
    const problem = await findOwnedProblem(session, problemId);
    if (!problem) return notFound();

    const job = await startRankJob(problem, session.userId);
    if (!job) {
      return NextResponse.json({ success: true, message: 'No unscored submissions to rank.', job: null });
    }
    if (job.status === 'failed') {
      return NextResponse.json({ success: false, error: job.error ?? 'Ranking failed.', job: publicRankJob(job) }, { status: 502 });
    }
    return NextResponse.json({ success: true, job: publicRankJob(job) }, { status: 202 });
  } catch (error) {
    console.error('Error starting ranking job:', error);
    return NextResponse.json({ success: false, error: 'Failed to start ranking.' }, { status: 500 });
  }
}

/** GET ?jobId=: status of that job, or of the latest job for the problem. Polling advances it. */
export async function GET(
  req: Request,
  context: { params: Promise<{ problemId: string }> }
) {
  let session;
  try {
    session = await requireAuth(['hiring_manager', 'mentor']);
  } catch (err) {
    if (err instanceof AuthError) return err;
    throw err;
  }

  const { problemId } = await context.params;
  const jobId = new URL(req.url).searchParams.get('jobId');
  if (!Types.ObjectId.isValid(problemId) || (jobId !== null && !Types.ObjectId.isValid(jobId))) {
    return NextResponse.json({ success: false, error: 'Invalid id format.' }, { status: 400 });
  }

  try {
    await connectToDatabase();
    const problem = await findOwnedProblem(session, problemId);
    if (!problem) return notFound();

    const job = jobId
      ? await RankJob.findOne({ _id: jobId, problemId: (problem as any)._id }).lean()
      : await RankJob.findOne({ problemId: (problem as any)._id }).sort({ createdAt: -1 }).lean();
    if (!job) {
      return jobId
        ? NextResponse.json({ success: false, error: 'Ranking job not found.' }, { status: 404 })
        : NextResponse.json({ success: true, job: null });
    }
    const current = await refreshRankJob(job);
    return NextResponse.json({ success: true, job: current ? publicRankJob(current as any) : null });
  } catch (error) {
    console.error('Error reading ranking job:', error);
    return NextResponse.json({ success: false, error: 'Failed to read ranking status.' }, { status: 500 });
  }
}
