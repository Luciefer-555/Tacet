import { NextResponse } from 'next/server';
import { Types } from 'mongoose';

import { connectToDatabase } from '@/lib/mongodb';
import { requireAuth, AuthError } from '@/lib/auth';
import { parseReviewPage } from '@/lib/reviewPaging';
import { findOwnedProblem, listProblemSubmissions } from '@/lib/reviewSubmissions';
import { rankingOverview } from '@/lib/rankSweep';

/** GET ?page=&pageSize=: one page of the owner's ranked submission list (row fields only). */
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
  if (!Types.ObjectId.isValid(problemId)) {
    return NextResponse.json({ success: false, error: 'Invalid problemId format.' }, { status: 400 });
  }
  const paging = parseReviewPage(new URL(req.url).searchParams);
  if (!paging) {
    return NextResponse.json({ success: false, error: 'page must be 1 or more and pageSize from 1 to 100.' }, { status: 400 });
  }

  try {
    await connectToDatabase();
    const problem = await findOwnedProblem(session, problemId);
    if (!problem) {
      return NextResponse.json({ success: false, error: 'Problem not found.' }, { status: 404 });
    }
    // The ranking state (running, failed with a retry, ranked) and whether the
    // results are still a draft travel with the list, so the page can say so.
    const [list, results] = await Promise.all([
      listProblemSubmissions(problem as any, paging.page, paging.pageSize, session.role),
      rankingOverview((problem as { _id: unknown })._id),
    ]);
    return NextResponse.json({ success: true, ...list, results });
  } catch (error) {
    console.error('Error fetching submissions for problem:', error);
    return NextResponse.json({ success: false, error: 'Failed to fetch submissions.' }, { status: 500 });
  }
}
