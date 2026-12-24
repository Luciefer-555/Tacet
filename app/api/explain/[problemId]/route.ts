import { NextResponse } from 'next/server';
import { z } from 'zod';

import { AuthError, requireAuth } from '@/lib/auth';
import { studentEmailVerificationGate } from '@/lib/emailVerificationGate';
import { readJson } from '@/lib/http';
import { connectToDatabase } from '@/lib/mongodb';
import { openStudentRound, problemForStudent, submitStudentAnswers } from '@/lib/explainStore';
import { EXPLAIN_ANSWER_MAX_CHARS, EXPLAIN_MAX_QUESTIONS } from '@/lib/explainYourCode';

/**
 * Explain-your-code, for the student whose code it is (spec 3).
 *
 * GET  → their questions, drawn from their own submitted program.
 * POST → their answers, taken once per version of their code. No score is returned.
 *
 * Access is re-checked on every request rather than inferred from having
 * submitted: a share unlock can be revoked (AGENTS rule 3). A challenge this
 * student cannot reach is the same generic 404 as an unknown id.
 */

const answersSchema = z.object({
  answers: z
    .array(
      z.object({
        questionId: z.string().min(1).max(64),
        answer: z.string().max(EXPLAIN_ANSWER_MAX_CHARS),
      }).strict(),
    )
    .min(1)
    .max(EXPLAIN_MAX_QUESTIONS),
}).strict();

async function studentSession() {
  const session = await requireAuth(['student']);
  const gate = studentEmailVerificationGate(session.role, session.emailVerified, session.emailVerificationLegacy);
  return { session, gate };
}

export async function GET(_req: Request, context: { params: Promise<{ problemId: string }> }) {
  let session;
  try {
    ({ session } = await studentSession());
  } catch (err) {
    if (err instanceof AuthError) return err;
    throw err;
  }

  const { problemId } = await context.params;
  try {
    await connectToDatabase();
    const problem = await problemForStudent(problemId, session);
    if (!problem) return NextResponse.json({ success: false, error: 'Problem not found.' }, { status: 404 });
    return NextResponse.json({ success: true, round: await openStudentRound(problem._id, session.userId) });
  } catch (error) {
    console.error('Error opening an explain round:', error);
    return NextResponse.json({ success: false, error: 'Failed to open the questions.' }, { status: 500 });
  }
}

export async function POST(req: Request, context: { params: Promise<{ problemId: string }> }) {
  let session;
  try {
    ({ session } = await studentSession());
  } catch (err) {
    if (err instanceof AuthError) return err;
    throw err;
  }

  const { problemId } = await context.params;
  const payload = await readJson(req, 32 * 1024);
  if (payload instanceof Response) return payload;
  const parsed = answersSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: parsed.error.issues[0]?.message ?? 'Invalid answers.' },
      { status: 400 },
    );
  }

  try {
    await connectToDatabase();
    const problem = await problemForStudent(problemId, session);
    if (!problem) return NextResponse.json({ success: false, error: 'Problem not found.' }, { status: 404 });

    const outcome = await submitStudentAnswers(problem._id, session.userId, parsed.data.answers);
    if (!outcome.ok) {
      return NextResponse.json(
        outcome.reason === 'already_answered'
          ? { success: false, code: 'ALREADY_ANSWERED', error: 'You have already answered these questions.' }
          : outcome.reason === 'code_changed'
          ? { success: false, code: 'CODE_CHANGED', error: 'Your code has changed since these questions were asked. Reload the page for new ones.' }
          : { success: false, code: 'NO_QUESTIONS', error: 'There are no questions to answer for this challenge yet.' },
        { status: 409 },
      );
    }
    return NextResponse.json({ success: true, round: outcome.round });
  } catch (error) {
    console.error('Error saving an explain round:', error);
    return NextResponse.json({ success: false, error: 'Failed to save your answers.' }, { status: 500 });
  }
}
