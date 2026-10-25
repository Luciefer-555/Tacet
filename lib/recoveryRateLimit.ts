import { createHash } from 'node:crypto';
import RecoveryRateLimit from '@/models/recoveryRateLimit';

type LimitKind = 'request' | 'verify';

const REQUEST_LIMIT = 5;
const REQUEST_WINDOW_MS = 15 * 60 * 1000;
const VERIFY_LIMIT = 6;
const VERIFY_WINDOW_MS = 15 * 60 * 1000;
const VERIFY_LOCKOUT_MS = 15 * 60 * 1000;

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

async function consume(key: string, limit: number, windowMs: number, lockoutMs: number): Promise<boolean> {
  const now = new Date();
  const cutoff = new Date(now.getTime() - windowMs);
  const existing = await RecoveryRateLimit.findOne({ _id: key }).select('blockedUntil').lean();
  if (existing?.blockedUntil && existing.blockedUntil > now) return false;
  const resetWindow = { $lte: [{ $ifNull: ['$windowStartedAt', new Date(0)] }, cutoff] };
  const nextAttempts = { $cond: [resetWindow, 1, { $add: [{ $ifNull: ['$attempts', 0] }, 1] }] };

  const record = await RecoveryRateLimit.findOneAndUpdate(
    { _id: key },
    [{
      $set: {
        windowStartedAt: { $cond: [resetWindow, now, '$windowStartedAt'] },
        attempts: nextAttempts,
        blockedUntil: {
          $cond: [
            { $gte: [nextAttempts, limit] },
            new Date(now.getTime() + lockoutMs),
            { $cond: [resetWindow, null, { $ifNull: ['$blockedUntil', null] }] },
          ],
        },
        expiresAt: new Date(now.getTime() + Math.max(windowMs, lockoutMs) + 60 * 60 * 1000),
      },
    }],
    { new: true, upsert: true }
  );

  return Boolean(record && record.attempts <= limit);
}

export async function allowRecoveryAttempt(email: string, request: Request, kind: LimitKind): Promise<boolean> {
  const forwardedFor = request.headers.get('x-forwarded-for');
  const ip = forwardedFor?.split(',')[0]?.trim() || request.headers.get('x-real-ip') || 'unknown';
  const accountKey = `recovery:${kind}:account:${digest(email.toLowerCase())}`;
  const ipKey = `recovery:${kind}:ip:${digest(ip)}`;
  const isVerify = kind === 'verify';
  const limit = isVerify ? VERIFY_LIMIT : REQUEST_LIMIT;
  const windowMs = isVerify ? VERIFY_WINDOW_MS : REQUEST_WINDOW_MS;
  const lockoutMs = isVerify ? VERIFY_LOCKOUT_MS : windowMs;

  const [accountAllowed, ipAllowed] = await Promise.all([
    consume(accountKey, limit, windowMs, lockoutMs),
    consume(ipKey, limit, windowMs, lockoutMs),
  ]);

  return accountAllowed && ipAllowed;
}
