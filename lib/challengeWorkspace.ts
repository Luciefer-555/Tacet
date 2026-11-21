import { createHash } from 'node:crypto';
import ClassMembership from '@/models/classMembership';
import ProblemUnlock from '@/models/problemUnlock';
import RecoveryRateLimit from '@/models/recoveryRateLimit';
import { generateShareCode } from '@/lib/shareCode';
import { canAccessProblem } from '@/lib/challengeAccessDecision';
import { enabledLanguagesFor } from '@/lib/challengeLanguages';
import { shouldBypassRateLimits } from '@/lib/rateLimitMode';
import { isOpenProblemAccessible } from '@/lib/openProblemAccess';
export { generateShareCode, isSafeChallengeReturnPath } from '@/lib/shareCode';
export { enabledLanguagesFor } from '@/lib/challengeLanguages';

export async function studentCanAccessProblem(problem: any, userId: string, collegeId?: string, emailVerified?: boolean): Promise<boolean> {
  // Fail closed: open problems require verified email. Missing/undefined → not verified.
  if (problem.visibility === 'open') return isOpenProblemAccessible(emailVerified);
  if (problem.problemType === 'company' && Array.isArray(problem.collegeIds) && problem.collegeIds.length &&
      (!collegeId || !problem.collegeIds.includes(collegeId))) return false;
  if ((problem.problemType === 'class_assignment' || problem.postedByRole === 'mentor') &&
      problem.collegeId && problem.collegeId !== collegeId) return false;
  const [membership, unlock] = await Promise.all([
    problem.classId ? ClassMembership.exists({ classId: problem.classId, studentId: userId, status: 'approved' }) : null,
    ProblemUnlock.findOne({ userId, problemId: problem._id }).select('shareCode').lean(),
  ]);
  return canAccessProblem({
    classMember: Boolean(membership), unlocked: Boolean(unlock), unlockedShareCode: (unlock as any)?.shareCode,
    shareCode: problem.shareCode, revoked: Boolean(problem.shareRevokedAt),
  });
}

const digest = (value: string) => createHash('sha256').update(value).digest('hex');
function requestIp(request: Request): string {
  return request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || request.headers.get('x-real-ip') || 'unknown';
}

async function consumeLimit(key: string, max: number, windowMs: number): Promise<boolean> {
  const now = new Date();
  const reset = { $lte: [{ $ifNull: ['$windowStartedAt', new Date(0)] }, new Date(now.getTime() - windowMs)] };
  const next = { $cond: [reset, 1, { $add: [{ $ifNull: ['$attempts', 0] }, 1] }] };
  const entry = await RecoveryRateLimit.findOneAndUpdate({ _id: key }, [{ $set: {
    windowStartedAt: { $cond: [reset, now, '$windowStartedAt'] }, attempts: next,
    blockedUntil: { $cond: [{ $gt: [next, max] }, new Date(now.getTime() + windowMs), null] },
    expiresAt: new Date(now.getTime() + windowMs + 3600000),
  } }], { new: true, upsert: true });
  return Boolean(entry && entry.attempts <= max);
}

export async function allowChallengeLookup(userId: string, request: Request): Promise<boolean> {
  if (shouldBypassRateLimits('challenge')) return true;
  const windowMs = positiveEnv('CHALLENGE_RATE_LIMIT_WINDOW_MS', 15 * 60 * 1000);
  const perUser = positiveEnv('CHALLENGE_RATE_LIMIT_USER_MAX', 30);
  const perIp = positiveEnv('CHALLENGE_RATE_LIMIT_IP_MAX', 60);
  const ip = requestIp(request);
  const [userAllowed, ipAllowed] = await Promise.all([
    consumeLimit(`challenge:user:${digest(userId)}`, perUser, windowMs),
    consumeLimit(`challenge:ip:${digest(ip)}`, perIp, windowMs),
  ]);
  return userAllowed && ipAllowed;
}

function positiveEnv(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isSafeInteger(n) && n > 0 ? n : fallback;
}

export function challengeUnavailableResponse() {
  return Response.json({ success: false, error: 'Challenge not found.' }, { status: 404 });
}
