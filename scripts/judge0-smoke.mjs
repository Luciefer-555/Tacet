/** Explicit opt-in only. Never loads env files or prints provider errors. */
import { pathToFileURL } from 'node:url';
import { readFile } from 'node:fs/promises';
import { executeSnippet } from '../lib/codeExecutor.ts';
import { verifySeedReference } from './seed-open-problems/verifyReference.mjs';

export const judge0SmokeCases = [
  { name: 'python', language: 'python', source: 'print(6 * 7)', expected: '42' },
  { name: 'rust', language: 'rust', source: 'fn main() { println!("{}", 6 * 7); }', expected: '42' },
  { name: 'timeout', language: 'python', source: 'while True: pass', expected: '' },
  { name: 'memory-limit', language: 'python', source: 'try:\n    data = bytearray(256 * 1024 * 1024)\n    print("UNBOUNDED")\nexcept MemoryError:\n    print("LIMITED")', expected: 'LIMITED' },
  { name: 'network-egress', language: 'python', source: 'import socket\ntry:\n    connection = socket.create_connection(("1.1.1.1", 443), timeout=2)\n    connection.close()\n    print("EGRESS")\nexcept OSError:\n    print("BLOCKED")', expected: 'BLOCKED' },
];

export async function runJudge0Smoke({ env = process.env, execute = executeSnippet } = {}) {
  if (!env.JUDGE0_URL) throw new Error('JUDGE0_URL is required; no public fallback is permitted.');
  const results = [];
  for (const item of judge0SmokeCases) {
    try {
      const result = await execute(item.language, item.source, '');
      const passed = item.name === 'timeout' ? result.statusId === 5
        : result.statusId === 3 && result.output.trim() === item.expected && !result.stderr;
      results.push({ name: item.name, passed });
    } catch {
      results.push({ name: item.name, passed: false });
    }
  }
  return results;
}

async function main() {
  if (!process.argv.includes('--allow')) throw new Error('Pass --allow after approving execution on the configured Judge0.');
  const results = await runJudge0Smoke();
  if (results.every(r => r.passed)) {
    for (const file of ['rust-fixed-window-rate-limit.json', 'rust-caret-range-pick.json']) {
      const problem = JSON.parse(await readFile(new URL(`../problems/pilot/${file}`, import.meta.url), 'utf8'));
      const result = await verifySeedReference(problem);
      results.push({ name: file, passed: result.verified });
    }
  }
  for (const result of results) console.log(`${result.passed ? 'PASS' : 'FAIL'} ${result.name}`);
  console.log('Egress denial is one observed probe; verify host network policy separately.');
  process.exitCode = results.every(r => r.passed) ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => { console.error('Smoke failed. Check explicit configuration, authorization, and service health.'); process.exitCode = 1; });
}
