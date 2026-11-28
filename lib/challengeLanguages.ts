const SUPPORTED_CHALLENGE_LANGUAGES = ['java', 'c', 'cpp', 'python'] as const;

export function enabledLanguagesFor(problem: {
  enabledLanguages?: unknown;
  language?: unknown;
}): string[] {
  // Legacy coding problems stored one `language` value before enabledLanguages
  // existed. Keep that single-language contract for run, submit, and draft.
  const legacyDefault = typeof problem.language === 'string' ? problem.language : 'python';
  const configured = Array.isArray(problem.enabledLanguages) && problem.enabledLanguages.length > 0
    ? problem.enabledLanguages
    : [legacyDefault];
  return SUPPORTED_CHALLENGE_LANGUAGES.filter((language) => configured.includes(language));
}
