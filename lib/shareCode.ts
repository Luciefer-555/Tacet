import { randomBytes } from 'node:crypto';

export const SHARE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function generateShareCode(bytes = randomBytes): string {
  const raw = bytes(8);
  return Array.from(raw, (b) => SHARE_ALPHABET[b % SHARE_ALPHABET.length]).join('');
}

export function isSafeChallengeReturnPath(value: unknown): value is string {
  return typeof value === 'string' && /^\/challenge\/[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}(?:\?.*)?$/i.test(value) && !value.startsWith('//');
}
