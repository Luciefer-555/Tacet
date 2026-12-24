import { NextResponse } from 'next/server';

import { AuthError, requireAuth } from '@/lib/auth';
import { readJson } from '@/lib/http';
import { integrityEventSchema } from '@/lib/integritySignals';
import { loggableProblem, recordIntegrityEvent } from '@/lib/integrityStore';
import { connectToDatabase } from '@/lib/mongodb';
import { allowIntegrityEvent } from '@/lib/recoveryRateLimit';

/**
 * Record one integrity signal from the editor: a paste, a large paste or
 * leaving the page. The body is the event type and nothing else; whose it is
 * comes from the session and when it happened from the server's clock.
 *
 * The editor does not wait for this and ignores its answer, so no reply here
 * can hold a student up. Nothing that grades or ranks reads what it stores.
 */
export async function POST(req: Request, context: { params: Promise<{ problemId: string }> }) {
  let session;
  try {
    session = await requireAuth(['student']);
  } catch (err) {
    if (err instanceof AuthError) return err;
    throw err;
  }

  const { problemId } = await context.params;
  const payload = await readJson(req, 1024);
  if (payload instanceof Response) return payload;
  const parsed = integrityEventSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: 'Unknown event.' }, { status: 400 });
  }

  try {
    await connectToDatabase();
    if (!await allowIntegrityEvent(session.userId)) {
      return NextResponse.json({ success: false, error: 'Too many events.' }, { status: 429 });
    }
    const problem = await loggableProblem(problemId, { ...session, role: 'student' });
    if (!problem) return NextResponse.json({ success: false, error: 'Problem not found.' }, { status: 404 });
    // Reading a challenge after it closed is not part of the attempt.
    if (problem.open) await recordIntegrityEvent(problem._id, session.userId, parsed.data.type);
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error recording an integrity event:', error);
    return NextResponse.json({ success: false, error: 'Failed to record the event.' }, { status: 500 });
  }
}
