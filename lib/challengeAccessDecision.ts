export interface ChallengeAccessFacts {
  owner?: boolean;
  classMember?: boolean;
  unlocked?: boolean;
  unlockedShareCode?: string;
  shareCode?: string;
  hasCode?: boolean;
  revoked?: boolean;
  expired?: boolean;
  audienceAllowed?: boolean;
  visibility?: 'open' | 'restricted';
}

export type ChallengeViewerMode = 'student' | 'owner-preview' | null;

export function challengeViewerMode(facts: { student: boolean; owner: boolean }): ChallengeViewerMode {
  if (facts.student) return 'student';
  if (facts.owner) return 'owner-preview';
  return null;
}

// Class access is independent of sharing. Share unlocks are invalidated on revocation
// (and when a new code replaces the one that granted access); expiry affects new unlocks only.
export function canAccessProblem(facts: ChallengeAccessFacts): boolean {
  if (facts.visibility === 'open') return true;
  if (facts.owner || facts.classMember) return true;
  if (!facts.unlocked || facts.revoked) return false;
  if (facts.unlockedShareCode && facts.shareCode && facts.unlockedShareCode !== facts.shareCode) return false;
  return true;
}

// Lifecycle and audience rules apply only when creating a new unlock.
export function canOpenShareCode(facts: ChallengeAccessFacts): boolean {
  if (facts.visibility === 'open') return true;
  return Boolean(facts.hasCode && !facts.revoked && !facts.expired && facts.audienceAllowed !== false);
}
