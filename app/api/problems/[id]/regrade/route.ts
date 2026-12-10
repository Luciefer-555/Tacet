import { NextResponse } from 'next/server';
import { Types } from 'mongoose';

import { connectToDatabase } from '@/lib/mongodb';
import { requireAuth, AuthError } from '@/lib/auth';
import { findOwnedChallenge, regradeStaleSubmissions } from '@/lib/challengeEditing';

/**
 * POST: re-grade this challenge's stale submissions (graded against older tests) for
 * about 15 seconds, then report how many remain. The owner's page calls it until
 * remaining is 0. Owner-scoped; others get a 404.
 */
export async function POST(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  let session;
  try {
    session = await requireAuth(['hiring_manager', 'mentor']);
  } catch (err) {
    if (err instanceof AuthError) return err;
    throw err;
  }

  const { id } = await context.params;
  if (!Types.ObjectId.isValid(id)) {
    return NextResponse.json({ success: false, error: 'Invalid problem ID format.' }, { status: 400 });
  }

  try {
    await connectToDatabase();
    const problem = await findOwnedChallenge(session, id);
    if (!problem) {
      return NextResponse.json({ success: false, error: 'Problem not found.' }, { status: 404 });
    }
    const result = await regradeStaleSubmissions(problem, { userId: session.userId, role: session.role });
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    console.error('Error re-grading submissions:', error);
    return NextResponse.json({ success: false, error: 'Re-grading failed. Try again.' }, { status: 500 });
  }
}
