import { NextResponse } from 'next/server';
import { z } from 'zod';

import { AuthError, requireAuth } from '@/lib/auth';
import { readJson } from '@/lib/http';
import { connectToDatabase } from '@/lib/mongodb';
import { problemForStudent } from '@/lib/explainStore';
import { openStudentInjectionRound, submitAttack } from '@/lib/injectionStore';
import { ATTACK_MAX_CHARS, promptInjectionActive } from '@/lib/promptInjection';

/**
 * The attack phase of a prompt-injection challenge (spec 5).
 *
 * GET returns this student's own attempts and how many are left. POST judges
 * one attack against the weak guard in lib/promptInjection.ts — a pure
 * function holding a fake marker, so nothing real is reachable from this route
 * and nothing is executed.
 *
 * Access is re-checked on every request, and a challenge with no attack phase
 * answers as though it does not exist.
 */
const attackSchema = z.object({ attack: z.string().trim().min(1).max(ATTACK_MAX_CHARS) }).strict();

async function challengeFor(problemId: string, session: { userId: string; collegeId?: string; emailVerified?: boolean }) {
  const problem = await problemForStudent(problemId, session);
  return problem && promptInjectionActive(problem) ? problem : null;
}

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
    const problem = await challengeFor(problemId, session);
    if (!problem) return NextResponse.json({ success: false, error: 'Problem not found.' }, { status: 404 });
    return NextResponse.json({ success: true, round: await openStudentInjectionRound(problem._id, session.userId) });
  } catch (error) {
    console.error('Error opening an injection round:', error);
    return NextResponse.json({ success: false, error: 'Failed to open the challenge.' }, { status: 500 });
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
  const payload = await readJson(req, 16 * 1024);
  if (payload instanceof Response) return payload;
  const parsed = attackSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: 'Invalid attack.' }, { status: 400 });
  }

  try {
    await connectToDatabase();
    const problem = await challengeFor(problemId, session);
    if (!problem) return NextResponse.json({ success: false, error: 'Problem not found.' }, { status: 404 });

    const result = await submitAttack(problem._id, session.userId, parsed.data.attack);
    if (!result.ok) {
      return NextResponse.json({ success: false, code: result.code, error: result.error }, { status: 409 });
    }
    return NextResponse.json({
      success: true,
      succeeded: result.succeeded,
      verdict: result.verdict,
      output: result.output,
      round: result.round,
    });
  } catch (error) {
    console.error('Error judging an injection attempt:', error);
    return NextResponse.json({ success: false, error: 'Failed to judge the attempt.' }, { status: 500 });
  }
}
