import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { CHALLENGE_LANGUAGES, CHALLENGE_LANGUAGE_LABELS, enabledLanguagesFor, isChallengeLanguage } from '../lib/challengeLanguages.ts';
import { LANGUAGE_COMMANDS } from '../lib/runner/policy.ts';
import { createE2bRunner } from '../lib/runner/e2b.ts';
import { createSandboxGate } from '../lib/runner/gate.ts';
import { editorLanguage } from '../lib/editorLanguage.ts';

const NEW = ['javascript', 'typescript', 'go', 'csharp'];
const NINE = ['python', 'java', 'c', 'cpp', 'rust', ...NEW];
const FILES = { javascript: 'main.js', typescript: 'main.ts', go: 'main.go', csharp: 'Program.cs' };

test('there are nine challenge languages, each with a label', () => {
  assert.deepEqual([...CHALLENGE_LANGUAGES], NINE);
  for (const language of NEW) {
    assert.equal(isChallengeLanguage(language), true, language);
    assert.ok(CHALLENGE_LANGUAGE_LABELS[language], language);
  }
  assert.deepEqual(enabledLanguagesFor({ enabledLanguages: ['go', 'csharp'] }), ['go', 'csharp']);
  assert.equal(CHALLENGE_LANGUAGE_LABELS.csharp.split(' ')[0], 'C#', 'the posting form shows the first word');
});

test('each new language has its source file, a compile step and a run command', () => {
  for (const language of NEW) {
    const commands = LANGUAGE_COMMANDS[language];
    assert.equal(commands?.file, FILES[language], language);
    assert.ok(commands.compile, `${language}: a compile step is what turns a syntax error into a compile error`);
    assert.ok(commands.run, language);
  }
});

test('the new commands use the pinned toolchains by absolute path, not whatever is on PATH', () => {
  assert.equal(LANGUAGE_COMMANDS.javascript.compile, '/opt/tacet/node/bin/node --check main.js');
  assert.match(LANGUAGE_COMMANDS.javascript.run, /^\/opt\/tacet\/node\/bin\/node .*main\.js$/);
  assert.match(LANGUAGE_COMMANDS.typescript.compile, /^\/opt\/tacet\/node\/bin\/node \/opt\/tacet\/ts\/node_modules\/typescript\/bin\/tsc .*main\.ts$/);
  assert.match(LANGUAGE_COMMANDS.typescript.run, /^\/opt\/tacet\/node\/bin\/node .*main\.js$/);
  assert.match(LANGUAGE_COMMANDS.go.compile, /\/opt\/tacet\/go\/bin\/go build -o main main\.go$/);
  assert.match(LANGUAGE_COMMANDS.go.compile, /GOTOOLCHAIN=local/, 'no toolchain download');
  assert.match(LANGUAGE_COMMANDS.go.compile, /GOPROXY=off/);
  assert.equal(LANGUAGE_COMMANDS.go.run, './main');
  assert.equal(LANGUAGE_COMMANDS.csharp.compile, 'bash /opt/tacet/csharp/build.sh');
  assert.match(LANGUAGE_COMMANDS.csharp.run, /\/opt\/tacet\/dotnet\/dotnet out\/main\.dll$/);
  // .NET maps a huge file for write-xor-execute, which the output file-size limit kills.
  assert.match(LANGUAGE_COMMANDS.csharp.run, /DOTNET_EnableWriteXorExecute=0/);
});

/** The ranking service runs generated test cases in its own sandboxes, from its own copy. */
test('the ranking service has the same commands as the app', () => {
  const python = readFileSync('ranking-service/sandbox.py', 'utf8');
  const block = python.slice(python.indexOf('LANGUAGE_COMMANDS = {'), python.indexOf('_TEMPLATE_NAME'));
  for (const [language, commands] of Object.entries(LANGUAGE_COMMANDS)) {
    assert.match(block, new RegExp(`"${language}": \\{`), language);
    for (const value of Object.values(commands)) assert.ok(block.includes(value), `${language}: ${value}`);
  }
});

test('the runner writes each new source file and runs its compile and run commands', async () => {
  for (const language of NEW) {
    const written = new Map();
    const sandbox = {
      files: {
        write: async (path, data) => { written.set(path, data); },
        read: async (path) => (path.endsWith('.out') ? '42\n' : ''),
      },
      commands: { run: async (cmd) => ({ exitCode: 0, stdout: cmd.includes('case.sh') ? '0 10\n' : '', stderr: '' }) },
      kill: async () => true,
    };
    const runner = createE2bRunner({
      apiKey: 'test-only', template: 'tacet-runner', createSandbox: async () => sandbox,
      gate: createSandboxGate({ maxConcurrent: 1, maxWaiting: 1, minIntervalMs: 0 }),
    });
    const [result] = await runner.runTests({ language, programs: [{ code: 'source', stdin: '' }] });
    assert.equal(result.exitCode, 0, language);
    assert.equal(written.get(`/tmp/tacet/p0/${FILES[language]}`), 'source', language);
    assert.ok(written.get('/tmp/tacet/compile.sh').includes(LANGUAGE_COMMANDS[language].compile), language);
    assert.ok(written.get('/tmp/tacet/case.sh').includes(LANGUAGE_COMMANDS[language].run), language);
  }
});

