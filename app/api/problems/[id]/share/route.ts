import { NextResponse } from 'next/server';
import { z } from 'zod';
import { readJson } from '@/lib/http';
import { connectToDatabase } from '@/lib/mongodb';
import { requireAuth, AuthError } from '@/lib/auth';
import { ensureShareCode, findOwnedShareTarget, regenerateShareCode, revokeShareCode, setShareExpiry, shareInfo } from '@/lib/challengeSharing';

export const runtime = 'nodejs';
const MAX_SHARE_BODY_BYTES = 2 * 1024;
const unavailable = () => NextResponse.json({ success: false, code: 'PROBLEM_NOT_FOUND', error: 'Problem not found.' }, { status: 404 });
const generationFailed = () => NextResponse.json({ success: false, code: 'CODE_GENERATION_FAILED' }, { status: 503 });

/**
 * The three things a mentor can do to a share code. `expiresAt` is only read for
 * the expiry action: null or '' clears the expiry, and any other value has to be
 * a date in the future, since a code that expired the moment it was set would
 * lock a class out of a challenge with no sign of why.
 */
const shareActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('revoke') }),
  z.object({ action: z.literal('regenerate') }),
  z.object({
    action: z.literal('expiry'),
    // Both the refine and the union carry the message: the union's covers a
    // missing field or the wrong type, the refine's covers a date that parses but
    // is in the past. Without both, one of those comes back looking like an
    // unknown action instead of an expiry problem.
    expiresAt: z.union(
      [
        z.null(),
        z.literal(''),
        z.string().refine((value) => {
          const parsed = new Date(value);
          return Number.isFinite(parsed.getTime()) && parsed > new Date();
        }, 'INVALID_EXPIRY'),
      ],
      { message: 'INVALID_EXPIRY' },
    ),
  }),
]);

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  let session;
  try { session = await requireAuth(['mentor', 'hiring_manager']); } catch (err) { if (err instanceof AuthError) return err; throw err; }
  await connectToDatabase();
  const { id } = await context.params;
  const target = await findOwnedShareTarget(id, session);
  if (!target) return unavailable();
  const current = await ensureShareCode(target);
  if (!current) return generationFailed();
  return NextResponse.json({ success: true, ...shareInfo(current) });
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  let session;
  try { session = await requireAuth(['mentor', 'hiring_manager']); } catch (err) { if (err instanceof AuthError) return err; throw err; }
  const rawBody = await readJson(request, MAX_SHARE_BODY_BYTES); if (rawBody instanceof Response) return rawBody;
  await connectToDatabase();
  const { id } = await context.params;
  const target = await findOwnedShareTarget(id, session);
  if (!target) return unavailable();
  const parsed = shareActionSchema.safeParse(rawBody);
  if (!parsed.success) {
    // A bad date is reported as INVALID_EXPIRY so the UI can say which field is
    // wrong; anything else is an action this route does not offer.
    const code = parsed.error.issues.some((issue) => issue.message === 'INVALID_EXPIRY') ? 'INVALID_EXPIRY' : 'INVALID_ACTION';
    return NextResponse.json({ success: false, code }, { status: 400 });
  }
  const body = parsed.data;

  if (body.action === 'revoke') {
    return NextResponse.json({ success: true, ...shareInfo(await revokeShareCode(target)) });
  }
  if (body.action === 'regenerate') {
    const regenerated = await regenerateShareCode(target);
    if (!regenerated) return generationFailed();
    return NextResponse.json({ success: true, ...shareInfo(regenerated) });
  }
  const expiresAt = body.expiresAt === null || body.expiresAt === '' ? null : new Date(body.expiresAt);
  return NextResponse.json({ success: true, ...shareInfo(await setShareExpiry(target, expiresAt)) });
}
