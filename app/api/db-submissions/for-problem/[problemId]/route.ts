import { NextResponse } from 'next/server';
import { Types } from 'mongoose';

import { connectToDatabase } from '@/lib/mongodb';
import { findOwnedDbProblem, listDbSubmissions } from '@/lib/dbReviewSubmissions';
import { requireAuth, AuthError } from '@/lib/auth';

export const runtime = 'nodejs';

/** The owner's ranked list of queries. A company does not learn who wrote one until it shortlists them. */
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
    const problem = await findOwnedDbProblem(session, problemId);
    if (!problem) {
      return NextResponse.json({ success: false, error: 'Database problem not found.' }, { status: 404 });
    }
    return NextResponse.json({ success: true, ...await listDbSubmissions(problem, session.role) });
  } catch (error) {
    console.error('Error fetching DB submissions for problem:', error);
    return NextResponse.json({ success: false, error: 'Failed to fetch DB submissions.' }, { status: 500 });
  }
}
