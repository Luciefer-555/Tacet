import { randomBytes } from 'node:crypto';

export const SHARE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function generateShareCode(bytes = randomBytes): string {
  const ceiling = 256 - (256 % SHARE_ALPHABET.length);
  let result = '';
  while (result.length < 8) {
    for (const byte of bytes(16)) {
      if (byte < ceiling) result += SHARE_ALPHABET[byte % SHARE_ALPHABET.length];
      if (result.length === 8) break;
    }
  }
  return result;
}

export function isSafeChallengeReturnPath(value: unknown): value is string {
  return typeof value === 'string' && /^\/challenge\/[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}(?:\?.*)?$/i.test(value) && !value.startsWith('//');
}
