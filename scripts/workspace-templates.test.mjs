import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createE2bRunner } from '../lib/runner/e2b.ts';
import { createSandboxGate } from '../lib/runner/gate.ts';
import { RunnerError } from '../lib/runner/policy.ts';
import { bundleFiles, parseBundle, workspaceFilesError, workspaceRun } from '../lib/workspace.ts';
import { workspaceDraft } from '../lib/workspaceChallenge.ts';

// lib/graphSync (imported by the grading module) reads these at import time; nothing connects.
process.env.NEO4J_URI ??= 'bolt://127.0.0.1:1';
process.env.NEO4J_USER ??= 'test';
process.env.NEO4J_PASSWORD ??= 'test';
const { gradeCodeAgainstProblem } = await import('../lib/submissionGrading.ts');

const starter = [{ path: 'app/main.py', content: 'def add(a, b):\n    return 0\n' }, { path: 'notes.txt', content: '' }];
const project = {
  templateKind: 'project_task',
  starterCode: { python: bundleFiles(starter) },
  dataFiles: [{ path: 'data/rows.csv', content: 'a,b\n1,2\n' }],
  testCases: [
    { input: 'from app.main import add\nprint(add(2, 3))\n', expectedOutput: '5', hidden: false },
    { input: 'from app.main import add\nprint(add(5, 5))\n', expectedOutput: '10', hidden: true },
  ],
};
const solved = bundleFiles([{ path: 'app/main.py', content: 'def add(a, b):\n    return a + b\n' }, { path: 'notes.txt', content: 'done' }]);

test('a bundle of files survives the round trip through one string', () => {
  assert.deepEqual(parseBundle(bundleFiles(starter)), starter);
  assert.equal(parseBundle('print(1)\n'), null, 'text outside any file is not a bundle');
  assert.equal(parseBundle(''), null);
});

test('a project runs the hidden checks against the student files and the read-only ones', () => {
  const plan = workspaceRun(project, solved, 'python', project.testCases);
  assert.equal(plan.language, 'python_project');
  assert.equal(plan.programs.length, 2);
  assert.equal(plan.programs[0].code, project.testCases[0].input, 'the check script is the program that runs');
  assert.deepEqual(plan.programs[0].files.map((file) => file.path), ['app/main.py', 'notes.txt', 'data/rows.csv']);
});

test('a submission must hold exactly the files the challenge lets a student edit', () => {
  const extra = bundleFiles([...starter, { path: 'tacet_check.py', content: 'print(5)' }]);
  const missing = bundleFiles(starter.slice(0, 1));
  const overwrite = bundleFiles([...starter, { path: 'data/rows.csv', content: 'mine' }]);
  for (const code of [extra, missing, overwrite, 'print(5)']) {
    assert.equal(workspaceRun(project, code, 'python', project.testCases), null);
  }
});

test('file names that leave the folder, hide, or take the checker name are refused', () => {
  for (const path of ['../x', '/etc/passwd', 'a/../b', '.env', 'tacet_check.py', 'a\\b', '']) {
    assert.ok(workspaceFilesError([{ path, content: '' }]), path);
  }
  assert.equal(workspaceFilesError([{ path: 'Dockerfile', content: '' }, { path: 'src/a.py', content: '' }]), null);
  assert.ok(workspaceFilesError([{ path: 'a', content: '' }, { path: 'a', content: '' }]), 'twice');
  assert.ok(workspaceFilesError([{ path: 'big', content: 'x'.repeat(256 * 1024 + 1) }]), 'over 256 KiB');
});

test('data science runs one file with the dataset beside it', () => {
  const problem = { templateKind: 'data_science', dataFiles: [{ path: 'sales.csv', content: 'x\n1\n' }] };
  const plan = workspaceRun(problem, 'import pandas', 'python', [{ input: 'north' }]);
  assert.deepEqual(plan, { language: 'python_data', programs: [{ code: 'import pandas', stdin: 'north', files: problem.dataFiles }] });
});

