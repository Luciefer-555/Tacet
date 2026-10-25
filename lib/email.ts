// Provider-agnostic email sending. For now, logs to console.
// Swap the internals of sendEmail() to use Resend/SendGrid/etc. later —
// nothing else in the app needs to change.

interface SendEmailParams {
  to: string;
  subject: string;
  body: string;
}

export async function sendEmail({ to, subject, body }: SendEmailParams): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    console.log(`Email provider is not configured; suppressed message to ${to} (${subject}).`);
    return;
  }
  // STUB: replace this with a real provider call (e.g. Resend) when ready.
  console.log('\n========== EMAIL (STUB — NOT ACTUALLY SENT) ==========');
  console.log(`To: ${to}`);
  console.log(`Subject: ${subject}`);
  console.log(`Body:\n${body}`);
  console.log('========================================================\n');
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
  const roleLabel = role === 'mentor' ? 'mentor account' : 'hiring manager account';
  await sendEmail({
    to: email,
    subject: `Verify your Tacet ${roleLabel}`,
    body: `Click this link to verify your account and start posting problems:\n\n${verificationLink}\n\nThis link expires in 24 hours.`,
  });
}
