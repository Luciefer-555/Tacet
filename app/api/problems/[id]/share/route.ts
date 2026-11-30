import { NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/mongodb';
import { requireAuth, AuthError } from '@/lib/auth';
import { ensureShareCode, findOwnedShareTarget, regenerateShareCode, revokeShareCode, setShareExpiry, shareInfo } from '@/lib/challengeSharing';

export const runtime = 'nodejs';
const unavailable = () => NextResponse.json({ success: false, code: 'PROBLEM_NOT_FOUND', error: 'Problem not found.' }, { status: 404 });
const generationFailed = () => NextResponse.json({ success: false, code: 'CODE_GENERATION_FAILED' }, { status: 503 });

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
  await connectToDatabase();
  const { id } = await context.params;
  const target = await findOwnedShareTarget(id, session);
  if (!target) return unavailable();
  let body: { action?: unknown; expiresAt?: string | null } | null;
  try { body = await request.json(); } catch { return NextResponse.json({ success: false, code: 'INVALID_BODY' }, { status: 400 }); }
  if (body?.action === 'revoke') {
    return NextResponse.json({ success: true, ...shareInfo(await revokeShareCode(target)) });
  }
  if (body?.action === 'regenerate') {
    const regenerated = await regenerateShareCode(target);
    if (!regenerated) return generationFailed();
    return NextResponse.json({ success: true, ...shareInfo(regenerated) });
  }
  if (body?.action === 'expiry') {
    let expiresAt: Date | null = null;
    if (body.expiresAt !== null && body.expiresAt !== '') {
      expiresAt = new Date(String(body.expiresAt));
      if (!Number.isFinite(expiresAt.getTime()) || expiresAt <= new Date()) return NextResponse.json({ success: false, code: 'INVALID_EXPIRY' }, { status: 400 });
    }
    return NextResponse.json({ success: true, ...shareInfo(await setShareExpiry(target, expiresAt)) });
  }
  return NextResponse.json({ success: false, code: 'INVALID_ACTION' }, { status: 400 });
}
