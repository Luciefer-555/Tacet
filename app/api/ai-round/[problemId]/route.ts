import { NextResponse } from 'next/server';

import { AuthError, requireAuth } from '@/lib/auth';
import { connectToDatabase } from '@/lib/mongodb';
import { openStudentAiRound } from '@/lib/aiRoundStore';
import { aiRoundActive } from '@/lib/aiRound';
import { problemForStudent } from '@/lib/explainStore';

/**
 * The student's own AI-assisted round (spec 4): which stage they are in and
 * their own prompt log. Access is re-checked on every request, and a challenge
 * this student cannot reach is the generic 404.
 */
export async function GET(_req: Request, context: { params: Promise<{ problemId: string }> }) {
  let session;
  try {
    session = await requireAuth(['student']);
  } catch (err) {
    if (err instanceof AuthError) return err;
    throw err;
  }

  const { problemId } = await context.params;
  try {
    await connectToDatabase();
    const problem = await problemForStudent(problemId, session);
    if (!problem || !aiRoundActive(problem)) return NextResponse.json({ success: false, error: 'Problem not found.' }, { status: 404 });
    return NextResponse.json({ success: true, round: await openStudentAiRound(problem._id, session.userId) });
  } catch (error) {
    console.error('Error opening an AI round:', error);
    return NextResponse.json({ success: false, error: 'Failed to open the round.' }, { status: 500 });
  }
}
