/**
 * Access Utilities
 *
 * Helper functions for access checks that require database lookups.
 * These are separated from lib/access.ts (pure functions) to keep the pure/impure boundary.
 */

import ProblemUnlock from '@/models/problemUnlock';
import { Types } from 'mongoose';

/**
 * Check if a student has a valid share code unlock for a problem.
 * Returns the unlock status including whether it's revoked.
 */
export async function checkShareUnlock(userId: string, problemId: Types.ObjectId | string): Promise<{
  unlocked: boolean;
  shareCode?: string;
  revoked?: boolean;
}> {
  const unlock = await ProblemUnlock.findOne({ userId, problemId }).select('shareCode revoked').lean() as
    | { shareCode: string; revoked: boolean }
    | null;
  return {
    unlocked: Boolean(unlock),
    shareCode: unlock?.shareCode,
    revoked: unlock?.revoked ?? false,
  };
}
