import { randomBytes } from 'node:crypto';

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const DIGITS = '0123456789';

/** @returns {string} */
export function generateProfileId() {
  const letters = Array.from({ length: 3 }, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join('');
  const digits = Array.from({ length: 3 }, () => DIGITS[Math.floor(Math.random() * DIGITS.length)]).join('');
  return `tacet@${letters}${digits}`;
}

/** @returns {string} */
export function generateCompanyId() {
  return `COMP_${randomBytes(24).toString('hex')}`;
}
