import assert from 'node:assert/strict';
import { test } from 'node:test';
// lib/graphSync (imported by the grading module) reads these at import time; nothing connects.
process.env.NEO4J_URI ??= 'bolt://127.0.0.1:1';
process.env.NEO4J_USER ??= 'test';
process.env.NEO4J_PASSWORD ??= 'test';
const { gradeCodeAgainstProblem } = await import('../lib/submissionGrading.ts');
const { RunnerError } = await import('../lib/runner/policy.ts');

const ok = (stdout, extra = {}) => ({ stdout, stderr: '', exitCode: 0, runtimeMs: 250, timedOut: false, outputLimited: false, compileError: false, ...extra });

function recordingRunner(answer) {
  const requests = [];
  const run = async (request) => { requests.push(request); return request.programs.map((program, index) => answer(program, index)); };
  return { run, requests };
}

const stdinProblem = {
  gradingMode: 'stdin_stdout',
  testCases: [
    { input: '1\n', expectedOutput: 'one\n', hidden: false },
    { input: '2\n', expectedOutput: 'two', hidden: true },
    { input: '3\n', expectedOutput: 'three', hidden: true },
  ],
};

test('a submission runs every case in one runner call and passes when outputs match after trimming', async () => {
  const outputs = { '1\n': 'one', '2\n': 'two  \n\n', '3\n': 'three' };
  const { run, requests } = recordingRunner((program) => ok(outputs[program.stdin]));
  const graded = await gradeCodeAgainstProblem(stdinProblem, 'code', 'python', { run });
  assert.equal(requests.length, 1, 'one sandbox per submission');
  assert.equal(requests[0].language, 'python');
  assert.equal(requests[0].programs.length, 3);
  assert.equal(graded.passedCases, 3);
  assert.equal(graded.totalCases, 3);
  assert.equal(graded.correctnessScore, 1);
  assert.deepEqual(graded.testResults.map((r) => r.verdict), ['passed', 'passed', 'passed']);
  assert.equal(graded.testResults[0].time, 0.25, 'time stays in seconds for the editor');
});

test('wrong answer, timeout, crash and output flood each fail with their own verdict', async () => {
  const { run } = recordingRunner((program, index) => [
    ok('nope'),
    ok('two', { timedOut: true, exitCode: 137 }),
    ok('three', { exitCode: 1, stderr: 'boom' }),
  ][index]);
  const graded = await gradeCodeAgainstProblem(stdinProblem, 'code', 'python', { run });
  assert.deepEqual(graded.testResults.map((r) => r.verdict), ['wrong_answer', 'time_limit_exceeded', 'runtime_error']);
  assert.equal(graded.passedCases, 0);

  const flood = recordingRunner(() => ok('one', { outputLimited: true }));
  const flooded = await gradeCodeAgainstProblem(stdinProblem, 'code', 'python', { run: flood.run });
  assert.equal(flooded.testResults[0].verdict, 'output_limit_exceeded');
  assert.equal(flooded.testResults[0].passed, false);
});

test('a compile error shows the compiler output and fails every case', async () => {
  const { run } = recordingRunner(() => ({ stdout: '', stderr: 'main.c:1: error', exitCode: null, runtimeMs: null, timedOut: false, outputLimited: false, compileError: true }));
  const graded = await gradeCodeAgainstProblem(stdinProblem, 'code', 'c', { run });
  assert.ok(graded.testResults.every((r) => r.verdict === 'compilation_error'));
  assert.match(graded.testResults[0].actualOutput, /main\.c:1: error/);
});

test('a runner failure propagates as a RunnerError, so nothing is recorded as graded', async () => {
  const run = async () => { throw new RunnerError('unavailable'); };
  await assert.rejects(gradeCodeAgainstProblem(stdinProblem, 'code', 'python', { run }), (error) => error instanceof RunnerError);
});

test('function-signature problems send one Java harness per case in one runner call', async () => {
  const problem = {
    gradingMode: 'function_signature',
    functionName: 'add',
    parameters: [{ name: 'a', type: 'int' }, { name: 'b', type: 'int' }],
    returnType: 'int',
    functionTestCases: [{ inputs: { a: 1, b: 2 }, expectedOutput: 3 }, { inputs: { a: 2, b: 2 }, expectedOutput: 4, hidden: true }],
  };
  const { run, requests } = recordingRunner((_program, index) => ok(String(index + 3)));
  const graded = await gradeCodeAgainstProblem(problem, 'public static int add(int a, int b) { return a + b; }', 'java', { run });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].language, 'java');
  assert.equal(requests[0].programs.length, 2);
  assert.notEqual(requests[0].programs[0].code, requests[0].programs[1].code, 'each case has its own harness');
  assert.equal(graded.passedCases, 2);
});
