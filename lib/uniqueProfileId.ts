import User from '@/models/user';
import { generateProfileId } from './registrationHelpers.mjs';

export async function generateUniqueProfileId(): Promise<string> {
  let profileId = generateProfileId();
  let attempts = 0;

  while (attempts < 10) {
    // Awaits in sequence on purpose: bounded to 10 tries and each try depends on the last.
    const exists = await User.exists({ profileId });
    if (!exists) {
      return profileId;
    }
    profileId = generateProfileId();
    attempts += 1;
  }

  throw new Error('Failed to generate a unique profile ID. Please try again.');
}
