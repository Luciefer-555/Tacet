import { NextResponse } from 'next/server';

import { AuthError, requireAuth } from '@/lib/auth';
import { connectToDatabase } from '@/lib/mongodb';
import { loadOwnerExplainRows } from '@/lib/explainStore';
import { findOwnedProblem } from '@/lib/reviewSubmissions';

/**
 * Explain-your-code answers on one challenge, for its owner (spec 3).
 *
 * The reviewer reads the question and the student's own words; the automatic
 * score is only a hint about which to read first. Owner-only through
 * lib/scope ownedProblemFilter, with the generic 404 for everyone else. This
 * route never writes.
 */
export async function GET(_req: Request, context: { params: Promise<{ id: string }> }) {
  let session;
  try {
    session = await requireAuth(['mentor', 'hiring_manager']);
  } catch (err) {
    if (err instanceof AuthError) return err;
    throw err;
  }

  const { id } = await context.params;
  try {
    await connectToDatabase();
    const problem = await findOwnedProblem(session, id);
    if (!problem) return NextResponse.json({ success: false, error: 'Problem not found.' }, { status: 404 });
    return NextResponse.json({ success: true, rows: await loadOwnerExplainRows(problem) });
  } catch (error) {
    console.error('Error reading explain answers:', error);
    return NextResponse.json({ success: false, error: 'Failed to load the answers.' }, { status: 500 });
  }
}
