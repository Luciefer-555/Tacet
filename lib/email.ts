import { Resend } from 'resend';

interface SendEmailParams {
  to: string;
  subject: string;
  body: string;
}

export type EmailTransport = 'dev' | 'resend';

export function selectEmailTransport(env: NodeJS.ProcessEnv = process.env): EmailTransport {
  return env.RESEND_API_KEY && env.NODE_ENV !== 'test' ? 'resend' : 'dev';
}

export function getAppBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.APP_BASE_URL?.trim();
  const baseUrl = configured || (env.NODE_ENV === 'development' ? 'http://localhost:3000' : '');
  if (!baseUrl) throw new Error('APP_BASE_URL is required to deliver account emails.');

  const parsed = new URL(baseUrl);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('APP_BASE_URL must use HTTP or HTTPS.');
  }
  return baseUrl.replace(/\/+$/, '');
}

export async function deliverEmailOrRespond<T>(
  deliver: () => Promise<void>,
  response: T,
  failureMessage: string,
): Promise<T> {
  try {
    await deliver();
  } catch {
    console.error(failureMessage);
  }
  return response;
}

export async function sendEmail({ to, subject, body }: SendEmailParams): Promise<void> {
  const env = process.env;
  if (env.NODE_ENV === 'production' && !env.RESEND_API_KEY) {
    console.error('Email delivery is unavailable: RESEND_API_KEY is not configured.');
    throw new Error('Email delivery is not configured.');
  }

  if (selectEmailTransport(env) === 'dev') {
    if (env.NODE_ENV === 'development') console.info('Development email suppressed; message content was not logged.');
    return;
  }

  if (!env.EMAIL_FROM) {
    console.error('Email delivery is unavailable: EMAIL_FROM is not configured.');
    throw new Error('Email sender is not configured.');
  }

  try {
    const { error } = await new Resend(env.RESEND_API_KEY!).emails.send({
      from: env.EMAIL_FROM,
      to,
      subject,
      text: body,
    });
    if (error) throw new Error('Resend rejected the email.');
  } catch {
    console.error('Resend email delivery failed.');
    throw new Error('Email delivery failed.');
  }
}

export async function sendPasswordResetEmail(email: string, resetLink: string): Promise<void> {
  await sendEmail({
    to: email,
    subject: 'Reset your Tacet password',
    body: `Use this link to reset your password:\n\n${resetLink}\n\nThis link expires in one hour.`,
  });
}

export async function sendCredentialRecoveryEmail(email: string, code: string): Promise<void> {
  await sendEmail({
    to: email,
    subject: 'Your Tacet account recovery code',
    body: `Your recovery code is ${code}. It expires in 15 minutes.`,
  });
}

export async function sendVerificationEmail(email: string, verificationLink: string, role?: string, profileId?: string): Promise<void> {
  if (role === 'hiring_manager') {
    // The Profile ID travels only in this email, so a person who signs up with
    // an address that is not theirs never learns it.
    await sendEmail({
      to: email,
      subject: 'Verify your Tacet company account',
      body: `Open this link to confirm that this email address is yours:\n\n${verificationLink}\n\nThe link works once and expires in 24 hours.\n\n${profileId ? `Your Profile ID is ${profileId}. You need it to log in.\n\n` : ''}After that, a person at Tacet reviews your company by hand. You cannot post challenges until they approve it, and we email you when they decide.\n\nIf you did not ask for this account, ignore this email.`,
    });
    return;
  }
  const roleLabel = role === 'mentor' ? 'mentor account' : 'student account';
  await sendEmail({
    to: email,
    subject: `Verify your Tacet ${roleLabel}`,
    body: `Click this link to verify your account and start posting problems:\n\n${verificationLink}\n\nThis link expires in 24 hours.`,
  });
}
