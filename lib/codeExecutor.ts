const MAX_JUDGE0_RESPONSE_BYTES = 256 * 1024;

/**
 * The Judge0 endpoint, or null when none is configured. There is no fallback in
 * any environment: student code goes only to a Judge0 the operator controls,
 * never to a public one.
 */
export function judge0UrlForEnv(env: Record<string, string | undefined>): string | null {
  const url = env.JUDGE0_URL?.trim();
  return url ? url : null;
}

const DEFAULT_JUDGE0_AUTH_HEADER = 'X-Auth-Token'; // Judge0's AUTHN_HEADER default
const HEADER_NAME = /^[A-Za-z0-9-]{1,64}$/;

/**
 * Headers for Judge0 calls. When JUDGE0_AUTH_TOKEN is set it is sent in
 * JUDGE0_AUTH_HEADER (default X-Auth-Token), matching Judge0's AUTHN_TOKEN /
 * AUTHN_HEADER. Production requires the token: returns null, and callers refuse
 * to execute, rather than calling an unauthenticated sandbox.
 */
export function judge0RequestHeaders(env: Record<string, string | undefined>): Record<string, string> | null {
  const token = env.JUDGE0_AUTH_TOKEN?.trim();
  if (!token) return env.NODE_ENV === 'production' ? null : { 'Content-Type': 'application/json' };
  const header = env.JUDGE0_AUTH_HEADER?.trim() || DEFAULT_JUDGE0_AUTH_HEADER;
  if (!HEADER_NAME.test(header)) return null;
  return { 'Content-Type': 'application/json', [header]: token };
}

const DEFAULT_JUDGE0_CONCURRENCY = 4;
const MAX_JUDGE0_CONCURRENCY = 16;

/** Test cases one Run/Submit may send to Judge0 at once (JUDGE0_MAX_CONCURRENCY, 1-16, default 4). */
export function judge0MaxConcurrency(env: Record<string, string | undefined>): number {
  const configured = Number(env.JUDGE0_MAX_CONCURRENCY);
  return Number.isInteger(configured) && configured >= 1 && configured <= MAX_JUDGE0_CONCURRENCY
    ? configured
    : DEFAULT_JUDGE0_CONCURRENCY;
}

export const CODE_EXECUTION_LIMITS = Object.freeze({
  cpu_time_limit: 2,
  cpu_extra_time: 0.5,
  wall_time_limit: 5,
  memory_limit: 128000,
  stack_limit: 64000,
  max_processes_and_or_threads: 32,
  max_file_size: 1024,
  enable_network: false,
});
export const MAX_EXECUTION_OUTPUT_CHARS = 64 * 1024;

/** Raised for a language with no Judge0 id. It is never run as another language. */
export class UnsupportedLanguageError extends Error {
  constructor(language: string) {
    super(`Unsupported language for code execution: ${JSON.stringify(String(language).slice(0, 32))}`);
    this.name = 'UnsupportedLanguageError';
  }
}

export function judge0LanguageId(language: string): number {
  // Own keys only, so "constructor" or "__proto__" are not mistaken for a language.
  if (!Object.hasOwn(JUDGE0_LANGUAGE_IDS, language)) throw new UnsupportedLanguageError(language);
  return JUDGE0_LANGUAGE_IDS[language];
}

export function judge0SubmissionPayload(language: string, code: string, stdin = '') {
  return {
    source_code: code,
    language_id: judge0LanguageId(language),
    stdin,
    ...CODE_EXECUTION_LIMITS,
  };
}

function boundedOutput(value: unknown): string {
  const output = typeof value === 'string' ? value.trimEnd() : '';
  return output.length > MAX_EXECUTION_OUTPUT_CHARS
    ? `${output.slice(0, MAX_EXECUTION_OUTPUT_CHARS)}\n[output truncated]`
    : output;
}

/**
 * Judge0 CE language ids. Every language in CHALLENGE_LANGUAGES needs one here or
 * a submission is accepted and then cannot run; scripts/challenge-languages.test.mjs
 * checks both directions.
 */
export const JUDGE0_LANGUAGE_IDS: Record<string, number> = {
  python: 71, // Python 3.8.1
  java: 62, // OpenJDK 13.0.1
  c: 50, // GCC 9.2.0
  cpp: 54, // G++ 9.2.0
  rust: 73, // Rust 1.40.0
};

export async function executeSnippet(
  language: string,
  code: string,
  stdin: string = ''
): Promise<{ output: string; stderr: string; time: number | null; memory: number | null; statusId: number | null }> {
  const judge0Url = judge0UrlForEnv(process.env);
  const headers = judge0RequestHeaders(process.env);
  if (!judge0Url) {
    throw new Error('Code execution is not configured: JUDGE0_URL is not set.');
  }
  if (!headers) {
    throw new Error('Code execution is not configured: the Judge0 auth token is missing or invalid.');
  }
  // Before the request, so an unmapped language never reaches Judge0 at all.
  const payload = judge0SubmissionPayload(language, code, stdin ?? '');
  // All untrusted code runs through Judge0 with explicit per-submission limits.
  const judgeRes = await fetch(judge0Url, {
    method: 'POST',
    headers,
    signal: AbortSignal.timeout(20_000),
    body: JSON.stringify(payload),
  });

  if (!judgeRes.ok) {
    throw new Error(`Code execution service returned ${judgeRes.status}`);
  }

  const contentLength = Number(judgeRes.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > MAX_JUDGE0_RESPONSE_BYTES) {
    throw new Error('Code execution response exceeded the size limit.');
  }
  const reader = judgeRes.body?.getReader();
  if (!reader) throw new Error('Code execution returned an empty response.');
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_JUDGE0_RESPONSE_BYTES) {
      await reader.cancel();
      throw new Error('Code execution response exceeded the size limit.');
    }
    chunks.push(value);
  }
  const responseBytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    responseBytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const judgeResult = JSON.parse(new TextDecoder().decode(responseBytes));
  const output = boundedOutput(judgeResult.stdout ?? judgeResult.compile_output ?? judgeResult.message);
  const stderr = boundedOutput(judgeResult.stderr);
  const time = judgeResult.time != null ? parseFloat(judgeResult.time) : null;
  const memory = judgeResult.memory != null ? Number(judgeResult.memory) : null;
  const statusId = Number.isInteger(judgeResult.status?.id) ? Number(judgeResult.status.id) : null;

  return { output, stderr, time, memory, statusId };
}
