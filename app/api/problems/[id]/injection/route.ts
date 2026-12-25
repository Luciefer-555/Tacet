import { NextResponse } from 'next/server';

import { AuthError, requireAuth } from '@/lib/auth';
import { connectToDatabase } from '@/lib/mongodb';
import { loadOwnerInjectionRows } from '@/lib/injectionStore';
import { findOwnedProblem } from '@/lib/reviewSubmissions';

/**
 * The attack phase's record for one challenge, for its owner (spec 5): who got
 * the marker out, on which attempt, and everything they tried. Owner-only
 * through lib/scope ownedProblemFilter, with the generic 404 for everyone else.
 * A company reads a label for each candidate until it shortlists them. This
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
    return NextResponse.json({ success: true, rows: await loadOwnerInjectionRows(problem, session.role) });
  } catch (error) {
    console.error('Error reading the injection attempts:', error);
    return NextResponse.json({ success: false, error: 'Failed to load the attempts.' }, { status: 500 });
  }
}
