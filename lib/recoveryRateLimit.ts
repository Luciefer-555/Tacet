import { createHash } from 'node:crypto';
import RecoveryRateLimit from '@/models/recoveryRateLimit';
import { shouldBypassRateLimits } from '@/lib/rateLimitMode';

type LimitKind = 'request' | 'verify';

const REQUEST_LIMIT = 5;
const REQUEST_WINDOW_MS = 15 * 60 * 1000;
const VERIFY_LIMIT = 6;
const VERIFY_WINDOW_MS = 15 * 60 * 1000;
const VERIFY_LOCKOUT_MS = 15 * 60 * 1000;
const LOGIN_LIMIT = 10;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const SUBMISSION_WINDOW_MS = 60 * 1000;

function configuredLimit(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
}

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
  if (shouldBypassRateLimits('recovery')) return true;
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

export async function allowNotesTranscription(userId: string, request: Request): Promise<boolean> {
  if (shouldBypassRateLimits('notes-transcription')) return true;

  const windowMs = configuredLimit('NOTES_TRANSCRIPTION_RATE_LIMIT_WINDOW_MS', 15 * 60 * 1000);
  const userLimit = configuredLimit('NOTES_TRANSCRIPTION_RATE_LIMIT_USER_MAX', 10);
  const ipLimit = configuredLimit('NOTES_TRANSCRIPTION_RATE_LIMIT_IP_MAX', 60);
  const ip = requestIp(request);
  const [userAllowed, ipAllowed] = await Promise.all([
    consume(`notes-transcription:user:${digest(userId)}`, userLimit, windowMs, windowMs),
    consume(`notes-transcription:ip:${digest(ip)}`, ipLimit, windowMs, windowMs),
  ]);
  return userAllowed && ipAllowed;
}

export async function allowLoginAttempt(identifier: string, request: Request): Promise<boolean> {
  if (shouldBypassRateLimits('login')) return true;
  const idKey = `login:account:${digest(identifier.trim().toLowerCase())}`;
  const ipKey = `login:ip:${digest(requestIp(request))}`;
  const [accountAllowed, ipAllowed] = await Promise.all([
    consume(idKey, LOGIN_LIMIT, LOGIN_WINDOW_MS, LOGIN_WINDOW_MS),
    consume(ipKey, LOGIN_LIMIT, LOGIN_WINDOW_MS, LOGIN_WINDOW_MS),
  ]);
  return accountAllowed && ipAllowed;
}

export async function allowSubmissionAttempt(userId: string, request: Request): Promise<boolean> {
  if (shouldBypassRateLimits('submission')) return true;
  const windowMs = configuredLimit('SUBMISSION_RATE_LIMIT_WINDOW_MS', SUBMISSION_WINDOW_MS);
  const userLimit = configuredLimit('SUBMISSION_RATE_LIMIT_USER_MAX', 10);
  const ipLimit = configuredLimit('SUBMISSION_RATE_LIMIT_IP_MAX', 60);
  const [userAllowed, ipAllowed] = await Promise.all([
    consume(`submission:user:${digest(userId)}`, userLimit, windowMs, windowMs),
    consume(`submission:ip:${digest(requestIp(request))}`, ipLimit, windowMs, windowMs),
  ]);
  return userAllowed && ipAllowed;
}

function positive(env: Record<string, string | undefined>, name: string, fallback: number): number {
  const value = Number(env[name]);
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
}

/** Run limits (RUN_RATE_LIMIT_*), kept apart from Submit so practice runs never use up submits. */
export function runRateLimitConfig(env: Record<string, string | undefined>) {
  return {
    windowMs: positive(env, 'RUN_RATE_LIMIT_WINDOW_MS', 60 * 1000),
    userMax: positive(env, 'RUN_RATE_LIMIT_USER_MAX', 20),
    ipMax: positive(env, 'RUN_RATE_LIMIT_IP_MAX', 120),
  };
}

export async function allowRunAttempt(userId: string, request: Request): Promise<boolean> {
  if (shouldBypassRateLimits('run')) return true;
  const { windowMs, userMax, ipMax } = runRateLimitConfig(process.env);
  const [userAllowed, ipAllowed] = await Promise.all([
    consume(`run:user:${digest(userId)}`, userMax, windowMs, windowMs),
    consume(`run:ip:${digest(requestIp(request))}`, ipMax, windowMs, windowMs),
  ]);
  return userAllowed && ipAllowed;
}

export async function allowRegistrationAttempt(email: string, request: Request): Promise<boolean> {
  if (shouldBypassRateLimits('recovery')) return true;

  const ip = requestIp(request);
  const windowMs = configuredLimit('REGISTER_RATE_LIMIT_WINDOW_MS', REQUEST_WINDOW_MS);
  const emailLimit = configuredLimit('REGISTER_RATE_LIMIT_EMAIL_MAX', 5);
  const ipLimit = configuredLimit('REGISTER_RATE_LIMIT_IP_MAX', 20);
  const [emailAllowed, ipAllowed] = await Promise.all([
    consume(`registration:email:${digest(email.toLowerCase())}`, emailLimit, windowMs, windowMs),
    consume(`registration:ip:${digest(ip)}`, ipLimit, windowMs, windowMs),
  ]);
  return emailAllowed && ipAllowed;
}

export async function allowVerificationResend(request: Request): Promise<boolean> {
  if (shouldBypassRateLimits('recovery')) return true;

  const windowMs = configuredLimit('RESEND_VERIFICATION_RATE_LIMIT_WINDOW_MS', REQUEST_WINDOW_MS);
  const limit = configuredLimit('RESEND_VERIFICATION_RATE_LIMIT_IP_MAX', 20);
  return consume(`verification-resend:ip:${digest(requestIp(request))}`, limit, windowMs, windowMs);
}

function requestIp(request: Request): string {
  const forwardedFor = request.headers.get('x-forwarded-for');
  return forwardedFor?.split(',')[0]?.trim() || request.headers.get('x-real-ip') || 'unknown';
}
