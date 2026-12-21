/**
 * Shared checks for the problem library (problems/pilot/, built from
 * problems/library-src/ by scripts/problem-library/build.py).
 *
 * For every problem, and for every stage of a staged problem, the library
 * promises three things, and these checks are what make the promise true:
 *
 * - the reference solution passes every one of its own cases (run through the
 *   seeder's own verifier, so this is the same check `npm run seed:open` makes);
 * - the starter code fails, so a student cannot pass by pressing Submit;
 * - a "lazy wrong solution" fixture, which passes at least one visible case,
 *   fails at least one hidden case. That is the realistic threat: code that
 *   looks right on the examples and is wrong on the hidden ones.
 *
 * Everything runs on the local CPython in isolated mode (`-I`), exactly like
 * verifyReference.mjs. Judge0's Python 3.8 is not contacted, so nothing here
 * proves behaviour on Judge0 itself; the Python 3.8 check is syntax-only.
 */

import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { OpenProblemInputSchema } from '../seed-open-problems/schema.mjs';
import { outputMatches } from '../seed-open-problems/verifyReference.mjs';

export const PILOT_DIR = resolve(process.cwd(), 'problems', 'pilot');

/** A stage's input is capped at 32 KiB by lib/problemStages.ts; the library keeps every case under it. */
export const MAX_CASE_INPUT_BYTES = 32 * 1024;
/** The smallest input the library counts as a "large" case. */
export const MIN_LARGE_INPUT_BYTES = 4 * 1024;

const PYTHON = () => process.env.TACET_PYTHON || 'python';
const RUN_TIMEOUT_MS = 20_000;

export function loadLibraryProblem(slug) {
  const raw = JSON.parse(readFileSync(join(PILOT_DIR, `${slug}.json`), 'utf8'));
  return { raw, parsed: OpenProblemInputSchema.parse(raw) };
}

/**
 * Every gradable unit of a problem: the problem itself when it has no stages,
 * otherwise each stage, paired with that unit's library metadata.
 */
export function gradableUnits(raw) {
  if (raw.stages?.length) {
    return raw.stages.map((stage, index) => ({
      label: `stage ${index + 1} (${stage.title})`,
      testCases: stage.testCases,
      starter: stage.starterCode.python,
      reference: stage.referenceSolution,
      meta: raw.library.stages[index],
    }));
  }
  return [{
    label: 'problem',
    testCases: raw.testCases,
    starter: raw.starterCode.python,
    reference: raw.referenceSolution,
    meta: raw.library,
  }];
}

export function runPython(code, stdin) {
  return new Promise((resolvePromise) => {
    const dir = mkdtempSync(join(tmpdir(), 'tacet-library-'));
    const file = join(dir, 'solution.py');
    writeFileSync(file, code, 'utf8');
    const child = spawn(PYTHON(), ['-I', file], { cwd: dir });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill(), RUN_TIMEOUT_MS);
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('close', (status) => {
      clearTimeout(timer);
      rmSync(dir, { recursive: true, force: true });
      resolvePromise({ status, stdout: stdout.split('\r\n').join('\n'), stderr });
    });
    child.stdin.end(stdin ?? '');
  });
}

async function passes(code, testCase) {
  const run = await runPython(code, testCase.input);
  return run.status === 0 && outputMatches(run.stdout, testCase.expectedOutput);
}

/** Index of the first case the code fails, or -1 when it passes them all. */
export async function firstFailure(code, cases) {
  for (const [index, testCase] of cases.entries()) {
    if (!(await passes(code, testCase))) return index;
  }
  return -1;
}

/** Index of the first case the code passes, or -1 when it fails them all. */
export async function firstPass(code, cases) {
  for (const [index, testCase] of cases.entries()) {
    if (await passes(code, testCase)) return index;
  }
  return -1;
}

/**
 * Python 3.8 compatibility, as far as it can be checked without a 3.8
 * interpreter: the grammar (ast.parse with feature_version=(3, 8)) and a list
 * of standard-library names added after 3.8 that the grammar cannot see.
 * Returns one message per offending source, empty when everything is clean.
 */
export function python38Problems(sources) {
  const checker = [
    'import ast, json, re, sys',
    'BANNED = [r"\\.removeprefix\\(", r"\\.removesuffix\\(", r"math\\.lcm\\(", r"math\\.nextafter\\(", r"functools\\.cache\\b",',
    '          r"\\bzip\\([^)]*strict\\s*=", r"\\.bit_count\\(", r"statistics\\.correlation\\(", r"itertools\\.pairwise\\(", r"\\bmatch\\s+\\w+\\s*:"]',
    'out = []',
    'for name, src in json.load(sys.stdin):',
    '    try:',
    '        ast.parse(src, feature_version=(3, 8))',
    '    except SyntaxError as error:',
    '        out.append("%s: not Python 3.8 syntax: %s" % (name, error.msg))',
    '    for pattern in BANNED:',
    '        if re.search(pattern, src):',
    '            out.append("%s: uses %s, added after Python 3.8" % (name, pattern))',
    'print(json.dumps(out))',
  ].join('\n');
  const result = spawnSync(PYTHON(), ['-I', '-c', checker], { input: JSON.stringify(sources), encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`python 3.8 checker failed: ${result.stderr}`);
  return JSON.parse(result.stdout);
}

/** Byte length of a case input, the unit lib/problemStages.ts caps. */
export function inputBytes(testCase) {
  return Buffer.byteLength(testCase.input, 'utf8');
}
