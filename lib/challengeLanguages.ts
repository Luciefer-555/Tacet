/**
 * The one list of languages a coding challenge may use.
 *
 * This list was previously copied into ten places — two models, four API
 * routes, three lib modules and the UI — which is why adding a language was a
 * scavenger hunt and why a route could accept a language a model would then
 * reject. Everything imports from here now, and `scripts/challenge-languages.test.mjs`
 * fails if a second copy appears.
 *
 * Function-signature grading is Java-only by construction (`buildJavaHarness`
 * in lib/submissionGrading.ts emits Java), so FUNCTION_GRADING_LANGUAGES is its
 * own, narrower list. Every other language is for stdin/stdout challenges.
 */

export const CHALLENGE_LANGUAGES = ['python', 'java', 'c', 'cpp', 'rust', 'javascript', 'typescript', 'go', 'csharp'] as const;

export type ChallengeLanguage = (typeof CHALLENGE_LANGUAGES)[number];

/**
 * What a submission may be written in. Shell is only for DevOps challenges
 * (D-77), so it is not among the languages a coding problem offers.
 */
export const SUBMISSION_LANGUAGES = [...CHALLENGE_LANGUAGES, 'shell'] as const;
export type SubmissionLanguage = (typeof SUBMISSION_LANGUAGES)[number];
export const SUBMISSION_LANGUAGE_VALUES: string[] = [...SUBMISSION_LANGUAGES];

/** Mutable copy, for Mongoose `enum` options and anything else needing string[]. */
export const CHALLENGE_LANGUAGE_VALUES: string[] = [...CHALLENGE_LANGUAGES];

/** The languages a function-signature challenge may use. The harness emits Java. */
export const FUNCTION_GRADING_LANGUAGES = ['java'] as const;

/** What a person sees. The version is part of the label because it changes grading. */
export const CHALLENGE_LANGUAGE_LABELS: Record<SubmissionLanguage, string> = {
  python: 'Python 3.8+',
  java: 'Java (OpenJDK 13+)',
  c: 'C (GCC 9.2+)',
  cpp: 'C++ (GCC 9.2+)',
  rust: 'Rust 1.40+',
  javascript: 'JavaScript (Node 26)',
  typescript: 'TypeScript 7.1',
  go: 'Go 1.27',
  csharp: 'C# (.NET 10)',
  shell: 'Shell (bash)',
};

/** A language id where the app shows it in capitals. */
export const shortLanguageName = (language: string) => (language === 'csharp' ? 'C#' : language.toUpperCase());

/** The message a route returns when a language is not one of these. */
export const LANGUAGE_ERROR = `Language must be one of: ${CHALLENGE_LANGUAGES.join(', ')}.`;

export function isChallengeLanguage(value: unknown): value is ChallengeLanguage {
  return typeof value === 'string' && (CHALLENGE_LANGUAGES as readonly string[]).includes(value);
}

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
  return SUBMISSION_LANGUAGES.filter((language) => configured.includes(language));
}
