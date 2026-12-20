/**
 * Real E2B checks for the code runner. Opt-in only: it creates real sandboxes,
 * which cost money, so it needs --allow and E2B_API_KEY, and nothing in CI or
 * the unit suite runs it. It never loads env files itself; pass the key through
 * the environment, for example with Node's --env-file:
 *
 *   node --env-file=.env.local --import ./scripts/register-loader.mjs --experimental-strip-types scripts/e2b-smoke.mjs --allow
 *
 * Flags:
 *   --allow              required; records that you approved real sandbox use
 *   --toolchains         also report which compilers the template has
 *   --template <name>    run against another template (e.g. base, to see what the default has)
 *
 * Output is check names, PASS/FAIL, timings and versions. It never prints the
 * key, a provider error message, or a reference solution's expected outputs.
 */
import { pathToFileURL } from 'node:url';
import { readFile } from 'node:fs/promises';
import { outputsMatch, runnerFromEnv } from '../lib/runner/index.ts';

const NETWORK_PROBE = [
  'import socket',
  'try:',
  '    connection = socket.create_connection(("1.1.1.1", 443), timeout=3)',
  '    connection.close()',
  '    print("EGRESS")',
  'except OSError:',
  '    print("BLOCKED")',
].join('\n');

const cleanRun = (result) => result && result.exitCode === 0 && !result.timedOut && !result.compileError && !result.outputLimited;
const printed = (expected) => ([result]) => cleanRun(result) && outputsMatch(result.stdout, expected);

export const e2bSmokeCases = [
  { name: 'pass', language: 'python', code: 'print(6 * 7)', check: printed('42') },
  { name: 'wrong-answer', language: 'python', code: 'print(41)', check: ([result]) => cleanRun(result) && !outputsMatch(result.stdout, '42') },
  { name: 'runtime-error', language: 'python', code: 'raise SystemExit(3)', check: ([result]) => result?.exitCode === 3 && !result.timedOut },
  { name: 'infinite-loop', language: 'python', code: 'while True:\n    pass', check: ([result]) => result?.timedOut === true },
  { name: 'compile-error', language: 'c', code: 'int main( { return 0; }', check: ([result]) => result?.compileError === true },
  { name: 'output-flood', language: 'python', code: "import sys\nsys.stdout.write('x' * (1024 * 1024))", check: ([result]) => result?.outputLimited === true },
  { name: 'network-blocked', language: 'python', code: NETWORK_PROBE, check: printed('BLOCKED') },
  { name: 'c', language: 'c', code: '#include <stdio.h>\nint main(void) { printf("%d\\n", 6 * 7); return 0; }', check: printed('42') },
  { name: 'cpp', language: 'cpp', code: '#include <iostream>\nint main() { std::cout << 6 * 7 << std::endl; }', check: printed('42') },
  { name: 'java', language: 'java', code: 'public class Main { public static void main(String[] a) { System.out.println(6 * 7); } }', check: printed('42') },
  { name: 'rust', language: 'rust', code: 'fn main() { println!("{}", 6 * 7); }', check: printed('42') },
  { name: 'sql', language: 'sql', code: 'CREATE TABLE t (n INTEGER); INSERT INTO t VALUES (6), (7); SELECT n * 7 FROM t WHERE n = 6;', check: printed('42') },
];

/** One pilot problem per language the pilot declares, run as a whole submission (one sandbox). */
const PILOT_PROBLEMS = ['ml-relu.json', 'rust-caret-range-pick.json'];

const TOOLCHAIN_PROBE = [
  'import shutil, subprocess',
  'for name, args in [("python3", ["--version"]), ("gcc", ["--version"]), ("g++", ["--version"]), ("javac", ["-version"]), ("java", ["-version"]), ("rustc", ["--version"]), ("sqlite3", ["--version"])]:',
  '    path = shutil.which(name)',
  '    if not path:',
  '        print(f"{name}: MISSING")',
  '        continue',
  '    done = subprocess.run([path, *args], capture_output=True, text=True)',
  '    line = (done.stdout or done.stderr).strip().splitlines()[0] if (done.stdout or done.stderr).strip() else "present"',
  '    print(f"{name}: {line}")',
].join('\n');

export function judgeSmokeCase(smokeCase, results) {
  try {
    return Boolean(smokeCase.check(results));
  } catch {
    return false;
  }
}

/** Sandbox seconds times the stated per-second rates. The rates are inputs, not facts this script knows. */
export function estimateCostUsd({ sandboxSeconds, vcpus, memoryGiB, vcpuUsdPerSecond, gibUsdPerSecond }) {
  return sandboxSeconds * (vcpus * vcpuUsdPerSecond + memoryGiB * gibUsdPerSecond);
}

function flagValue(argv, name) {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : undefined;
}

