import { SignJWT, jwtVerify } from 'jose';
import { cookies } from 'next/headers';
import { connectToDatabase } from '@/lib/mongodb';
import User from '@/models/user';
import { companyApprovalRefusal, type CompanyApprovalStatus } from '@/lib/companyApproval';
import { AUTH_COOKIE_NAME } from '@/lib/constants/auth';
import { getRequiredEnv } from '@/lib/env';

function getJwtSecret(): Uint8Array {
  const secret = getRequiredEnv('JWT_SECRET');
  return new TextEncoder().encode(secret);
}
export const COOKIE_NAME = AUTH_COOKIE_NAME;
const SESSION_DURATION = '7d';

export interface SessionPayload {
  userId: string;
  profileId: string;
  username: string;
  role: 'student' | 'hiring_manager' | 'mentor' | 'admin';
  mentorApprovalStatus?: 'pending' | 'approved' | 'rejected';
  companyApprovalStatus?: CompanyApprovalStatus;
  emailVerified?: boolean;
  emailVerificationLegacy?: boolean;
  companyId?: string;
  collegeId?: string;
  iat?: number;
}

interface VerificationTokenPayload {
  userId: string;
  purpose: 'email_verification';
  iat?: number;
}

export async function createVerificationToken(userId: string, issuedAt = new Date()): Promise<string> {
  const token = await new SignJWT({ userId, purpose: 'email_verification' })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt(Math.floor(issuedAt.getTime() / 1000))
    .setExpirationTime('24h')
    .sign(getJwtSecret());
  return token;
}

export async function verifyVerificationToken(token: string): Promise<VerificationTokenPayload | null> {
  try {
    const { payload } = await jwtVerify(token, getJwtSecret());
    if (payload.purpose !== 'email_verification') return null;
    return payload as unknown as VerificationTokenPayload;
  } catch {
    return null;
  }
}

export async function createSession(payload: SessionPayload): Promise<string> {
  // Keep subsecond precision so a session created just after logout in the
  // same second is distinguishable from the previous session's whole-second iat.
  const issuedAt = Date.now() / 1000;
  const token = await new SignJWT({ ...payload })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt(issuedAt)
    .setExpirationTime(SESSION_DURATION)
    .sign(getJwtSecret());
  return token;
}

export async function setSessionCookie(token: string): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 24 * 7,
  });
}

export async function getSession(): Promise<SessionPayload | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(COOKIE_NAME)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, getJwtSecret());
    const session = payload as unknown as SessionPayload;
    if (!session.userId) return null;
    await connectToDatabase();
    const user = await User.findById(session.userId).select('loggedOutAt role mentorApprovalStatus companyApprovalStatus emailVerified').lean() as any;
    if (!user) return null;
    if (user.loggedOutAt && session.iat !== undefined) {
      const loggedOutTime = new Date(user.loggedOutAt).getTime();
      const tokenIssuedTime = session.iat * 1000;
      if (tokenIssuedTime < loggedOutTime) return null;
    }
    session.role = user.role as SessionPayload['role'];
    if (session.role === 'student') {
      session.emailVerified = Boolean(user.emailVerified);
      // Older student records predate verification and have no field. Keep
      // this server-derived marker for recovery routes only; the account
      // remains unverified for posting and other verified-student actions.
      session.emailVerificationLegacy = user.emailVerified === undefined;
    } else {
      delete session.emailVerificationLegacy;
    }
    if (session.role === 'mentor') {
      // Legacy mentor records without an approval status remain usable.
      session.mentorApprovalStatus = user.mentorApprovalStatus ?? 'approved';
    } else {
      delete session.mentorApprovalStatus;
    }
    if (session.role === 'hiring_manager') {
      // Read from the database on every request, never from the token, so an
      // admin revoking approval takes effect on the next request rather than
      // whenever the company happens to log in again. Default deny: a record
      // with no status has not been approved.
      session.companyApprovalStatus = user.companyApprovalStatus ?? 'pending';
    } else {
      delete session.companyApprovalStatus;
    }
    return session;
  } catch {
    return null;
  }
}

export async function clearSessionCookie(response?: any): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.delete(COOKIE_NAME);
  if (response?.cookies) {
    response.cookies.set(COOKIE_NAME, '', {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 0,
      expires: new Date(0),
    });
  }
}

export class AuthError extends Response {
  constructor(status: 401 | 403, message: string, code?: string) {
    super(JSON.stringify({ success: false, error: message, ...(code ? { code } : {}) }), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  }
}

export async function requireAuth(
  allowedRoles?: SessionPayload['role'][],
  options: { allowInactiveMentor?: boolean; allowUnapprovedCompany?: boolean } = {}
): Promise<SessionPayload> {
  const session = await getSession();
  if (!session) {
    throw new AuthError(401, 'Not authenticated');
  }
  if (allowedRoles && !allowedRoles.includes(session.role)) {
    throw new AuthError(403, 'Insufficient permissions');
  }
  if (session.role === 'mentor' && !options.allowInactiveMentor && session.mentorApprovalStatus !== 'approved') {
    const pending = session.mentorApprovalStatus === 'pending';
    throw new AuthError(
      403,
      pending ? 'Mentor account is awaiting approval.' : 'Mentor application was rejected.',
      pending ? 'MENTOR_APPROVAL_PENDING' : 'MENTOR_APPROVAL_REJECTED'
    );
  }
  // A company must be approved before it can post a challenge or see any
  // submission. The check is here rather than in each route so no route can
  // forget it, and it refuses before any lookup, so the refusal is identical
  // for a real id and a guessed one. `allowUnapprovedCompany` is for the few
  // routes a waiting company still needs: its own profile, and logging out.
  if (!options.allowUnapprovedCompany) {
    const refusal = companyApprovalRefusal(session);
    if (refusal) throw new AuthError(refusal.status, refusal.message, refusal.code);
  }
  return session;
}
