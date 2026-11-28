/**
 * Access Utilities
 *
 * Helper functions for access checks that require database lookups.
 * These are separated from lib/access.ts (pure functions) to keep the pure/impure boundary.
 */

import { Types } from 'mongoose';
import ClassMembership from '@/models/classMembership';
import ProblemUnlock from '@/models/problemUnlock';

/**
 * Check if a student is an approved member of a class.
 */
export async function checkClassMembership(classId: Types.ObjectId | string, studentId: string): Promise<boolean> {
  const membership = await ClassMembership.exists({ classId, studentId, status: 'approved' });
  return Boolean(membership);
}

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