import { createHash } from 'node:crypto';
import RecoveryRateLimit from '@/models/recoveryRateLimit';
import { shouldBypassRateLimits } from '@/lib/rateLimitMode';
import { clientIp } from '@/lib/clientIp';
import { pacmanLimits } from '@/lib/pacman/config';

type LimitKind = 'request' | 'verify';

const REQUEST_LIMIT = 5;
const REQUEST_WINDOW_MS = 15 * 60 * 1000;
const VERIFY_LIMIT = 6;
const VERIFY_WINDOW_MS = 15 * 60 * 1000;
const VERIFY_LOCKOUT_MS = 15 * 60 * 1000;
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
  const ip = clientIp(request);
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

/**
 * Login limits (LOGIN_*). Only failed logins count toward the per-account+IP
 * limit, so a lab of students signing in from one college NAT is never blocked
 * by successful logins; a separate, high per-IP ceiling counts every attempt.
 */
export function loginRateLimitConfig(env: Record<string, string | undefined>) {
  return {
    failureMax: positive(env, 'LOGIN_FAILURE_MAX', 10),
    failureWindowMs: positive(env, 'LOGIN_FAILURE_WINDOW_MS', 15 * 60 * 1000),
    ipMax: positive(env, 'LOGIN_IP_MAX', 500),
    ipWindowMs: positive(env, 'LOGIN_IP_WINDOW_MS', 15 * 60 * 1000),
  };
}

function loginFailureKey(identifier: string, request: Request): string {
  return `login:failed:${digest(`${identifier.trim().toLowerCase()}|${clientIp(request)}`)}`;
}

/** Before checking credentials: false when the IP ceiling or this account+IP's failure limit is reached. */
export async function allowLoginAttempt(identifier: string, request: Request): Promise<boolean> {
  if (shouldBypassRateLimits('login')) return true;
  const { failureMax, failureWindowMs, ipMax, ipWindowMs } = loginRateLimitConfig(process.env);
  const ipAllowed = await consume(`login:ip:${digest(clientIp(request))}`, ipMax, ipWindowMs, ipWindowMs);
  if (!ipAllowed) return false;
  const failures = await RecoveryRateLimit.findOne({ _id: loginFailureKey(identifier, request) })
    .select('attempts windowStartedAt blockedUntil')
    .lean();
  if (!failures) return true;
  const now = Date.now();
  if (failures.blockedUntil && failures.blockedUntil.getTime() > now) return false;
  const windowOpen = failures.windowStartedAt && failures.windowStartedAt.getTime() > now - failureWindowMs;
  return !(windowOpen && failures.attempts >= failureMax);
}

/** After a failed login (unknown profile or wrong password). */
export async function recordLoginFailure(identifier: string, request: Request): Promise<void> {
  if (shouldBypassRateLimits('login')) return;
  const { failureMax, failureWindowMs } = loginRateLimitConfig(process.env);
  await consume(loginFailureKey(identifier, request), failureMax, failureWindowMs, failureWindowMs);
}

/** After a successful login: earlier failures from this account+IP no longer count. */
export async function clearLoginFailures(identifier: string, request: Request): Promise<void> {
  if (shouldBypassRateLimits('login')) return;
  await RecoveryRateLimit.deleteOne({ _id: loginFailureKey(identifier, request) });
}

export async function allowSubmissionAttempt(userId: string, request: Request): Promise<boolean> {
  if (shouldBypassRateLimits('submission')) return true;
  const windowMs = configuredLimit('SUBMISSION_RATE_LIMIT_WINDOW_MS', SUBMISSION_WINDOW_MS);
  const userLimit = configuredLimit('SUBMISSION_RATE_LIMIT_USER_MAX', 10);
  const ipLimit = configuredLimit('SUBMISSION_RATE_LIMIT_IP_MAX', 60);
  const [userAllowed, ipAllowed] = await Promise.all([
    consume(`submission:user:${digest(userId)}`, userLimit, windowMs, windowMs),
    consume(`submission:ip:${digest(clientIp(request))}`, ipLimit, windowMs, windowMs),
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
    consume(`run:ip:${digest(clientIp(request))}`, ipMax, windowMs, windowMs),
  ]);
  return userAllowed && ipAllowed;
}

/**
 * Authoring limits (AUTHORING_RATE_LIMIT_*). A mentor verifying a reference
 * solution or a reference query runs real code in the sandbox, so it needs a
 * ceiling; but publishing six challenges in a sitting is normal work, so the
 * budget is larger and the window longer than a student's Run.
 */
