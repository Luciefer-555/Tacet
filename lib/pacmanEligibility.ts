/**
 * The under-18 gate, applied to a debate round.
 *
 * Registration already refuses an under-18 account and stores only
 * `adultVerifiedAt` (`lib/ageGate.ts`), with the date of birth discarded. This
 * reads that stamp rather than asking again, so there is one answer to the
 * question and no second place for it to drift.
 *
 * Accounts created before the gate existed have no stamp, so they are refused
 * here rather than assumed adult.
 */

import User from '@/models/user';

export async function adultVerified(userId: string): Promise<boolean> {
  const user = await User.findById(userId).select('adultVerifiedAt').lean<{ adultVerifiedAt?: Date | null } | null>();
  return Boolean(user?.adultVerifiedAt);
}
