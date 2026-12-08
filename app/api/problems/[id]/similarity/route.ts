import { NextResponse } from 'next/server';

import { AuthError, requireAuth } from '@/lib/auth';
import { connectToDatabase } from '@/lib/mongodb';
import { findOwnedProblem } from '@/lib/reviewSubmissions';
import { loadSideBySide, loadSimilarityReport } from '@/lib/similarityStore';

/**
 * Similarity flagging for one challenge (spec 2), for its owner only.
 *
 * GET                      → every pair of students worth reading side by side.
 * GET ?pair=<idA>,<idB>    → those two programs, to read.
 *
 * A non-owner, or an id that is not a challenge this reviewer owns, gets the
 * same generic 404 as an unknown id. This route never writes: a similarity
 * score is a reason for a mentor to look, never a rejection.
 */
export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  let session;
  try {
    session = await requireAuth(['mentor', 'hiring_manager']);
  } catch (err) {
    if (err instanceof AuthError) return err;
    throw err;
  }

  const { id } = await context.params;
  const notFound = NextResponse.json({ success: false, error: 'Problem not found.' }, { status: 404 });

  try {
    await connectToDatabase();
    const problem = await findOwnedProblem(session, id);
    if (!problem) return notFound;

    const pair = new URL(req.url).searchParams.get('pair');
    if (pair !== null) {
      const sideBySide = await loadSideBySide(problem, pair.split(',').map((part) => part.trim()));
      if (!sideBySide) return notFound;
      return NextResponse.json({ success: true, ...sideBySide });
    }

    return NextResponse.json({ success: true, ...(await loadSimilarityReport(problem)) });
  } catch (error) {
    console.error('Error comparing submissions:', error);
    return NextResponse.json({ success: false, error: 'Failed to compare submissions.' }, { status: 500 });
  }
}