export async function runE2bSmoke({ argv = process.argv.slice(2), env = process.env, run } = {}) {
  if (!argv.includes('--allow')) throw new Error('Pass --allow after approving real E2B sandbox use (it is billed).');
  if (!env.E2B_API_KEY?.trim()) throw new Error('E2B_API_KEY is not set in the environment.');
  const template = flagValue(argv, '--template');
  const runTests = run ?? ((request) => runnerFromEnv({ ...env, ...(template ? { E2B_TEMPLATE: template } : {}) }).runTests(request));

  const report = { checks: [], pilot: [], toolchains: null };
  for (const smokeCase of e2bSmokeCases) {
    const started = Date.now();
    let passed = false;
    let failure = null;
    try {
      const results = await runTests({ language: smokeCase.language, programs: [{ code: smokeCase.code, stdin: '' }] });
      passed = judgeSmokeCase(smokeCase, results);
      if (!passed) {
        const [result] = results;
        failure = result ? `exit=${result.exitCode} timedOut=${result.timedOut} compileError=${result.compileError} outputLimited=${result.outputLimited}` : 'no result';
      }
    } catch (error) {
      failure = error?.name === 'RunnerError' ? `runner: ${error.kind}` : 'error';
    }
    report.checks.push({ name: smokeCase.name, language: smokeCase.language, passed, ms: Date.now() - started, failure });
  }

  for (const file of PILOT_PROBLEMS) {
    const problem = JSON.parse(await readFile(new URL(`../problems/pilot/${file}`, import.meta.url), 'utf8'));
    const cases = problem.testCases ?? [];
    const started = Date.now();
    let passedCases = 0;
    let failure = null;
    try {
      const results = await runTests({
        language: problem.referenceLanguage,
        programs: cases.map((testCase) => ({ code: problem.referenceSolution, stdin: testCase.input ?? '' })),
      });
      passedCases = results.filter((result, index) => cleanRun(result) && outputsMatch(result.stdout, cases[index].expectedOutput)).length;
    } catch (error) {
      failure = error?.name === 'RunnerError' ? `runner: ${error.kind}` : 'error';
    }
    report.pilot.push({ name: file, language: problem.referenceLanguage, cases: cases.length, passedCases, passed: cases.length > 0 && passedCases === cases.length, ms: Date.now() - started, failure });
  }

  if (argv.includes('--toolchains')) {
    try {
      const [result] = await runTests({ language: 'python', programs: [{ code: TOOLCHAIN_PROBE, stdin: '' }] });
      report.toolchains = cleanRun(result) ? result.stdout.trim().split('\n') : [`probe failed: exit=${result?.exitCode}`];
    } catch (error) {
      report.toolchains = [error?.name === 'RunnerError' ? `probe failed: runner ${error.kind}` : 'probe failed'];
    }
  }
  return report;
}

async function main() {
  const env = process.env;
  const report = await runE2bSmoke({ env });
  console.log(`Template: ${flagValue(process.argv, '--template') ?? env.E2B_TEMPLATE ?? 'tacet-runner'}`);
  for (const check of report.checks) {
    console.log(`${check.passed ? 'PASS' : 'FAIL'} ${check.name.padEnd(16)} ${check.language.padEnd(7)} ${String(check.ms).padStart(6)} ms${check.failure ? `  (${check.failure})` : ''}`);
  }
  for (const pilot of report.pilot) {
    console.log(`${pilot.passed ? 'PASS' : 'FAIL'} pilot ${pilot.name} (${pilot.language}) ${pilot.passedCases}/${pilot.cases} cases in one sandbox, ${pilot.ms} ms${pilot.failure ? `  (${pilot.failure})` : ''}`);
  }
  if (report.toolchains) {
    console.log('Toolchains:');
    for (const line of report.toolchains) console.log(`  ${line}`);
  }

  // Billing is per second of sandbox life. A pilot run is one whole submission,
  // so its wall time is a fair upper estimate of one submission's sandbox time.
  const vcpus = Number(env.E2B_SMOKE_VCPUS ?? 2);
  const memoryGiB = Number(env.E2B_SMOKE_MEMORY_GIB ?? 1);
  const vcpuUsdPerSecond = Number(env.E2B_USD_PER_VCPU_SECOND ?? 0.000014);
  const gibUsdPerSecond = Number(env.E2B_USD_PER_GIB_SECOND ?? 0.0000045);
  for (const pilot of report.pilot) {
    const usd = estimateCostUsd({ sandboxSeconds: pilot.ms / 1000, vcpus, memoryGiB, vcpuUsdPerSecond, gibUsdPerSecond });
    console.log(`Estimated cost per ${pilot.language} submission (${pilot.cases} cases): $${usd.toFixed(6)}`);
  }
  console.log(`Rates assumed: $${vcpuUsdPerSecond}/vCPU-s, $${gibUsdPerSecond}/GiB-s, ${vcpus} vCPU, ${memoryGiB} GiB. Check e2b.dev/pricing and override with E2B_USD_PER_VCPU_SECOND / E2B_USD_PER_GIB_SECOND.`);

  const allPassed = report.checks.every((check) => check.passed) && report.pilot.every((pilot) => pilot.passed);
  process.exitCode = allPassed ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    // Our own refusals are safe to print; anything else might carry provider text.
    const ours = /--allow|E2B_API_KEY is not set/.test(String(error?.message));
    console.error(ours ? error.message : 'Smoke failed. Check E2B_API_KEY, the template and E2B status.');
    process.exitCode = 1;
  });
}
