import { NextResponse } from 'next/server';

import { AuthError, requireAuth } from '@/lib/auth';
import { connectToDatabase } from '@/lib/mongodb';
import { pacmanEnabled } from '@/lib/pacman/config';
import { candidateJudgeView } from '@/lib/pacman/judgeViews';
import {
  judgeFinishedRound,
  storedJudge,
  JudgeNotReadyError,
  RoundNotEndedError,
} from '@/lib/pacmanJudgeStore';
import { AssistantUnavailableError } from '@/lib/nimClient';

/**
 * The notes on a finished round, for the candidate whose round it was.
 *
 * GET reads what is stored; POST scores the round if it has ended and nobody
 * else is already doing it. Separate verbs because scoring is a model call that
 * costs money and takes most of a minute, and a GET that quietly spends is a
 * GET nobody can cache or retry safely.
 *
 * `candidateJudgeView` is the only view this route can return: a band, never a
 * number. The owner view lives behind the admin surface, not here.
 */
function notFound() {
  return NextResponse.json({ success: false, error: 'Not found.' }, { status: 404 });
}

async function gate() {
  const session = await requireAuth(['student']);
  if (!pacmanEnabled(process.env)) return { refusal: notFound() };
  await connectToDatabase();
  return { session };
}

export async function GET() {
  let gated;
  try {
    gated = await gate();
  } catch (err) {
    if (err instanceof AuthError) return err;
    throw err;
  }
  if (gated.refusal) return gated.refusal;

  // Scoped to the caller: there is no parameter here to point at anyone else's
  // round, which is the simplest way to be sure nobody can.
  const result = await storedJudge(gated.session.userId);
  if (!result) return NextResponse.json({ success: true, judge: null });
  return NextResponse.json({ success: true, judge: candidateJudgeView(result) });
}

export async function POST() {
  let gated;
  try {
    gated = await gate();
  } catch (err) {
    if (err instanceof AuthError) return err;
    throw err;
  }
  if (gated.refusal) return gated.refusal;

  try {
    const result = await judgeFinishedRound(gated.session.userId);
    return NextResponse.json({ success: true, judge: candidateJudgeView(result) });
  } catch (err) {
    if (err instanceof RoundNotEndedError) {
      return NextResponse.json({ success: false, code: err.code, error: err.message }, { status: 409 });
    }
    if (err instanceof JudgeNotReadyError) {
      // Somebody else holds the claim. 202 with a retry hint, because the work
      // is genuinely under way and the candidate should come back, not retry
      // in a tight loop.
      return NextResponse.json(
        { success: false, code: err.code, error: err.message },
        { status: 202, headers: { 'Retry-After': '15' } },
      );
    }
    if (err instanceof AssistantUnavailableError) {
      return NextResponse.json(
        { success: false, code: 'PACMAN_JUDGE_UNAVAILABLE', error: 'The notes could not be written just now. Your round is saved.' },
        { status: 503 },
      );
    }
    throw err;
  }
}
