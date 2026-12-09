import { NextResponse } from 'next/server';
import { z } from 'zod';

import { AuthError, requireAuth } from '@/lib/auth';
import { readJson } from '@/lib/http';
import { connectToDatabase } from '@/lib/mongodb';
import { advanceStudentStage } from '@/lib/aiRoundStore';
import { aiRoundActive } from '@/lib/aiRound';
import { problemForStudent } from '@/lib/explainStore';

/**
 * Move to the next stage of the AI-assisted round (spec 4). Forward only: the
 * server refuses a move back to stage 2 once stage 3 has started, which is what
 * makes "the assistant is off" a rule rather than a setting.
 */
const stageSchema = z.object({ stage: z.number().int().min(1).max(3) }).strict();

export async function POST(req: Request, context: { params: Promise<{ problemId: string }> }) {
  let session;
  try {
    session = await requireAuth(['student']);
  } catch (err) {
    if (err instanceof AuthError) return err;
    throw err;
  }

  const { problemId } = await context.params;
  const payload = await readJson(req, 4 * 1024);
  if (payload instanceof Response) return payload;
  const parsed = stageSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: 'Invalid stage.' }, { status: 400 });
  }

  try {
    await connectToDatabase();
    const problem = await problemForStudent(problemId, session);
    if (!problem || !aiRoundActive(problem)) return NextResponse.json({ success: false, error: 'Problem not found.' }, { status: 404 });

    const outcome = await advanceStudentStage(problem._id, session.userId, parsed.data.stage);
    if (!outcome.ok) {
      return NextResponse.json({ success: false, code: 'STAGE_NOT_ALLOWED', error: outcome.reason }, { status: 409 });
    }
    return NextResponse.json({ success: true, round: outcome.round });
  } catch (error) {
    console.error('Error changing AI round stage:', error);
    return NextResponse.json({ success: false, error: 'Failed to change the stage.' }, { status: 500 });
  }
}
