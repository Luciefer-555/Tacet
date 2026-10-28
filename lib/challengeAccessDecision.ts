export interface ChallengeAccessFacts {
  owner?: boolean;
  classMember?: boolean;
  unlocked?: boolean;
  hasCode?: boolean;
  revoked?: boolean;
  expired?: boolean;
  audienceAllowed?: boolean;
}

// Existing unlocks remain valid after a link expires or is revoked.
export function canAccessProblem(facts: ChallengeAccessFacts): boolean {
  return Boolean(facts.owner || facts.classMember || facts.unlocked);
}

// Lifecycle and audience rules apply only when creating a new unlock.
export function canOpenShareCode(facts: ChallengeAccessFacts): boolean {
  return Boolean(facts.hasCode && !facts.revoked && !facts.expired && facts.audienceAllowed !== false);
}
