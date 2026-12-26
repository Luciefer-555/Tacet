/**
 * Run the pilot problems' ports in real E2B and record the ones that pass.
 * A port is problems/library-src/<slug>/reference.<ext> and starter.<ext>; the
 * expected outputs are the ones build.py got from reference.py. A port passes
 * when its reference prints every stored output and its starter does not.
 * Only then is its hash written to verified.json, and only then does build.py
 * offer the language.
 *
 * One sandbox per language, so it is billed four times. It reads the E2B key
 * from the environment and prints no key and no expected output:
 *
 *   node --env-file=.env.local --import ./scripts/register-loader.mjs --experimental-strip-types scripts/problem-library/verify-ports.mjs --allow
 *   python scripts/problem-library/build.py
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { outputsMatch } from '../../lib/runner/policy.ts';

export const PORT_EXTENSIONS = { javascript: 'js', typescript: 'ts', go: 'go', csharp: 'cs' };

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SOURCES = path.join(ROOT, 'problems', 'library-src');

const unix = (text) => text.replace(/\r\n/g, '\n');
const read = (file) => (existsSync(file) ? unix(readFileSync(file, 'utf8')) : null);

/** What was verified. build.py computes the same digest (port_hash). */
export function portHash(reference, starter, testCases) {
  const cases = testCases.map((testCase) => `${testCase.input}\u0001${testCase.expectedOutput}`).join('\u0002');
  return createHash('sha256').update([unix(reference), unix(starter), cases].join('\u0000'), 'utf8').digest('hex');
}

export function readPort(slug, language) {
  const folder = path.join(SOURCES, slug);
  const extension = PORT_EXTENSIONS[language];
  const record = read(path.join(folder, 'verified.json'));
  return {
    reference: read(path.join(folder, `reference.${extension}`)),
    starter: read(path.join(folder, `starter.${extension}`)),
    verified: record ? JSON.parse(record)[language] ?? null : null,
  };
}

const clean = (result) => result.exitCode === 0 && !result.timedOut && !result.compileError && !result.outputLimited;

/** Every reference on every case, and every starter on the first one, in one sandbox. */
export async function verifyPorts({ language, entries, run }) {
  const programs = entries.flatMap(({ reference, starter, problem }) => [
    ...problem.testCases.map((testCase) => ({ code: reference, stdin: testCase.input })),
    { code: starter, stdin: problem.testCases[0].input },
  ]);
  const results = await run({ language, programs });
  let at = 0;
  return entries.map(({ slug, reference, starter, problem }) => {
    const cases = problem.testCases.length;
    const matches = (result, testCase) => clean(result) && outputsMatch(result.stdout, testCase.expectedOutput);
    const passed = problem.testCases.filter((testCase, index) => matches(results[at + index], testCase)).length;
    const first = results[at + cases];
    // A starter that does not compile fails for the wrong reason: a student could not run it.
    const starterFails = !first.compileError && !matches(first, problem.testCases[0]);
    const failure = results.slice(at, at + cases + 1).find((result) => result.compileError);
    at += cases + 1;
    const hash = passed === cases && starterFails ? portHash(reference, starter, problem.testCases) : null;
    return { slug, passed, cases, starterFails, hash, ...(failure ? { compile: failure.stderr.slice(0, 600) } : {}) };
  });
}

export function portEntries(language) {
  return readdirSync(SOURCES).sort().flatMap((slug) => {
    const { reference, starter } = readPort(slug, language);
    if (!reference || !starter) return [];
    const problem = JSON.parse(readFileSync(path.join(ROOT, 'problems', 'pilot', `${slug}.json`), 'utf8'));
    return [{ slug, problem, reference, starter }];
  });
}

export function recordPort(slug, language, hash) {
  const file = path.join(SOURCES, slug, 'verified.json');
  const record = JSON.parse(read(file) ?? '{}');
  if (hash) record[language] = hash;
  else delete record[language];
  writeFileSync(file, `${JSON.stringify(record, Object.keys(record).sort(), 2)}\n`);
}

/** Verify and record the named languages (all four by default). Returns whether every port passed. */
export async function verifyAll({ run, languages = Object.keys(PORT_EXTENSIONS), record = true, log = console.log }) {
  let ok = true;
  for (const language of languages) {
    const started = Date.now();
    const entries = portEntries(language);
    for (const outcome of await verifyPorts({ language, entries, run })) {
      if (record) recordPort(outcome.slug, language, outcome.hash);
      if (!outcome.hash) ok = false;
      log(`${outcome.hash ? 'PASS' : 'FAIL'} ${language.padEnd(10)} ${outcome.slug.padEnd(28)} ${outcome.passed}/${outcome.cases} cases, starter ${outcome.starterFails ? 'fails' : 'DOES NOT FAIL'}${outcome.compile ? `\n${outcome.compile}` : ''}`);
    }
    log(`${language}: ${entries.length} ports in ${Math.round((Date.now() - started) / 1000)} s, one sandbox`);
  }
  return ok;
}

async function main(argv) {
  if (!argv.includes('--allow')) throw new Error('Pass --allow after approving real E2B sandbox use (it is billed).');
  const { runnerFromEnv } = await import('../../lib/runner/index.ts');
  const runner = runnerFromEnv(process.env);
  const wanted = argv.filter((argument) => argument in PORT_EXTENSIONS);
  process.exitCode = (await verifyAll({ run: (request) => runner.runTests(request), ...(wanted.length ? { languages: wanted } : {}) })) ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(/--allow|E2B_API_KEY is not set/.test(String(error?.message)) ? error.message : `Verification failed (${error?.kind ?? error?.name ?? 'error'}).`);
    process.exitCode = 1;
  });
}
