import { NextResponse } from 'next/server';

import { AuthError, requireAuth } from '@/lib/auth';
import { connectToDatabase } from '@/lib/mongodb';
import { pacmanEnabled } from '@/lib/pacman/config';
import { candidateTranscriptView, transcriptForPrint } from '@/lib/pacman/transcript';
import { candidateJudgeView } from '@/lib/pacman/judgeViews';
import { latestTranscript } from '@/lib/pacmanTranscriptStore';
import { storedJudge } from '@/lib/pacmanJudgeStore';

/**
 * A candidate's own transcript, for reading and for printing.
 *
 * There is no identifier in this request. That is the whole access control: a
 * route with nothing to point at can point at nobody, so there is no ownership
 * check to get wrong. A company reads transcripts through the reviewer surface,
 * where the blind rules and the self-introduction scrub apply.
 */
export async function GET() {
  let session;
  try {
    session = await requireAuth(['student']);
  } catch (err) {
    if (err instanceof AuthError) return err;
    throw err;
  }
  if (!pacmanEnabled(process.env)) {
    return NextResponse.json({ success: false, error: 'Not found.' }, { status: 404 });
  }

  await connectToDatabase();
  const round = await latestTranscript(session.userId);
  if (!round) return NextResponse.json({ success: true, transcript: null });

  const judged = await storedJudge(session.userId);
  const band = judged ? candidateJudgeView(judged) : { band: null, scored: false };

  return NextResponse.json({
    success: true,
    transcript: candidateTranscriptView(round),
    printable: transcriptForPrint(round, { band: band.band, scored: band.scored }),
  });
}
