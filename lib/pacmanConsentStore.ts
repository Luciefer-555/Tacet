/**
 * Where a candidate's answer to the consent screen is kept: on their own user
 * document, under one field, so a deletion that removes the user removes the
 * consent record with it and there is no second collection to forget.
 *
 * Only the three known switches are stored (`recordedConsent` drops everything
 * else), and the version is stored with them so a changed screen does not
 * inherit consent given to the previous one.
 */

import User from '@/models/user';
import { recordedConsent, type ConsentRecord } from '@/lib/pacman/consent';

interface ConsentHolder {
  pacmanConsent?: ConsentRecord | null;
}

export async function currentConsent(userId: string): Promise<ConsentRecord | null> {
  const user = await User.findById(userId).select('pacmanConsent').lean<ConsentHolder | null>();
  return user?.pacmanConsent ?? null;
}

export async function recordConsent(
  userId: string,
  given: Readonly<Record<string, unknown>>
): Promise<ConsentRecord> {
  const record = recordedConsent(given);
  await User.updateOne({ _id: userId }, { $set: { pacmanConsent: record } });
  return record;
}