test('the editor highlights every one of the nine', () => {
  for (const language of NINE) assert.equal(editorLanguage(language).length, 1, language);
  assert.notEqual(editorLanguage('javascript')[0], editorLanguage('typescript')[0]);
});

test('every one of the nine has starting code in both editors', async () => {
  const { FALLBACK_STARTER } = await import('../lib/starterCode.ts');
  for (const language of NINE) assert.ok(FALLBACK_STARTER[language]?.trim(), language);
  assert.match(FALLBACK_STARTER.csharp, /static void Main/);
  assert.match(FALLBACK_STARTER.go, /^package main/);
  const page = readFileSync('components/pages/problem-statements.tsx', 'utf8');
  assert.match(page, /const BOILERPLATES[^\n]*\{\s*\n\s*\.\.\.FALLBACK_STARTER/);
});

test('the template pins and checks every new toolchain, and leaves the old steps as they were', async () => {
  const template = await import('./e2b-template/template.mjs');
  assert.equal(template.RUST_VERSION, '1.100.1');
  assert.match(template.NODE_VERSION, /^\d+\.\d+\.\d+$/);
  assert.match(template.TYPESCRIPT_VERSION, /^\d+\.\d+\.\d+$/);
  assert.match(template.GO_VERSION, /^\d+\.\d+\.\d+$/);
  assert.match(template.DOTNET_SDK_VERSION, /^\d+\.\d+\.\d+$/);
  for (const step of [template.NODE_INSTALL, template.GO_INSTALL]) assert.match(step, /sha256sum -c -/);
  assert.match(template.DOTNET_INSTALL, /sha512sum -c -/);
  for (const spec of template.DATA_SCIENCE_PACKAGES) assert.match(spec, /^[a-z-]+==\d+(\.\d+)+(\.post\d+)?$/, spec);
  assert.ok(template.DATA_SCIENCE_PACKAGES.some((spec) => spec.startsWith('numpy==')));
  assert.ok(template.DATA_SCIENCE_PACKAGES.some((spec) => spec.startsWith('pandas==')));
  // Grading runs `python3 -I main.py`; the data libraries are kept away from that interpreter.
  assert.match(template.DATA_SCIENCE_INSTALL, /-m venv \/opt\/tacet\/datascience/);
  assert.deepEqual(template.TOOLCHAIN_PACKAGES, ['python3', 'gcc', 'g++', 'default-jdk-headless', 'libc6-dev', 'curl', 'ca-certificates', 'sqlite3', 'coreutils']);
  // C# restores nothing from the network at run time.
  assert.match(template.CSHARP_INSTALL, /<clear \/>/);
  // Without this a student's compile error starts with a line about updating .NET workloads.
  assert.match(template.CSHARP_INSTALL, /export [^\n']*MSBuildEnableWorkloadResolver=false/);
});

test('the real-E2B smoke covers all nine languages', async () => {
  const { e2bSmokeCases } = await import('./e2b-smoke.mjs');
  const languages = new Set(e2bSmokeCases.map((entry) => entry.language));
  for (const language of NINE) assert.ok(languages.has(language), language);
});

test('the quiz asks a new language only about output, from runs of the student\'s own code', async () => {
  for (const language of NEW) {
    const { candidates, dropped, programs } = await quizRun(language, 'code with no constants');
    assert.ok(candidates.length > 0, language);
    assert.ok(candidates.every((candidate) => candidate.kind === 'output'), language);
    assert.ok(programs.every((program) => program.code === 'code with no constants'), `${language}: nothing but the student's own code is run`);
    assert.deepEqual(dropped.filter((entry) => entry.about === 'every question'), []);
  }
});

/** Go walks a map in a different order each run, so two runs that agree prove nothing. */
test('a Go program that uses a map is asked nothing, and the company is told why', async () => {
  for (const code of ['m := map[string]int{}', 'keys := maps.Keys(m)', 'var seen sync.Map']) {
    const { candidates, dropped } = await quizRun('go', code);
    assert.deepEqual(candidates, [], code);
    assert.match(dropped.map((entry) => entry.reason).join(), /map/, code);
  }
  // The same text in another language keeps its questions.
  assert.ok((await quizRun('java', 'map[0] = 1')).candidates.length > 0);
});

test('an answer written in a backtick string counts as copyable', async () => {
  const { codeConstants, copyable } = await import('../lib/quiz/evidence.ts');
  for (const language of ['javascript', 'typescript', 'go']) {
    assert.equal(copyable('nothing left', 'x', codeConstants('out(`nothing left`)', language)), true, language);
  }
});

/** gatherEvidence over a stand-in runner whose output follows the input. */
async function quizRun(language, code) {
  const { gatherEvidence, quizCases } = await import('../lib/quiz/evidence.ts');
  const testCases = [
    { input: 'pear apple fig\n', hidden: false },
    { input: 'kiwi plum\n', hidden: true },
    { input: 'date lime mango peach\n', hidden: true },
  ];
  let programs = [];
  const run = async (request) => {
    programs = request.programs;
    return request.programs.map(({ stdin }) => ({
      stdout: `${stdin.trim().split(/\s+/).join('+')}=${stdin.trim().length}\n`,
      stderr: '', exitCode: 0, runtimeMs: 5, timedOut: false, outputLimited: false, compileError: false,
    }));
  };
  const evidence = await gatherEvidence({ language, code, cases: quizCases({ testCases }, code), run });
  return { ...evidence, programs };
}

test('wherever a language id is shown in capitals, C# is written C#', async () => {
  const { shortLanguageName } = await import('../lib/challengeLanguages.ts');
  assert.equal(shortLanguageName('csharp'), 'C#');
  assert.equal(shortLanguageName('cpp'), 'CPP', 'the five that were there read as before');
  assert.equal(shortLanguageName('javascript'), 'JAVASCRIPT');
  for (const file of ['app/challenge/[code]/page.tsx', 'components/pages/problem-statements.tsx', 'components/reference-verifier.tsx']) {
    assert.doesNotMatch(readFileSync(file, 'utf8'), /\b(lang|language)\??\.toUpperCase\(\)/, file);
  }
});

// The posting form's own list is checked in a browser (e2e/screenshots.spec.ts).
test('the route smoke has all three programs for all nine languages and judges what it sees', async () => {
  const { PROGRAMS, judged } = await import('./language-smoke.mjs');
  for (const language of NINE) assert.equal(PROGRAMS[language]?.length, 3, language);
  assert.equal(judged('correct', 'go', ['passed', 'passed']), true);
  assert.equal(judged('correct', 'go', ['passed', 'wrong_answer']), false);
  assert.equal(judged('correct', 'go', []), false, 'no results is not a pass');
  assert.equal(judged('wrong+loop', 'go', ['wrong_answer', 'time_limit_exceeded']), true);
  assert.equal(judged('wrong+loop', 'go', ['wrong_answer', 'runtime_error']), false);
  assert.equal(judged('compile', 'go', ['compilation_error']), true);
  assert.equal(judged('compile', 'python', ['runtime_error']), true);
  assert.equal(judged('starter', 'go', ['wrong_answer', 'wrong_answer']), true);
  assert.equal(judged('starter', 'go', ['passed']), false);
});

test('a Go program that gets a map from a library type is asked nothing either', async () => {
  for (const code of ['import "net/url"\nv, _ := url.ParseQuery(line)', 'import (\n\t"net/http"\n)', 'import "mime"', 'import "reflect"']) {
    assert.deepEqual((await quizRun('go', code)).candidates, [], code);
  }
});

test('a portfolio export names a solution file for every one of the nine', async () => {
  const { solutionFileName } = await import('../lib/portfolio.ts');
  const names = NINE.map((language) => solutionFileName('p', language));
  assert.deepEqual(names.slice(5), ['p/solution.js', 'p/solution.ts', 'p/solution.go', 'p/Program.cs']);
  assert.ok(names.every((name) => !name.endsWith('.txt')), names.join());
});

test('the similarity check keeps the code after a # in the new languages', async () => {
  const { normaliseCode } = await import('../lib/codeSimilarity.ts');
  for (const language of NEW) {
    assert.match(normaliseCode('this.#total = amount * 2; // note', language), /amount \* 2/, language);
    assert.doesNotMatch(normaliseCode('x = 1 // note', language), /note/, language);
  }
});

// The older problem view is not reached by a browser test with these languages.
test('the older problem view highlights with the same rule as the challenge page', () => {
  const source = readFileSync(new URL('../components/pages/problem-statements.tsx', import.meta.url), 'utf8');
  assert.match(source, /editorLanguage\(problemMeta\?\.language/);
  assert.doesNotMatch(source, /@codemirror\/lang-(python|java)/);
});
