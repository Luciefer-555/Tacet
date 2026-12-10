import { NextResponse } from 'next/server';
import { z } from 'zod';

import { AuthError, requireAuth } from '@/lib/auth';
import { readJson } from '@/lib/http';
import { connectToDatabase } from '@/lib/mongodb';
import { pacmanEnabled, voiceEnabled } from '@/lib/pacman/config';
import { consentRefusal, consentSatisfied } from '@/lib/pacman/consent';
import { currentConsent } from '@/lib/pacmanConsentStore';
import { GHOST_IDS } from '@/lib/pacman/roles';
import { speakGhostLine, PacmanTtsBudgetError, PacmanTurnNotFoundError } from '@/lib/pacmanVoiceStore';
import { VoiceRateLimitedError, VoiceUnavailableError } from '@/lib/pacman/elevenlabs';

/**
 * A ghost's line, spoken.
 *
 * The candidate asks for audio of a line that is already in their own
 * transcript; they never supply the text. That is the point — if the body
 * carried text, this route would be a text-to-speech service anyone with an
 * account could use at our expense, and a way to put arbitrary words in a
 * ghost's mouth.
 */
const speakSchema = z.object({
  turnIndex: z.number().int().min(0).max(200),
}).strict();

export async function POST(req: Request) {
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
  const payload = await readJson(req, 4 * 1024);
  if (payload instanceof Response) return payload;
  const parsed = speakSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: parsed.error.issues[0]?.message ?? 'Invalid request.' },
      { status: 400 },
    );
  }

  // Checked after the body is parsed, not before: every POST route in this
  // repository answers malformed JSON with a 400, and a route that reported its
  // own state first would answer a broken request with a 409 instead. Voice off
  // is not an error anyway — the round works in text — so the client is told
  // plainly rather than left to guess from a failure.
  if (!voiceEnabled(process.env)) {
    return NextResponse.json(
      { success: false, code: 'PACMAN_VOICE_OFF', error: 'Voice is not switched on. The round works in text.' },
      { status: 409 },
    );
  }

  await connectToDatabase();
  const consent = await currentConsent(session.userId);
  if (!consentSatisfied(consent, { voice: true })) {
    const refusal = consentRefusal();
    return NextResponse.json({ success: false, code: refusal.code, error: refusal.message }, { status: refusal.status });
  }

  try {
    const { audio, ghostId } = await speakGhostLine(session.userId, parsed.data.turnIndex);
    return new NextResponse(audio, {
      status: 200,
      headers: {
        'Content-Type': 'audio/mpeg',
        'Cache-Control': 'no-store',
        // Which ghost, so the client can show who is speaking without having to
        // trust its own copy of the turn list.
        'X-Pacman-Ghost': GHOST_IDS.includes(ghostId) ? ghostId : 'unknown',
      },
    });
  } catch (err) {
    if (err instanceof PacmanTurnNotFoundError) {
      // A missing line is a 404, not a 409: nothing has been spent, and a
      // client one turn behind should retry rather than give up.
      return NextResponse.json({ success: false, code: err.code, error: err.message }, { status: 404 });
    }
    if (err instanceof PacmanTtsBudgetError) {
      return NextResponse.json({ success: false, code: err.code, error: err.message }, { status: 409 });
    }
    if (err instanceof VoiceRateLimitedError) {
      return NextResponse.json(
        { success: false, code: err.code, error: err.message },
        { status: 429, headers: { 'Retry-After': String(Math.ceil(err.retryAfterMs / 1000)) } },
      );
    }
    if (err instanceof VoiceUnavailableError) {
      return NextResponse.json({ success: false, code: err.code, error: err.message }, { status: 503 });
    }
    throw err;
  }
}
