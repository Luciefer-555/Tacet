/**
 * PILOT_MODE=true (or 1) trims the mentor UI to the pilot flow: create a coding
 * challenge, share its link, and see the ranked list. Hidden features stay in the
 * code and their APIs keep working; the flag only changes what is shown.
 * Read on the server and sent to the client by /api/user/profile.
 */
export function isPilotMode(env: Record<string, string | undefined>): boolean {
  const value = (env.PILOT_MODE ?? '').trim().toLowerCase();
  return value === 'true' || value === '1';
}
