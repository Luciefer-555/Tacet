import { NextResponse } from 'next/server';
import { z } from 'zod';

import { AuthError, requireAuth } from '@/lib/auth';
import { answerQuiz, explainSolution, problemForStudent, readStudentQuiz, type QuizOutcome } from '@/lib/explainStore';
import { readJson } from '@/lib/http';
import { connectToDatabase } from '@/lib/mongodb';
import { EXPLANATION_MAX_CHARS, EXPLANATION_MIN_CHARS } from '@/lib/quiz/explanation';
import { MAX_QUIZ_QUESTIONS } from '@/lib/quiz/questions';
import { allowRunAttempt } from '@/lib/recoveryRateLimit';
import { variantOpenFailure } from '@/lib/variantInstanceStore';

export const runtime = 'nodejs';

/**
 * The quiz on a student's own submitted code, for that student only (D-69).
 *
 * GET                    → where they are, and their questions without the keys.
 * POST action "explain"  → their explanation; the server runs their code and builds the questions.
 * POST action "answer"   → their choices, taken once. The reply does not say what was right.
 *
 * Access is re-checked on every request rather than inferred from having
 * submitted: a share unlock can be revoked (AGENTS rule 3). A challenge this
 * student cannot reach is the same generic 404 as an unknown id.
 */

const codeHash = z.string().regex(/^[0-9a-f]{64}$/, 'Invalid code version.');

const bodySchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('explain'),
    codeHash,
    explanation: z.string().trim()
      .min(EXPLANATION_MIN_CHARS, `Write at least ${EXPLANATION_MIN_CHARS} characters.`)
      .max(EXPLANATION_MAX_CHARS, `Keep it under ${EXPLANATION_MAX_CHARS} characters.`),
  }).strict(),
  z.object({
    action: z.literal('answer'),
    codeHash,
    answers: z.array(z.object({ questionId: z.string().min(1).max(16), optionId: z.string().min(1).max(4) }).strict()).max(MAX_QUIZ_QUESTIONS),
  }).strict(),
]);

const REFUSALS: Record<Extract<QuizOutcome, { ok: false }>['reason'], { status: number; code: string; error: string }> = {
  not_open: { status: 409, code: 'QUIZ_NOT_OPEN', error: 'This opens after your submission has been graded and ranked.' },
  code_changed: { status: 409, code: 'CODE_CHANGED', error: 'Your code has changed since this page was opened. Reload the page.' },
  already_explained: { status: 409, code: 'ALREADY_EXPLAINED', error: 'You have already explained this version of your code.' },
  already_answered: { status: 409, code: 'ALREADY_ANSWERED', error: 'You have already answered these questions.' },
  invalid_answer: { status: 400, code: 'INVALID_ANSWER', error: 'One of these answers is not a choice in this quiz.' },
};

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
    if (!problem) return NextResponse.json({ success: false, error: 'Problem not found.' }, { status: 404 });
    return NextResponse.json({ success: true, quiz: await readStudentQuiz(problem, session.userId) });
  } catch (error) {
    console.error('Error opening a quiz:', error);
    return NextResponse.json({ success: false, error: 'Failed to open the quiz.' }, { status: 500 });
  }
}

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
  const parsed = bodySchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: parsed.error.issues[0]?.message ?? 'Invalid request.' }, { status: 400 });
  }
  const body = parsed.data;

  try {
    await connectToDatabase();
    // Explaining runs code, so it counts against the same limit as Run.
    if (body.action === 'explain' && !await allowRunAttempt(session.userId, req)) {
      return NextResponse.json({ success: false, error: 'Too many code executions. Try again shortly.' }, { status: 429 });
    }
    const problem = await problemForStudent(problemId, session);
    if (!problem) return NextResponse.json({ success: false, error: 'Problem not found.' }, { status: 404 });

    const outcome = body.action === 'explain'
      ? await explainSolution({ problem, student: session, codeHash: body.codeHash, explanation: body.explanation })
      : await answerQuiz({ problem, studentId: session.userId, codeHash: body.codeHash, answers: body.answers });
    if (!outcome.ok) {
      const { status, code, error } = REFUSALS[outcome.reason];
      return NextResponse.json({ success: false, code, error }, { status });
    }
    return NextResponse.json({ success: true, quiz: outcome.quiz });
  } catch (error) {
    // The runner was busy or down. Nothing was stored, so sending it again is safe.
    const failure = variantOpenFailure(error);
    if (failure) return NextResponse.json(failure.body, { status: failure.status, headers: failure.retryAfter ? { 'Retry-After': failure.retryAfter } : undefined });
    console.error('Error saving a quiz:', error);
    return NextResponse.json({ success: false, error: 'Failed to save. Nothing was stored; try again.' }, { status: 500 });
  }
}
