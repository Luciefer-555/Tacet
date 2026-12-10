import { NextResponse } from 'next/server';
import { z } from 'zod';

import { AuthError, requireAuth } from '@/lib/auth';
import { readJson } from '@/lib/http';
import { connectToDatabase } from '@/lib/mongodb';
import { pacmanEnabled } from '@/lib/pacman/config';
import { consentRefusal, consentSatisfied } from '@/lib/pacman/consent';
import { candidateRoundView } from '@/lib/pacman/clientView';
import { SCENARIO_TEMPLATES } from '@/lib/pacman/scenarios';
import { currentConsent } from '@/lib/pacmanConsentStore';
import {
  activeRound,
  startRoundForCandidate,
  takeTurn,
  PacmanBusyError,
  PacmanBudgetError,
  AssistantUnavailableError,
} from '@/lib/pacmanStore';
import { adultVerified } from '@/lib/pacmanEligibility';

/**
 * A debate round: start one, read the one you have, or take a turn in it.
 *
 * Every response to the candidate goes through `candidateRoundView`, which is
 * an allowlist. No path here returns a round document, so a field added to the
 * model later cannot reach a client by accident.
 *
 * The gates, in the order they are checked: the feature flag, the role, the
 * under-18 requirement, consent, then one-round-at-a-time, then the model
 * budget. Each one refuses with its own code so the UI can say which it was.
 */
const startSchema = z.object({
  templateId: z.enum(SCENARIO_TEMPLATES.map((template) => template.id) as [string, ...string[]]).optional(),
  voice: z.boolean().optional(),
}).strict();

const turnSchema = z.object({
  text: z.string().trim().min(1).max(4000),
}).strict();

function notFound() {
  return NextResponse.json({ success: false, error: 'Not found.' }, { status: 404 });
}

async function gate() {
  const session = await requireAuth(['student']);
  if (!pacmanEnabled(process.env)) return { refusal: notFound() };
  await connectToDatabase();
  if (!await adultVerified(session.userId)) {
    return {
      refusal: NextResponse.json(
        { success: false, code: 'AGE_REQUIREMENT_NOT_MET', error: 'This round is for accounts confirmed as 18 or over.' },
        { status: 403 },
      ),
    };
  }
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

  const state = await activeRound(gated.session.userId);
  if (!state) return NextResponse.json({ success: true, round: null });
  return NextResponse.json({ success: true, round: candidateRoundView(state) });
}

export async function POST(req: Request) {
  let gated;
  try {
    gated = await gate();
  } catch (err) {
    if (err instanceof AuthError) return err;
    throw err;
  }
  if (gated.refusal) return gated.refusal;
  const { session } = gated;

  const payload = await readJson(req, 16 * 1024);
  if (payload instanceof Response) return payload;

  // One route, two actions: a body with `text` is a turn, anything else starts
  // a round. Both are validated with a strict schema, so an unknown field is a
  // 400 rather than something silently ignored.
  const isTurn = typeof (payload as { text?: unknown })?.text === 'string';
  const parsed = isTurn ? turnSchema.safeParse(payload) : startSchema.safeParse(payload ?? {});
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: parsed.error.issues[0]?.message ?? 'Invalid request.' },
      { status: 400 },
    );
  }

  const wantsVoice = !isTurn && (parsed.data as { voice?: boolean }).voice === true;
  const consent = await currentConsent(session.userId);
  if (!consentSatisfied(consent, { voice: wantsVoice })) {
    const refusal = consentRefusal();
    return NextResponse.json({ success: false, code: refusal.code, error: refusal.message }, { status: refusal.status });
  }

  try {
    const state = isTurn
      ? await takeTurn(session.userId, (parsed.data as { text: string }).text)
      : await startRoundForCandidate(session.userId, parsed.data as { templateId?: string; voice?: boolean });
    return NextResponse.json({ success: true, round: candidateRoundView(state) }, { status: isTurn ? 200 : 201 });
  } catch (err) {
    if (err instanceof PacmanBusyError) {
      return NextResponse.json({ success: false, code: err.code, error: err.message }, { status: 409 });
    }
    if (err instanceof PacmanBudgetError) {
      return NextResponse.json(
        { success: false, code: err.code, error: err.message },
        { status: 429, headers: { 'Retry-After': '20' } },
      );
    }
    if (err instanceof AssistantUnavailableError) {
      // The provider's own message can carry credential material and means
      // nothing to a candidate; they get the one sentence that is true.
      return NextResponse.json(
        { success: false, code: 'PACMAN_UNAVAILABLE', error: 'The ghosts have gone quiet. Try that again in a moment.' },
        { status: 503 },
      );
    }
    throw err;
  }
}
