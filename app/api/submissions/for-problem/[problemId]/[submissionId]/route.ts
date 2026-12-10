import { NextResponse } from 'next/server';
import { Types } from 'mongoose';

import { connectToDatabase } from '@/lib/mongodb';
import { requireAuth, AuthError } from '@/lib/auth';
import { findOwnedProblem, getProblemSubmission } from '@/lib/reviewSubmissions';

const notFound = () => NextResponse.json({ success: false, error: 'Submission not found.' }, { status: 404 });

/** GET: one submission's code, per-test results and attempt history, for the problem's owner only. */
export async function GET(
  _req: Request,
  context: { params: Promise<{ problemId: string; submissionId: string }> }
) {
  let session;
  try {
    session = await requireAuth(['hiring_manager', 'mentor']);
  } catch (err) {
    if (err instanceof AuthError) return err;
    throw err;
  }

  const { problemId, submissionId } = await context.params;
  if (!Types.ObjectId.isValid(problemId) || !Types.ObjectId.isValid(submissionId)) {
    return NextResponse.json({ success: false, error: 'Invalid id format.' }, { status: 400 });
  }

  try {
    await connectToDatabase();
    const problem = await findOwnedProblem(session, problemId);
    if (!problem) return notFound();
    const submission = await getProblemSubmission(problem as any, submissionId, session.role);
    if (!submission) return notFound();
    return NextResponse.json({ success: true, submission });
  } catch (error) {
    console.error('Error fetching submission detail:', error);
    return NextResponse.json({ success: false, error: 'Failed to fetch the submission.' }, { status: 500 });
  }
}
