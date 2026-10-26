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
    if (env.NODE_ENV === 'development') {
      console.log('\n========== EMAIL (DEVELOPMENT ONLY) ==========');
      console.log(`To: ${to}`);
      console.log(`Subject: ${subject}`);
      console.log(`Body:\n${body}`);
      console.log('==============================================\n');
    }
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

export async function sendVerificationEmail(email: string, verificationLink: string, role?: string): Promise<void> {
  const roleLabel = role === 'mentor' ? 'mentor account' : role === 'student' ? 'student account' : 'hiring manager account';
  await sendEmail({
    to: email,
    subject: `Verify your Tacet ${roleLabel}`,
    body: `Click this link to verify your account and start posting problems:\n\n${verificationLink}\n\nThis link expires in 24 hours.`,
  });
}
