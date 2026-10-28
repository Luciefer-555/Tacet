import { NextResponse } from 'next/server';
import { AuthError, requireAuth } from '@/lib/auth';
import { allowNotesTranscription } from '@/lib/recoveryRateLimit';

export const runtime = 'nodejs';
const MAX_AUDIO_BYTES = 15 * 1024 * 1024;
const GNANI_STT_URL = 'https://api.vachana.ai/stt/v3';

export async function POST(request: Request) {
  try {
    const session = await requireAuth(['student']);
    if (session instanceof AuthError) return session;

    const apiKey = process.env.GNANI_API_KEY?.trim();
    if (!apiKey) {
      return NextResponse.json({ error: 'Voice notes are not configured yet. Add GNANI_API_KEY on the server.' }, { status: 503 });
    }

    if (!await allowNotesTranscription(session.userId, request)) {
      return NextResponse.json({ error: 'Too many dictation requests. Try again later.' }, { status: 429 });
    }

    const declaredLength = Number(request.headers.get('content-length'));
    if (Number.isFinite(declaredLength) && declaredLength > MAX_AUDIO_BYTES + 64 * 1024) {
      return NextResponse.json({ error: 'Recording is too large. Keep it under 30 seconds.' }, { status: 413 });
    }

    const data = await request.formData();
    const audio = data.get('audio');
    if (!(audio instanceof File) || audio.size === 0) {
      return NextResponse.json({ error: 'Choose a recording to transcribe.' }, { status: 400 });
    }
    if (audio.size > MAX_AUDIO_BYTES) {
      return NextResponse.json({ error: 'Recording is too large. Keep it under 30 seconds.' }, { status: 413 });
    }
    if (audio.type !== 'audio/wav') {
      return NextResponse.json({ error: 'Recording format is unsupported. Please try again.' }, { status: 400 });
    }

    const wav = await audio.arrayBuffer();
    if (wav.byteLength < 44) {
      return NextResponse.json({ error: 'Recording format is unsupported. Please try again.' }, { status: 400 });
    }
    const wavView = new DataView(wav);
    const wavSignature = new TextDecoder().decode(new Uint8Array(wav, 0, 12));
    const bytesPerSecond = wavView.getUint32(28, true);
    const dataBytes = wavView.getUint32(40, true);
    const durationSeconds = bytesPerSecond > 0 ? dataBytes / bytesPerSecond : Number.POSITIVE_INFINITY;
    if (!wavSignature.startsWith('RIFF') || wavSignature.slice(8, 12) !== 'WAVE' || dataBytes === 0 || durationSeconds > 30) {
      return NextResponse.json({ error: 'Recording must be a valid WAV clip up to 30 seconds.' }, { status: 400 });
    }

    const form = new FormData();
    form.append('audio_file', new Blob([wav], { type: 'audio/wav' }), 'note-dictation.wav');
    form.append('model', 'prisma-v3.0');
    form.append('language_code', 'indic-auto');
    form.append('format', 'transcribe');

    const upstream = await fetch(GNANI_STT_URL, {
      method: 'POST',
      headers: { 'X-API-Key-ID': apiKey },
      body: form,
      signal: AbortSignal.timeout(45_000),
      cache: 'no-store',
    });
    if (!upstream.ok) {
      return NextResponse.json({ error: 'Gnani could not transcribe this recording. Please try again.' }, { status: 502 });
    }

    const result: unknown = await upstream.json().catch(() => null);
    if (!result || typeof result !== 'object' || !('transcript' in result) || typeof result.transcript !== 'string') {
      return NextResponse.json({ error: 'Gnani returned an unreadable transcript. Please try again.' }, { status: 502 });
    }

    return NextResponse.json({ transcript: result.transcript });
  } catch (error) {
    if (error instanceof AuthError) return error;
    return NextResponse.json({ error: 'Voice transcription failed. Please try again.' }, { status: 502 });
  }
}