export function authoringRateLimitConfig(env: Record<string, string | undefined>) {
  return {
    windowMs: positive(env, 'AUTHORING_RATE_LIMIT_WINDOW_MS', 5 * 60 * 1000),
    userMax: positive(env, 'AUTHORING_RATE_LIMIT_USER_MAX', 40),
    ipMax: positive(env, 'AUTHORING_RATE_LIMIT_IP_MAX', 400),
  };
}

/** For a mentor's or hiring manager's own executions while writing a challenge. */
export async function allowAuthoringAttempt(userId: string, request: Request): Promise<boolean> {
  if (shouldBypassRateLimits('authoring')) return true;
  const { windowMs, userMax, ipMax } = authoringRateLimitConfig(process.env);
  const [userAllowed, ipAllowed] = await Promise.all([
    consume(`authoring:user:${digest(userId)}`, userMax, windowMs, windowMs),
    consume(`authoring:ip:${digest(clientIp(request))}`, ipMax, windowMs, windowMs),
  ]);
  return userAllowed && ipAllowed;
}

/**
 * Assistant limits (ASSISTANT_RATE_LIMIT_*). Every question to the assistant is
 * a paid call to an outside service, so a student gets a modest budget per
 * minute; the per-round cap in lib/aiRound.ts is the separate, absolute one.
 */
export function assistantRateLimitConfig(env: Record<string, string | undefined>) {
  return {
    windowMs: positive(env, 'ASSISTANT_RATE_LIMIT_WINDOW_MS', 60 * 1000),
    userMax: positive(env, 'ASSISTANT_RATE_LIMIT_USER_MAX', 4),
    ipMax: positive(env, 'ASSISTANT_RATE_LIMIT_IP_MAX', 60),
  };
}

/**
 * Count one against a fixed window: no lockout, and a refused call is not
 * counted, so the window ends when it said it would however often the caller
 * asks. Returns 0 when counted, else the milliseconds left in the window.
 */
async function takeFromWindow(key: string, limit: number, windowMs: number, now: Date): Promise<number> {
  const resetWindow = { $lte: [{ $ifNull: ['$windowStartedAt', new Date(0)] }, new Date(now.getTime() - windowMs)] };
  // The record as it was before this call, which is what decides it.
  const before = await RecoveryRateLimit.findOneAndUpdate(
    { _id: key },
    [{
      $set: {
        windowStartedAt: { $cond: [resetWindow, now, '$windowStartedAt'] },
        attempts: { $cond: [resetWindow, 1, { $min: [{ $add: [{ $ifNull: ['$attempts', 0] }, 1] }, limit] }] },
        blockedUntil: null,
        expiresAt: new Date(now.getTime() + windowMs + 60 * 60 * 1000),
      },
    }],
    { new: false, upsert: true }
  ).select('windowStartedAt attempts').lean();

  const left = before?.windowStartedAt ? before.windowStartedAt.getTime() + windowMs - now.getTime() : 0;
  return before && left > 0 && before.attempts >= limit ? left : 0;
}

export type AssistantAllowance =
  | { allowed: true }
  /** `shared` when it is the address's limit that was reached, not the student's own. */
  | { allowed: false; retryAfterSeconds: number; max: number; windowSeconds: number; shared?: true };

export async function allowAssistantAttempt(userId: string, request: Request, now: Date = new Date()): Promise<AssistantAllowance> {
  if (shouldBypassRateLimits('assistant')) return { allowed: true };
  const { windowMs, userMax, ipMax } = assistantRateLimitConfig(process.env);
  const refused = (leftMs: number, max: number) => ({
    allowed: false as const, retryAfterSeconds: Math.ceil(leftMs / 1000), max, windowSeconds: Math.ceil(windowMs / 1000),
  });

  const userKey = `assistant:user:${digest(userId)}`;
  const userWait = await takeFromWindow(userKey, userMax, windowMs, now);
  if (userWait) return refused(userWait, userMax);

  const ipWait = await takeFromWindow(`assistant:ip:${digest(clientIp(request))}`, ipMax, windowMs, now);
  if (!ipWait) return { allowed: true };
  // The question will not be asked, so it is given back to the student.
  await RecoveryRateLimit.updateOne({ _id: userKey, attempts: { $gt: 0 } }, { $inc: { attempts: -1 } });
  return { ...refused(ipWait, ipMax), shared: true };
}

/** Integrity events one student may record per minute: far above real use, and a bound on writes. */
const INTEGRITY_EVENTS_PER_MINUTE = 60;

