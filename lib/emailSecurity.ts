import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { getRequiredEnv } from './env-runtime.mjs';

export function hashResetToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function hashRecoveryCode(code: string, serverSecret = getRequiredEnv('JWT_SECRET')): string {
  if (!serverSecret) throw new Error('JWT_SECRET environment variable is missing.');
  const key = createHmac('sha256', serverSecret).update('tacet:credential-recovery:v1').digest();
  return createHmac('sha256', key).update(code).digest('hex');
}

export function recoveryCodeMatches(code: string, storedHash: string, serverSecret = getRequiredEnv('JWT_SECRET')): boolean {
  if (!/^[a-f\d]{64}$/i.test(storedHash)) return false;
  const expected = Buffer.from(hashRecoveryCode(code, serverSecret), 'hex');
  const stored = Buffer.from(storedHash, 'hex');
  return stored.length === expected.length && timingSafeEqual(stored, expected);
}
