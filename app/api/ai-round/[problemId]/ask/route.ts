import { NextResponse } from 'next/server';
import { z } from 'zod';

import { AuthError, requireAuth } from '@/lib/auth';
import { readJson } from '@/lib/http';
import { connectToDatabase } from '@/lib/mongodb';
import { allowAssistantAttempt } from '@/lib/recoveryRateLimit';
import { askAssistant, latestStudentCode } from '@/lib/aiRoundStore';
import { aiRoundActive, ASSISTANT_CODE_MAX_CHARS, ASSISTANT_PROMPT_MAX_CHARS } from '@/lib/aiRound';
import { problemForStudent } from '@/lib/explainStore';

/**
 * Ask the assistant (spec 4). Available in stage 2 only, and that is decided
 * from the stage stored for this student — not from anything the client sends,
 * and not from the UI. In stage 1 or stage 3 this route refuses.
 *
 * Every accepted exchange is logged for the challenge owner. A failed call logs
 * nothing: the student is told the assistant is unavailable.
 */
const askSchema = z.object({
  prompt: z.string().trim().min(1).max(ASSISTANT_PROMPT_MAX_CHARS),
  code: z.string().max(ASSISTANT_CODE_MAX_CHARS).optional(),
  language: z.string().max(32).optional(),
}).strict();

export async function POST(req: Request, context: { params: Promise<{ problemId: string }> }) {
  let session;
  try {
    session = await requireAuth(['student']);
  } catch (err) {
    if (err instanceof AuthError) return err;
    throw err;
  }

  const { problemId } = await context.params;
  const payload = await readJson(req, 32 * 1024);
  if (payload instanceof Response) return payload;
  const parsed = askSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: parsed.error.issues[0]?.message ?? 'Invalid question.' },
      { status: 400 },
    );
  }

  try {
    await connectToDatabase();

    // Every question is a paid call to an outside service, so it has a ceiling
    // of its own on top of the per-round cap.
    if (!await allowAssistantAttempt(session.userId, req)) {
      return NextResponse.json(
        { success: false, code: 'ASSISTANT_RATE_LIMITED', error: 'Too many questions in a row. Wait a few seconds.' },
        { status: 429, headers: { 'Retry-After': '10' } },
      );
    }

    const problem = await problemForStudent(problemId, session);
    if (!problem || !aiRoundActive(problem)) return NextResponse.json({ success: false, error: 'Problem not found.' }, { status: 404 });

    // Their own code: what they sent from the editor, else their last submission.
    const stored = parsed.data.code === undefined ? await latestStudentCode(problem._id, session.userId) : null;
    const code = parsed.data.code ?? stored?.code ?? '';
    const language = parsed.data.language ?? stored?.language ?? '';

    const outcome = await askAssistant(problem, session.userId, parsed.data.prompt, { code, language });
    if (!outcome.ok) {
      const status = outcome.refusal.code === 'ASSISTANT_UNAVAILABLE' ? 503 : 409;
      return NextResponse.json(
        { success: false, code: outcome.refusal.code, error: outcome.refusal.error },
        { status },
      );
    }

    return NextResponse.json({ success: true, response: outcome.response, round: outcome.round });
  } catch (error) {
    console.error('Error asking the assistant:', error);
    return NextResponse.json({ success: false, error: 'Failed to ask the assistant.' }, { status: 500 });
  }
}
