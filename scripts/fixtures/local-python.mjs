/**
 * A stand-in for the code runner that really runs Python, for tests that need a
 * real run rather than a scripted answer. Same request and result shapes as
 * `runTests` in lib/runner. Other languages come back as a compile error.
 */

import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PYTHON = process.env.TACET_PYTHON || 'python';
const TIME_LIMIT_MS = 5_000;

const failed = (extra) => ({ stdout: '', stderr: '', exitCode: 1, runtimeMs: 1, timedOut: false, outputLimited: false, compileError: false, ...extra });

async function runOne({ code, stdin }) {
  const dir = await mkdtemp(join(tmpdir(), 'tacet-quiz-'));
  try {
    const file = join(dir, 'main.py');
    await writeFile(file, code, 'utf8');
    return await new Promise((resolve) => {
      const child = spawn(PYTHON, ['-I', '-X', 'utf8', file], { cwd: dir });
      const out = [];
      const err = [];
      let timedOut = false;
      const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, TIME_LIMIT_MS);
      child.stdout.on('data', (chunk) => out.push(chunk));
      child.stderr.on('data', (chunk) => err.push(chunk));
      child.on('error', (error) => { clearTimeout(timer); resolve(failed({ stderr: error.message })); });
      child.on('close', (exitCode) => {
        clearTimeout(timer);
        // A local Windows interpreter ends lines with CRLF; the sandbox does not.
        const text = (chunks) => Buffer.concat(chunks).toString('utf8').split('\r\n').join('\n');
        resolve(failed({ stdout: text(out), stderr: text(err), exitCode, timedOut }));
      });
      child.stdin.on('error', () => {});
      child.stdin.end(stdin ?? '');
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function runLocalPython({ language, programs }) {
  if (language !== 'python') return programs.map(() => failed({ stderr: 'not available locally', compileError: true }));
  const results = new Array(programs.length);
  let next = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < programs.length) {
      const index = next++;
      results[index] = await runOne(programs[index]);
    }
  }));
  return results;
}
