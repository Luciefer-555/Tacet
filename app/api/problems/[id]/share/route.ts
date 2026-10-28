import { NextResponse } from 'next/server';
import { Types } from 'mongoose';
import { connectToDatabase } from '@/lib/mongodb';
import { requireAuth, AuthError } from '@/lib/auth';
import Problem from '@/models/problem';
import ProblemUnlock from '@/models/problemUnlock';
import { generateShareCode } from '@/lib/challengeWorkspace';

export const runtime = 'nodejs';
const unavailable = () => NextResponse.json({ success: false, code: 'PROBLEM_NOT_FOUND', error: 'Problem not found.' }, { status: 404 });
const ownerFilter = (id: string, session: any) => ({ _id: id, postedBy: new Types.ObjectId(session.userId), postedByRole: session.role, problemFormat: 'coding' });

async function ensureCode(problem: any) {
  if (problem.shareCode) return problem;
  for (let i = 0; i < 8; i++) {
    const code = generateShareCode();
    try {
      const updated = await Problem.findOneAndUpdate(
        { _id: problem._id, $or: [{ shareCode: { $exists: false } }, { shareCode: null }, { shareRevokedAt: { $ne: null } }] },
        { $set: { shareCode: code, shareRevokedAt: null } }, { new: true }
      ).lean();
      if (updated) return updated;
      const current = await Problem.findById(problem._id).lean();
      if (current) return current;
    } catch (error: any) { if (error?.code !== 11000) throw error; }
  }
  throw new Error('Unable to generate a unique challenge code.');
}

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  let session;
  try { session = await requireAuth(['mentor', 'hiring_manager']); } catch (err) { if (err instanceof AuthError) return err; throw err; }
  await connectToDatabase();
  const { id } = await context.params;
  if (!Types.ObjectId.isValid(id)) return unavailable();
  const problem = await Problem.findOne(ownerFilter(id, session)).lean() as any;
  if (!problem) return unavailable();
  const current = await ensureCode(problem) as any;
  return NextResponse.json({ success: true, shareCode: current.shareCode, expiresAt: current.shareExpiresAt ?? null, revokedAt: current.shareRevokedAt ?? null, url: `/challenge/${current.shareCode}` });
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  let session;
  try { session = await requireAuth(['mentor', 'hiring_manager']); } catch (err) { if (err instanceof AuthError) return err; throw err; }
  await connectToDatabase();
  const { id } = await context.params;
  if (!Types.ObjectId.isValid(id)) return unavailable();
  const problem = await Problem.findOne(ownerFilter(id, session));
  if (!problem) return unavailable();
  let body: any;
  try { body = await request.json(); } catch { return NextResponse.json({ success: false, code: 'INVALID_BODY' }, { status: 400 }); }
  if (body.action === 'revoke') {
    problem.shareRevokedAt = new Date();
    await problem.save();
    // Clear grants now; code-bound unlocks also prevent regenerated codes from reviving old grants.
    await ProblemUnlock.deleteMany({ problemId: problem._id });
    return NextResponse.json({ success: true, shareCode: problem.shareCode, expiresAt: problem.shareExpiresAt ?? null, revokedAt: problem.shareRevokedAt ?? null, url: `/challenge/${problem.shareCode}` });
  } else if (body.action === 'regenerate') {
    let regenerated: any = null;
    for (let i = 0; i < 8; i++) {
      const next = generateShareCode();
      try {
        regenerated = await Problem.findOneAndUpdate({ _id: problem._id }, { $set: { shareCode: next, shareRevokedAt: null } }, { new: true }).lean();
        if (regenerated) break;
      } catch (error: any) { if (error?.code !== 11000) throw error; }
    }
    if (!regenerated) return NextResponse.json({ success: false, code: 'CODE_GENERATION_FAILED' }, { status: 503 });
    return NextResponse.json({ success: true, shareCode: regenerated.shareCode, expiresAt: regenerated.shareExpiresAt ?? null, revokedAt: regenerated.shareRevokedAt ?? null, url: `/challenge/${regenerated.shareCode}` });
  } else if (body.action === 'expiry') {
    if (body.expiresAt === null || body.expiresAt === '') problem.shareExpiresAt = null;
    else {
      const date = new Date(body.expiresAt);
      if (!Number.isFinite(date.getTime()) || date <= new Date()) return NextResponse.json({ success: false, code: 'INVALID_EXPIRY' }, { status: 400 });
      problem.shareExpiresAt = date;
    }
  } else return NextResponse.json({ success: false, code: 'INVALID_ACTION' }, { status: 400 });
  await problem.save();
  return NextResponse.json({ success: true, shareCode: problem.shareCode, expiresAt: problem.shareExpiresAt ?? null, revokedAt: problem.shareRevokedAt ?? null, url: `/challenge/${problem.shareCode}` });
}
