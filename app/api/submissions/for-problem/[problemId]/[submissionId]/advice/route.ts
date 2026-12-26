import { NextResponse } from 'next/server';

import { connectToDatabase } from '@/lib/mongodb';
import { requireAuth, AuthError } from '@/lib/auth';
import { adviseWrittenAnswer } from '@/lib/answerAdvice';
import { allowAuthoringAttempt } from '@/lib/recoveryRateLimit';

export const runtime = 'nodejs';

/**
 * POST: ask for an advisory note on one written answer, for the problem's owner
 * only (lib/scope). Takes no body. The note changes no score and no order.
 */
export async function POST(
  req: Request,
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
  try {
    await connectToDatabase();
    // A paid model call: the owner gets the same budget as for authoring runs.
    if (!await allowAuthoringAttempt(session.userId, req)) {
      return NextResponse.json({ success: false, error: 'Too many requests. Try again shortly.' }, { status: 429 });
    }
    const outcome = await adviseWrittenAnswer(session, problemId, submissionId);
    return NextResponse.json(outcome.body, { status: outcome.status });
  } catch (error) {
    console.error('Error writing an advisory note:', error instanceof Error ? error.name : 'unknown error');
    return NextResponse.json({ success: false, error: 'Failed to write the advisory note.' }, { status: 500 });
  }
}
