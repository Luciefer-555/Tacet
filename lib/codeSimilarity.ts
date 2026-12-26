/**
 * Similarity flagging (spec 2).
 *
 * Two submissions to the same challenge are compared on normalised token
 * k-grams, so renaming variables, reformatting and rewriting comments do not
 * hide a copy. Pure: no database, no network, no execution.
 *
 * It only ever flags for a human to look at. Nothing here rejects a
 * submission, changes a score or records a penalty: a high score is a reason
 * for a mentor to read two programs side by side, not a verdict. Similar
 * answers to a small exercise are normal, which is why short programs are not
 * reported at all.
 */

/** At or above this, a pair is worth a mentor's eyes. Not a threshold for any action. */
export const SIMILARITY_FLAG_THRESHOLD = 0.6;

/** Below this many distinct k-grams a program carries no signal, so it is skipped. */
const MIN_FINGERPRINT_SIZE = 8;

/**
 * Tokens per k-gram. Longer than a plain-token comparison would need, because
 * these tokens are structural: with identifiers canonicalised, short runs
 * repeat across every correct answer.
 */
const K = 9;

const LINE_COMMENT: Record<string, RegExp[]> = {
  python: [/#.*$/gm],
  java: [/\/\/.*$/gm],
  c: [/\/\/.*$/gm],
  cpp: [/\/\/.*$/gm],
  rust: [/\/\/.*$/gm],
  javascript: [/\/\/.*$/gm],
  typescript: [/\/\/.*$/gm],
  go: [/\/\/.*$/gm],
  csharp: [/\/\/.*$/gm],
};

const BLOCK_COMMENT = /\/\*[\s\S]*?\*\//g;
const PYTHON_DOCSTRING = /("""[\s\S]*?"""|'''[\s\S]*?''')/g;
/** Any quoted literal. The contents are replaced, so wording cannot drive a score. */
const STRING_LITERAL = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g;

/**
 * Comments, string contents and formatting removed. What is left is the shape
 * of the program: its identifiers, numbers and operators.
 */
export function normaliseCode(code: string, language: string): string {
  let text = String(code ?? '');
  if (language === 'python') text = text.replace(PYTHON_DOCSTRING, '""');
  text = text.replace(BLOCK_COMMENT, ' ');
  for (const pattern of LINE_COMMENT[language] ?? [/\/\/.*$/gm, /#.*$/gm]) {
    text = text.replace(pattern, ' ');
  }
  text = text.replace(STRING_LITERAL, '""');
  return text.replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
}

const TOKEN = /[A-Za-z_][A-Za-z_0-9]*|[0-9]+(?:\.[0-9]+)?|[+\-*/%=!<>&|^~]+|[()[\]{},;:.]/g;

/**
 * Words that carry meaning in their own right across the pilot's languages.
 * Everything else that looks like a name is a name the student chose, and a
 * name a student chose is exactly what a copy changes.
 */
const KEYWORDS = new Set([
  'and', 'as', 'assert', 'auto', 'await', 'bool', 'break', 'byte', 'case', 'catch', 'char', 'class',
  'const', 'continue', 'def', 'default', 'del', 'do', 'double', 'elif', 'else', 'enum', 'except',
  'extends', 'false', 'final', 'finally', 'float', 'fn', 'for', 'from', 'global', 'if', 'impl',
  'import', 'in', 'include', 'int', 'interface', 'is', 'lambda', 'let', 'long', 'loop', 'match',
  'mod', 'mut', 'new', 'nonlocal', 'none', 'not', 'null', 'or', 'pass', 'private', 'pub', 'public',
  'raise', 'return', 'self', 'short', 'static', 'struct', 'super', 'switch', 'this', 'throw',
  'throws', 'trait', 'true', 'try', 'typedef', 'union', 'unsigned', 'use', 'using', 'var', 'void',
  'where', 'while', 'with', 'yield',
]);

/**
 * The normalised program as a structural token list: keywords and operators as
 * written, every name the student chose reduced to `ID` and every literal
 * number to `N`.
 *
 * That is the point of the comparison. Renaming variables and functions is the
 * cheapest way to disguise a copy, so a comparison that keeps names sees two
 * unrelated programs where there is one. The cost is that short programs with
 * the same obvious shape look identical, which is why anything too short to
 * carry signal is never reported (see `comparePairs`) and why a score is only
 * ever a reason for a mentor to read both programs.
 */
export function tokenise(code: string, language: string): string[] {
  const raw = normaliseCode(code, language).match(TOKEN) ?? [];
  return raw.map((token) => {
    if (/^[0-9]/.test(token)) return 'N';
    if (!/^[A-Za-z_]/.test(token)) return token;
    return KEYWORDS.has(token.toLowerCase()) ? token.toLowerCase() : 'ID';
  });
}

/** The set of token k-grams, as joined strings. Order within a k-gram matters. */
export function fingerprint(code: string, language: string): Set<string> {
  const tokens = tokenise(code, language);
  const grams = new Set<string>();
  for (let index = 0; index + K <= tokens.length; index += 1) {
    grams.add(tokens.slice(index, index + K).join('\u0000'));
  }
  return grams;
}

function jaccard(left: Set<string>, right: Set<string>): number {
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  const [smaller, larger] = left.size <= right.size ? [left, right] : [right, left];
  for (const gram of smaller) if (larger.has(gram)) shared += 1;
  const union = left.size + right.size - shared;
  return union === 0 ? 0 : shared / union;
}

/** 0 to 1. Symmetric. 1 only for programs with the same normalised tokens. */
export function similarityOf(left: string, right: string, language: string): number {
  return jaccard(fingerprint(left, language), fingerprint(right, language));
}

export interface SimilarityCandidate {
  submissionId: string;
  studentId: string;
  code: string;
  language: string;
}

export interface SimilarityPair {
  score: number;
  studentIds: [string, string];
  submissionIds: [string, string];
}

/**
 * Every pair of students whose submissions to one challenge are similar enough
 * to be worth reading side by side, highest first.
 *
 * One finding per pair of students, never per pair of submissions: a student
 * who submitted three times is one person, and three rows about them would
 * bury the pair that matters. Different languages are not compared — the same
 * text in two languages is not evidence of anything. Programs too short to
 * carry signal are left out entirely.
 */
export function comparePairs(candidates: SimilarityCandidate[]): SimilarityPair[] {
  // Fingerprinted once each, so n submissions cost n normalisations rather than n².
  const prepared = (candidates ?? [])
    .map((candidate) => ({
      submissionId: String(candidate.submissionId),
      studentId: String(candidate.studentId),
      language: String(candidate.language ?? ''),
      grams: fingerprint(candidate.code ?? '', String(candidate.language ?? '')),
    }))
    .filter((candidate) => candidate.grams.size >= MIN_FINGERPRINT_SIZE);

  const best = new Map<string, SimilarityPair>();

  for (let i = 0; i < prepared.length; i += 1) {
    for (let j = i + 1; j < prepared.length; j += 1) {
      const left = prepared[i];
      const right = prepared[j];
      if (left.studentId === right.studentId) continue;
      if (left.language !== right.language) continue;

      const score = jaccard(left.grams, right.grams);
      if (score < SIMILARITY_FLAG_THRESHOLD) continue;

      // One row per pair of students: their most similar pair of submissions.
      const key = [left.studentId, right.studentId].sort().join('|');
      const existing = best.get(key);
      if (existing && existing.score >= score) continue;
      best.set(key, {
        score,
        studentIds: [left.studentId, right.studentId],
        submissionIds: [left.submissionId, right.submissionId],
      });
    }
  }

  return [...best.values()].sort((left, right) => right.score - left.score);
}
