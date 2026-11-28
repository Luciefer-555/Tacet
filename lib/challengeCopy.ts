/** Student-facing challenge text and checks. Pure; safe in client code. */

export const CHALLENGE_UNAVAILABLE_MESSAGE =
  'This code is invalid, expired, or not available to you. Ask your mentor for a new link.';

const SHARE_CODE_FORMAT = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/;

/** Shape check only (8 characters from the share-code alphabet); access is decided by the server. */
export function isShareCodeFormat(code: string): boolean {
  return SHARE_CODE_FORMAT.test(code.trim().toUpperCase());
}
