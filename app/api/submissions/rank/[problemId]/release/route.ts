import { NextResponse } from 'next/server';
import { Types } from 'mongoose';

import { connectToDatabase } from '@/lib/mongodb';
import { requireAuth, AuthError } from '@/lib/auth';
import { findOwnedProblem } from '@/lib/reviewSubmissions';
import { releaseResults } from '@/lib/rankSweep';

export const runtime = 'nodejs';

const notFound = () => NextResponse.json({ success: false, error: 'Problem not found.' }, { status: 404 });

/**
 * Release a challenge's ranked results to its students (D-53). One click.
 *
 * Server-side role and ownership check: the owning mentor or hiring manager
 * only, through findOwnedProblem (lib/scope ownedProblemFilter). Anyone else,
 * a student included, gets the same 404 as for a challenge that does not
 * exist. The release is written once with an ApprovalAudit record; a second
 * click changes nothing and answers 200 with alreadyReleased.
 */
export async function POST(
  _request: Request,
  context: { params: Promise<{ problemId: string }> },
) {
  let session;
  try {
    session = await requireAuth(['hiring_manager', 'mentor']);
  } catch (error) {
    if (error instanceof AuthError) return error;
    throw error;
  }

  const { problemId } = await context.params;
  if (!Types.ObjectId.isValid(problemId)) {
    return NextResponse.json({ success: false, error: 'Invalid problemId format.' }, { status: 400 });
  }

  try {
    await connectToDatabase();
    const problem = await findOwnedProblem(session, problemId);
    if (!problem) return notFound();

    const outcome = await releaseResults((problem as { _id: unknown })._id, { userId: session.userId });
    switch (outcome.status) {
      case 'released':
        return NextResponse.json({ success: true, released: true, alreadyReleased: false, releasedAt: outcome.releasedAt });
      case 'already_released':
        return NextResponse.json({ success: true, released: true, alreadyReleased: true, releasedAt: outcome.releasedAt });
      case 'ranking_running':
        return NextResponse.json(
          { success: false, error: 'Ranking is still running. Release once it finishes.' },
          { status: 409 },
        );
      case 'judge_failed':
        return NextResponse.json(
          {
            success: false,
            error: `The AI judge could not score ${outcome.count} submission(s). Retry ranking for them before you release results.`,
          },
          { status: 409 },
        );
      case 'ranking_failed':
        return NextResponse.json(
          {
            success: false,
            error: `Ranking could not be completed for ${outcome.count} submission(s). Retry ranking before you release results.`,
          },
          { status: 409 },
        );
      case 'nothing_to_release':
        return NextResponse.json(
          { success: false, error: 'Nothing has been ranked yet, so there is nothing to release.' },
          { status: 409 },
        );
      case 'not_found':
        return notFound();
    }
  } catch {
    console.error('Releasing ranked results failed.');
    return NextResponse.json({ success: false, error: 'Could not release the results. Try again.' }, { status: 500 });
  }
}