/** Per user only: a whole class behind one college IP must not share a budget. */
export async function allowIntegrityEvent(userId: string): Promise<boolean> {
  if (shouldBypassRateLimits('integrity')) return true;
  return consume(`integrity:user:${digest(userId)}`, INTEGRITY_EVENTS_PER_MINUTE, 60 * 1000, 60 * 1000);
}

/**
 * The debate round's share of the account's NIM budget.
 *
 * Service-wide on purpose: a per-student limit would let twenty students take
 * twenty shares between them, which is exactly the case that starves ranking.
 * Two gates, because they fail differently — a minute bucket smooths a burst
 * and recovers on its own, and a daily counter is the outer stop that does not.
 *
 * The real token bucket for NIM lives in `ranking-service/nim_transport.py` and
 * is per process, so this is a reservation against the documented 40 a minute
 * rather than a limiter shared with it. `lib/pacman/config.ts` says why.
 */
export async function allowPacmanModelCall(): Promise<boolean> {
  if (shouldBypassRateLimits('pacman')) return true;
  const { nimPerMinute, dailyModelCalls } = pacmanLimits(process.env);
  const minute = await consume('pacman:nim:minute', nimPerMinute, 60 * 1000, 60 * 1000);
  if (!minute) return false;
  return consume('pacman:nim:day', dailyModelCalls, 24 * 60 * 60 * 1000, 60 * 60 * 1000);
}

export async function allowRegistrationAttempt(email: string, request: Request): Promise<boolean> {
  if (shouldBypassRateLimits('signup')) return true;

  const ip = clientIp(request);
  const windowMs = configuredLimit('REGISTER_RATE_LIMIT_WINDOW_MS', REQUEST_WINDOW_MS);
  const emailLimit = configuredLimit('REGISTER_RATE_LIMIT_EMAIL_MAX', 5);
  const ipLimit = configuredLimit('REGISTER_RATE_LIMIT_IP_MAX', 20);
  const [emailAllowed, ipAllowed] = await Promise.all([
    consume(`registration:email:${digest(email.toLowerCase())}`, emailLimit, windowMs, windowMs),
    consume(`registration:ip:${digest(ip)}`, ipLimit, windowMs, windowMs),
  ]);
  return emailAllowed && ipAllowed;
}

/** Per IP, and per address when the caller names one instead of signing in. */
export async function allowVerificationResend(request: Request, email?: string): Promise<boolean> {
  if (shouldBypassRateLimits('signup')) return true;

  const windowMs = configuredLimit('RESEND_VERIFICATION_RATE_LIMIT_WINDOW_MS', REQUEST_WINDOW_MS);
  const limit = configuredLimit('RESEND_VERIFICATION_RATE_LIMIT_IP_MAX', 20);
  const [ipAllowed, emailAllowed] = await Promise.all([
    consume(`verification-resend:ip:${digest(clientIp(request))}`, limit, windowMs, windowMs),
    email ? consume(`verification-resend:email:${digest(email.toLowerCase())}`, REQUEST_LIMIT, windowMs, windowMs) : true,
  ]);
  return ipAllowed && emailAllowed;
}

/**
 * Limits for the two public routes that take a mailed token. Per IP only: the
 * token is the one identity a caller gives, and a guess has no account to count
 * against. The defaults are generous because a whole cohort can open its
 * verification links from one college address in the same few minutes.
 */
export function tokenRateLimitConfig(route: 'reset-password' | 'verify-email', env: Record<string, string | undefined>) {
  return route === 'reset-password'
    ? {
        windowMs: positive(env, 'RESET_PASSWORD_RATE_LIMIT_WINDOW_MS', REQUEST_WINDOW_MS),
        ipMax: positive(env, 'RESET_PASSWORD_RATE_LIMIT_IP_MAX', 100),
      }
    : {
        windowMs: positive(env, 'VERIFY_EMAIL_RATE_LIMIT_WINDOW_MS', REQUEST_WINDOW_MS),
        ipMax: positive(env, 'VERIFY_EMAIL_RATE_LIMIT_IP_MAX', 300),
      };
}

export async function allowTokenAttempt(route: 'reset-password' | 'verify-email', request: Request): Promise<boolean> {
  if (shouldBypassRateLimits('token')) return true;
  const { windowMs, ipMax } = tokenRateLimitConfig(route, process.env);
  return consume(`${route}:ip:${digest(clientIp(request))}`, ipMax, windowMs, windowMs);
}