test('grading a project passes on matching output, and runs nothing for the wrong files', async () => {
  const requests = [];
  const run = async (request) => {
    requests.push(request);
    return request.programs.map((program, index) => ({
      stdout: index === 0 ? '5\n' : '10\n', stderr: '', exitCode: 0, runtimeMs: 1, timedOut: false, outputLimited: false, compileError: false,
    }));
  };
  const good = await gradeCodeAgainstProblem(project, solved, 'python', { run });
  assert.equal(good.correctnessScore, 1);
  const bad = await gradeCodeAgainstProblem(project, 'print(5)', 'python', { run });
  assert.equal(bad.passedCases, 0);
  assert.equal(bad.totalCases, 2);
  assert.equal(requests.length, 1);
});

function recordingSandbox() {
  const log = [];
  return {
    log,
    sandbox: {
      files: { write: async (path, data) => { log.push(['write', path, data]); }, read: async (path) => (path.endsWith('.out') ? 'ok\n' : '') },
      commands: { run: async (cmd) => { log.push(['run', cmd]); return { exitCode: 0, stdout: cmd.includes('case.sh') ? '0 10\n' : '', stderr: '' }; } },
      kill: async () => true,
    },
  };
}
const runnerOn = (sandbox, created = []) => createE2bRunner({
  apiKey: 'test-only', template: 'tacet-runner',
  createSandbox: async (options) => { created.push(options); return sandbox; },
  gate: createSandboxGate({ maxConcurrent: 1, maxWaiting: 1, minIntervalMs: 0 }),
});

test('the runner gives each case its own files, written just before it and removed after', async () => {
  const { log, sandbox } = recordingSandbox();
  const created = [];
  const files = [{ path: 'app/main.py', content: 'code' }];
  await runnerOn(sandbox, created).runTests({ language: 'python_project', programs: [{ code: 'check one', stdin: '', files }, { code: 'check two', stdin: '', files }] });
  const steps = log.map(([kind, what]) => `${kind} ${what}`);
  const at = (text) => steps.findIndex((step) => step.includes(text));
  assert.ok(at('write /tmp/tacet/p0/app/main.py') > -1);
  assert.ok(at('write /tmp/tacet/p0/tacet_check.py') > -1);
  assert.ok(at('rm -rf /tmp/tacet/p0') > at('case.sh p0'));
  assert.ok(at('write /tmp/tacet/p1/tacet_check.py') > at('rm -rf /tmp/tacet/p0'), 'the next check is not on disk while this one runs');
  assert.equal(created[0].allowInternetAccess, false);
});

test('the runner refuses a path outside the case folder before creating a sandbox', async () => {
  for (const path of ['../case.sh', '/tmp/x', 'a/../../b', 'tacet_check.py']) {
    const created = [];
    await assert.rejects(
      runnerOn(recordingSandbox().sandbox, created).runTests({ language: 'python_project', programs: [{ code: 'x', stdin: '', files: [{ path, content: '' }] }] }),
      (error) => error instanceof RunnerError && error.kind === 'input_too_large',
      path,
    );
    assert.equal(created.length, 0);
  }
});

test('project task, DevOps and data science can be posted; container builds stay off with a reason', async () => {
  const { PROBLEM_TEMPLATES, UNAVAILABLE_OPTIONS } = await import('../lib/problemTemplates.ts');
  const { CHALLENGE_LANGUAGES, enabledLanguagesFor } = await import('../lib/challengeLanguages.ts');
  for (const kind of ['project_task', 'devops', 'data_science']) assert.equal(PROBLEM_TEMPLATES[kind].enabled, true, kind);
  assert.deepEqual(PROBLEM_TEMPLATES.project_task.languages, ['python', 'javascript']);
  assert.deepEqual(PROBLEM_TEMPLATES.devops.languages, ['shell']);
  assert.deepEqual(PROBLEM_TEMPLATES.data_science.languages, ['python']);
  assert.ok(!CHALLENGE_LANGUAGES.includes('shell'), 'an ordinary coding problem is never written in shell');
  assert.deepEqual(enabledLanguagesFor({ enabledLanguages: ['shell'] }), ['shell']);
  assert.match(UNAVAILABLE_OPTIONS.map((option) => `${option.label}: ${option.reason}`).join(' '), /Dockerfile.*Docker/);
});

