import { NextResponse } from 'next/server';

import { AuthError, requireAuth } from '@/lib/auth';
import { connectToDatabase } from '@/lib/mongodb';
import { pacmanEnabled, voiceEnabled } from '@/lib/pacman/config';
import { CONSENT_VERSION, PACMAN_PROVIDERS, consentItems } from '@/lib/pacman/consent';
import { currentConsent, recordConsent } from '@/lib/pacmanConsentStore';
import { readJson } from '@/lib/http';
import { z } from 'zod';

/**
 * The consent screen, and the record of an answer to it.
 *
 * Behind the feature flag like everything else in this feature: with the flag
 * off the route is a 404, so a flag that is off cannot be probed for what is
 * coming.
 */
const consentSchema = z.object({
  model_processing: z.boolean(),
  voice_processing: z.boolean().optional(),
  recording: z.boolean().optional(),
}).strict();

function notFound() {
  return NextResponse.json({ success: false, error: 'Not found.' }, { status: 404 });
}

export async function GET() {
  let session;
  try {
    session = await requireAuth(['student']);
  } catch (err) {
    if (err instanceof AuthError) return err;
    throw err;
  }
  if (!pacmanEnabled(process.env)) return notFound();

  await connectToDatabase();
  const given = await currentConsent(session.userId);
  return NextResponse.json({
    success: true,
    version: CONSENT_VERSION,
    providers: PACMAN_PROVIDERS,
    items: consentItems(),
    given,
    // Whether voice can work at all on this deployment. A candidate who
    // consented to voice on an instance with no keys should be offered a text
    // round and nothing else - an offer that fails is worse than no offer.
    // This is a boolean about configuration; no variable name and no value.
    voiceConfigured: voiceEnabled(process.env),
  });
}

export async function POST(req: Request) {
  let session;
  try {
    session = await requireAuth(['student']);
  } catch (err) {
    if (err instanceof AuthError) return err;
    throw err;
  }
  if (!pacmanEnabled(process.env)) return notFound();

  const payload = await readJson(req, 8 * 1024);
  if (payload instanceof Response) return payload;
  const parsed = consentSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: parsed.error.issues[0]?.message ?? 'Invalid consent.' },
      { status: 400 },
    );
  }

  await connectToDatabase();
  const record = await recordConsent(session.userId, parsed.data);
  return NextResponse.json({ success: true, given: record });
}
