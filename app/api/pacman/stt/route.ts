import { NextResponse } from 'next/server';

import { AuthError, requireAuth } from '@/lib/auth';
import { connectToDatabase } from '@/lib/mongodb';
import { pacmanEnabled, voiceEnabled } from '@/lib/pacman/config';
import { consentRefusal, consentSatisfied } from '@/lib/pacman/consent';
import { currentConsent } from '@/lib/pacmanConsentStore';
import { audioRefusal, MAX_AUDIO_BYTES } from '@/lib/pacman/sttLimits';
import { transcribeChunk, SttUnavailableError } from '@/lib/pacman/gnani';
import { allowPacmanModelCall } from '@/lib/recoveryRateLimit';

/**
 * One utterance, transcribed.
 *
 * An ordinary POST rather than a WebSocket relay. A route handler cannot
 * upgrade a connection, and a second process would be a deployment to maintain
 * for a feature that is behind a flag and off by default. The browser decides
 * locally when an utterance has ended, uploads the chunk, and gets text back.
 * Barge-in is decided in the browser too — a round trip to work out whether
 * somebody is talking is a round trip too slow to be worth making. A streaming
 * relay stays on the table for after the pilot.
 *
 * The audio is not stored. The consent screen says so, and that promise is the
 * one thing a candidate actually reads, so this route holds the bytes only as
 * long as the provider call takes.
 *
 * The transcript goes back to the browser and is not submitted as a turn. A
 * mis-heard sentence must be something the candidate can see and fix before it
 * becomes part of their record.
 */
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

  // Checked from the header before the body is buffered: a refusal that has
  // already read 50 MB into memory is not much of a refusal.
  const declared = Number(req.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > MAX_AUDIO_BYTES) {
    return NextResponse.json(
      { success: false, code: 'PACMAN_AUDIO_TOO_LARGE', error: 'That answer was too long to send.' },
      { status: 413 },
    );
  }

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

  const body = new Uint8Array(await req.arrayBuffer());
  const refusal = audioRefusal({ bytes: body.byteLength, contentType: req.headers.get('content-type') });
  if (refusal) {
    return NextResponse.json({ success: false, code: refusal.code, error: refusal.message }, { status: refusal.status });
  }

  // Transcription draws on the same reserved share as everything else here, so
  // a candidate holding the microphone open cannot starve the ranking queue.
  if (!await allowPacmanModelCall()) {
    return NextResponse.json(
      { success: false, code: 'PACMAN_BUDGET_REACHED', error: 'Too much at once. Try again in a moment.' },
      { status: 429, headers: { 'Retry-After': '20' } },
    );
  }

  const startedAt = Date.now();
  try {
    const text = await transcribeChunk(body, { contentType: req.headers.get('content-type') });
    return NextResponse.json({
      success: true,
      // Returned for the candidate to read and edit. It is untrusted input,
      // twice over: their words, through a provider's model.
      text,
      // So the client can show, and the pilot can measure, what this path costs.
      latencyMs: Date.now() - startedAt,
    });
  } catch (err) {
    if (err instanceof SttUnavailableError) {
      return NextResponse.json({ success: false, code: err.code, error: err.message }, { status: 503 });
    }
    throw err;
  }
}
