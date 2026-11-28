import { NextResponse } from 'next/server';
import { Types } from 'mongoose';

import { connectToDatabase } from '@/lib/mongodb';
import Submission from '@/models/submission';
import Problem from '@/models/problem';
import '@/models/user';
import { requireAuth, AuthError } from '@/lib/auth';
import { assignRanks, RANKED_LIST_SORT } from '@/lib/submissionAttempts';

export async function GET(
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

    if ((session.role === 'hiring_manager' && !session.companyId) ||
        (session.role === 'mentor' && !session.collegeId)) {
      return NextResponse.json({ success: false, error: 'Problem not found.' }, { status: 404 });
    }

    const ownerScope = session.role === 'hiring_manager'
      ? { companyId: session.companyId }
      : { postedBy: new Types.ObjectId(session.userId), postedByRole: 'mentor', collegeId: session.collegeId };
    const problem = await Problem.findOne({ _id: problemId, ...ownerScope }).lean();
    if (!problem) {
      return NextResponse.json({ success: false, error: 'Problem not found.' }, { status: 404 });
    }

    const submissions = await Submission.find({ problemId: problem._id })
      .populate('studentId', 'username collegeName')
      .sort(RANKED_LIST_SORT)
      .lean();

    const isCoding = (problem as any).problemFormat === 'coding';
    return NextResponse.json({ success: true, submissions: assignRanks(submissions as any[], isCoding) });
  } catch (error) {
    console.error('Error fetching submissions for problem:', error);
    return NextResponse.json({ success: false, error: 'Failed to fetch submissions.' }, { status: 500 });
  }
}
