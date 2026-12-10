import { NextResponse } from 'next/server';
import { z } from 'zod';

import { AuthError, requireAuth } from '@/lib/auth';
import { readJson } from '@/lib/http';
import { connectToDatabase } from '@/lib/mongodb';
import { problemForStudent } from '@/lib/explainStore';
import { hintViewFor, takeHint } from '@/lib/hintStore';
import { MAX_HINT_TIERS } from '@/lib/hints';

/**
 * The hint bulb (spec 6). GET returns what this student may see; POST takes one
 * tier and records it.
 *
 * Practice only, timed, and in order — all decided from the stored problem and
 * the stored round in lib/hints.ts, so asking for tier 3 ten seconds in is
 * refused rather than obeyed. A problem with no bulb answers 409 with the
 * reason, which the panel uses to show nothing at all.
 */
const takeSchema = z.object({ tier: z.number().int().min(1).max(MAX_HINT_TIERS) }).strict();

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

    const outcome = await hintViewFor(problem, session.userId);
    if (!outcome.ok) {
      return NextResponse.json({ success: false, code: outcome.code, error: outcome.error }, { status: 409 });
    }
    return NextResponse.json({ success: true, hints: outcome.view });
  } catch (error) {
    console.error('Error reading hints:', error);
    return NextResponse.json({ success: false, error: 'Failed to load the hints.' }, { status: 500 });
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
  const payload = await readJson(req, 4 * 1024);
  if (payload instanceof Response) return payload;
  const parsed = takeSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: 'Invalid hint.' }, { status: 400 });
  }

  try {
    await connectToDatabase();
    const problem = await problemForStudent(problemId, session);
    if (!problem) return NextResponse.json({ success: false, error: 'Problem not found.' }, { status: 404 });

    const outcome = await takeHint(problem, session.userId, parsed.data.tier);
    if (!outcome.ok) {
      return NextResponse.json({ success: false, code: outcome.code, error: outcome.error }, { status: 409 });
    }
    return NextResponse.json({ success: true, hints: outcome.view });
  } catch (error) {
    console.error('Error taking a hint:', error);
    return NextResponse.json({ success: false, error: 'Failed to take the hint.' }, { status: 500 });
  }
}
