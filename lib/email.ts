import { Resend } from 'resend';
import { renderEmail, type EmailLink } from './emailLayout';
import { EMAIL_LOGO } from './emailLogo';

import { insecureEmailSender } from './env-runtime.mjs';

interface SendEmailParams {
  to: string;
  subject: string;
  body: string;
  /** The addresses in the body that may be clickable. */
  links?: EmailLink[];
}

export type EmailTransport = 'dev' | 'resend';

export function selectEmailTransport(env: NodeJS.ProcessEnv = process.env): EmailTransport {
  if (!env.RESEND_API_KEY) return 'dev';
  // A test never mails anybody, but it may talk to a stand-in on this machine.
  return env.NODE_ENV !== 'test' || isLoopback(env.RESEND_BASE_URL) ? 'resend' : 'dev';
}

function isLoopback(url: string | undefined): boolean {
  return Boolean(url && URL.canParse(url) && new URL(url).hostname === '127.0.0.1');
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

export async function sendEmail({ to, subject, body, links }: SendEmailParams): Promise<void> {
  const env = process.env;
  if (env.NODE_ENV === 'production' && !env.RESEND_API_KEY) {
    console.error('Email delivery is unavailable: RESEND_API_KEY is not configured.');
    throw new Error('Email delivery is not configured.');
  }

  if (insecureEmailSender(env)) {
    console.error('Email delivery is unavailable: RESEND_BASE_URL must use HTTPS in production.');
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
      ...renderEmail(body, links),
      attachments: [EMAIL_LOGO],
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
    links: [{ url: resetLink, label: 'Reset password' }],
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

export type SignupNotice = 'existing_account' | 'not_created';

/**
 * What the signup form could not say: whether an account exists is told only to
 * the address itself. A phone number belongs to somebody else as far as this
 * mailbox knows, so `not_created` names no reason and does not point at it.
 */
export async function sendSignupNoticeEmail(email: string, notice: SignupNotice): Promise<void> {
  const base = getAppBaseUrl();
  await sendEmail({
    to: email,
    subject: 'Your Tacet signup',
    links: [{ url: `${base}/login` }, { url: `${base}/verify-email` }, { url: `${base}/signup` }],
    body: notice === 'existing_account'
      ? `Someone tried to create a Tacet account with this email address, but it already has an account. Nothing was changed.\n\nLog in: ${base}/login\nGet a new verification link: ${base}/verify-email\n\nIf this was not you, ignore this email.`
      : `We could not finish creating a Tacet account with this email address, and nothing was saved.\n\nIf you already have an account, log in: ${base}/login\nOtherwise check your details and sign up again: ${base}/signup\n\nIf this was not you, ignore this email.`,
  });
}

/** What still stands between a verified address and a usable account. */
const AFTER_VERIFYING: Record<string, string> = {
  hiring_manager: 'After that, a person at Tacet reviews your company by hand. You cannot post challenges until they approve it, and we email you when they decide.\n\n',
  mentor: 'A person at Tacet approves each mentor by hand. You cannot post challenges until they do.\n\n',
};
const ACCOUNT_LABEL: Record<string, string> = { hiring_manager: 'company account', mentor: 'mentor account' };

/**
 * Whether a verification link may be printed for the person running the app.
 * Only on a machine that says it is for development or tests and has no email
 * sender, because nobody could sign up there otherwise.
 * An unset or unknown mode counts as production.
 */
export function mayPrintVerification(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.NODE_ENV === 'development' || env.NODE_ENV === 'test') && !env.RESEND_API_KEY;
}

export async function sendVerificationEmail(email: string, verificationLink: string, role = 'student', profileId?: string): Promise<void> {
  // The bundler fixes the first check when the app is built, so a production
  // build does not contain this branch, whatever its environment says later.
  if (process.env.NODE_ENV !== 'production' && mayPrintVerification()) {
    console.info(`No email sender is configured, so this verification was printed instead of sent.\n  Link: ${verificationLink}\n  Profile ID: ${profileId ?? 'unchanged'}`);
    return;
  }
  // The Profile ID travels only in this email, so a person who signs up with
  // an address that is not theirs never learns it.
  await sendEmail({
    to: email,
    subject: `Verify your Tacet ${ACCOUNT_LABEL[role] ?? 'student account'}`,
    links: [{ url: verificationLink, label: 'Confirm email address' }],
    body: `Open this link to confirm that this email address is yours:\n\n${verificationLink}\n\nThe link works once and expires in 24 hours.\n\n${profileId ? `Your Profile ID is ${profileId}. You need it to log in.\n\n` : ''}${AFTER_VERIFYING[role] ?? ''}If you did not ask for this account, ignore this email.`,
  });
}
