/**
 * Pure decision rule for open-problem access.
 * No @/ imports - safe to unit-test directly in plain Node.js.
 *
 * Open problems are accessible ONLY when emailVerified is explicitly true.
 * Missing, undefined, or false means NOT verified (fail closed).
 */
export function isOpenProblemAccessible(emailVerified?: boolean): boolean {
  return emailVerified === true;
}