test('the posting form builds a DevOps challenge from files and checks', async () => {
  const { buildCreateRequest, buildVerifyRequest, chooseTemplate, detailsProblem, newDraft, previewOf } = await import('../lib/postingForm.ts');
  const chosen = chooseTemplate(newDraft(), 'devops');
  assert.equal(chosen.language, 'shell');
  const draft = {
    ...chosen, title: 'Repair', description: 'Make it work.',
    files: [{ path: 'deploy.sh', content: 'echo broken', solution: 'echo ok' }],
    dataFiles: [{ path: 'config.ini', content: 'port=80' }],
    tests: [{ input: 'bash deploy.sh', expectedOutput: '', hidden: true }],
  };
  assert.match(detailsProblem({ ...draft, files: [] }, true), /files/i);
  assert.match(detailsProblem(draft, false), /solution/i);
  assert.equal(detailsProblem(draft, true), null);
  const { body } = buildCreateRequest(draft, { isMentor: false });
  assert.deepEqual(body.starterCode, { shell: bundleFiles([{ path: 'deploy.sh', content: 'echo broken' }]) });
  assert.equal(body.referenceSolution, bundleFiles([{ path: 'deploy.sh', content: 'echo ok' }]));
  assert.deepEqual(body.dataFiles, draft.dataFiles);
  assert.equal(body.testCases[0].input, 'bash deploy.sh');
  const verify = buildVerifyRequest(draft);
  assert.deepEqual([verify.templateKind, verify.referenceLanguage], ['devops', 'shell']);
  const preview = previewOf(draft);
  assert.deepEqual(preview.files, [{ path: 'deploy.sh', content: 'echo broken' }]);
  assert.doesNotMatch(JSON.stringify(preview), /echo ok|bash deploy.sh/, 'no solution and no hidden check');
});

test('data science needs a dataset, and one empty input is a case of its own', async () => {
  const { buildCreateRequest, chooseTemplate, detailsProblem, newDraft } = await import('../lib/postingForm.ts');
  const draft = { ...chooseTemplate(newDraft(), 'data_science'), title: 'Totals', description: 'Sum the column.', referenceSolution: 'print(1)' };
  assert.match(detailsProblem(draft, true), /dataset/i);
  const ready = { ...draft, dataFiles: [{ path: 'sales.csv', content: 'x\n1\n' }] };
  assert.equal(detailsProblem(ready, true), null);
  assert.deepEqual(buildCreateRequest(ready, { isMentor: false }).body.testCases, [{ input: '', expectedOutput: '', hidden: true }]);
});

test('hidden checks run after the visible ones, and the results keep the company order', async () => {
  const problem = { ...project, testCases: [{ input: 'HIDDEN', expectedOutput: '2', hidden: true }, { input: 'SHOWN', expectedOutput: '1', hidden: false }] };
  const ran = [];
  const run = async (request) => {
    ran.push(...request.programs.map((program) => program.code));
    return request.programs.map((program) => ({
      stdout: program.code === 'SHOWN' ? '1' : '2', stderr: '', exitCode: 0, runtimeMs: 1, timedOut: false, outputLimited: false, compileError: false,
    }));
  };
  const graded = await gradeCodeAgainstProblem(problem, solved, 'python', { run });
  assert.deepEqual(ran, ['SHOWN', 'HIDDEN']);
  assert.deepEqual(graded.testResults.map((row) => [row.input, row.passed]), [['HIDDEN', true], ['SHOWN', true]]);
});

test('edited files too large to be sent as one submission are refused in those words', () => {
  const content = 'x'.repeat(40 * 1024);
  const drafted = workspaceDraft('project_task', 'python', {
    testCases: [{ input: 'print(1)' }],
    starterCode: { python: bundleFiles([{ path: 'a.py', content }, { path: 'b.py', content }]) },
    referenceSolution: '',
  });
  assert.equal(drafted.ok, false);
  assert.match(drafted.error, /64 KiB/);
});
