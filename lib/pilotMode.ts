import { isWorkspaceKind } from './workspace';

/**
 * PILOT_MODE=true (or 1) trims the mentor UI to the pilot flow: create a coding
 * challenge, share its link, and see the ranked list. Hidden features stay in the
 * code. The server enforces the creation part with pilotCreationRefusal below;
 * the rest only changes what is shown, from the value /api/user/profile sends.
 */
export function isPilotMode(env: Record<string, string | undefined>): boolean {
  const value = (env.PILOT_MODE ?? '').trim().toLowerCase();
  return value === 'true' || value === '1';
}

/**
 * The refusal for a mentor creating anything but a coding challenge while the
 * pilot flag is on, or null when the creation is allowed. Companies are not
 * limited. `kind` is the raw request value, so a missing or unknown format is
 * refused too. Multi-file templates are coding challenges the pilot leaves out.
 * Every route that creates a problem calls this after requireAuth.
 */
export function pilotCreationRefusal(role: string, kind: unknown, env: Record<string, string | undefined>, templateKind?: unknown) {
  if (role !== 'mentor' || !isPilotMode(env) || (kind === 'coding' && !isWorkspaceKind(templateKind))) return null;
  return {
    status: 403,
    body: { success: false, code: 'PILOT_MODE', error: 'During the pilot, mentors can create a coding challenge only.' },
  };
}
