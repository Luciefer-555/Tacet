#!/usr/bin/env node
/**
 * Fast Verification Gate
 *
 * Usage:
 *   node scripts/gate.mjs          # smoke (target < 60s)
 *   node scripts/gate.mjs --full   # full suite
 *
 * PASS criteria:
 *   - tsc clean
 *   - unit: 0 failed
 *   - e2e: 0 failed, exactly EXPECTED_SKIPPED skipped
 *   - "Cannot find module" count: 0
 *   - mongo-mem-* folder count did not increase
 *   - no mongod process left running
 */

import { spawnSync } from 'node:child_process';

const FULL = process.argv.includes('--full');
const SMOKE = !FULL;
const START = Date.now();
const EXPECTED_SKIPPED = 0;

const ENV = {
  ...process.env,
  NODE_OPTIONS: '--max-old-space-size=4096',
  MONGOMS_SYSTEM_BINARY: 'C:\\Users\\saipr\\.cache\\mongodb-binaries\\mongod-x64-win32-7.0.14.exe',
  E2E_SCREENSHOTS: SMOKE ? '0' : '1',
};

function run(cmd, args, opts = {}) {
  const start = Date.now();
  const r = spawnSync(cmd, args, {
    cwd: process.cwd(),
    env: ENV,
    encoding: 'utf8',
    maxBuffer: 50 * 1024 * 1024,
    shell: true,
    ...opts,
  });
  return {
    ...r,
    durationMs: Date.now() - start,
    stdout: r.stdout || '',
    stderr: r.stderr || '',
    status: r.status ?? -1
  };
}

function countMongoFolders() {
  try {
    const out = spawnSync('powershell', [
      '-Command',
      "(Get-ChildItem \"$env:TEMP\" -Directory -Filter 'mongo-mem-*' -ErrorAction SilentlyContinue).Count"
    ], { encoding: 'utf8' });
    return parseInt(out.stdout.trim()) || 0;
  } catch {
    return -1;
  }
}

function countCannotFindModule(output) {
  const str = output || '';
  return (str.match(/Cannot find module/g) || []).length;
}

function getMongodCount() {
  try {
    const out = spawnSync('powershell', [
      '-Command',
      '(Get-Process mongod -ErrorAction SilentlyContinue).Count'
    ], { encoding: 'utf8' });
    return parseInt(out.stdout.trim()) || 0;
  } catch {
    return -1;
  }
}


async function main() {
  const results = { tsc: null, unit: null, e2e: null };
  const errors = [];
  let mongoBefore = countMongoFolders();

  console.log(`\n=== GATE ${SMOKE ? 'SMOKE' : 'FULL'} START ===`);

  // 1. TypeScript check
  console.log('\n[1/3] TypeScript...');
  // `next typegen` first: next-env.d.ts is gitignored (Next generates it), and
  // without it tsc fails on every image import in a fresh clone.
  run('npx', ['next', 'typegen']);
  results.tsc = run('npx', ['tsc', '--noEmit']);
  console.log(`  TSC raw: status=${results.tsc.status}, duration=${results.tsc.durationMs}ms`);
  console.log(`  stderr: ${results.tsc.stderr.slice(0, 200)}`);
  if (results.tsc.status !== 0) {
    errors.push('TSC: ' + results.tsc.stderr.slice(0, 500));
  }
  console.log(`  ${results.tsc.status === 0 ? 'PASS' : 'FAIL'} (${results.tsc.durationMs}ms)`);

  // 2. Unit tests
  console.log('\n[2/3] Unit tests...');
  results.unit = run('npm', ['run', 'test:unit']);
  console.log(`  UNIT raw: status=${results.unit.status}, duration=${results.unit.durationMs}ms`);
  const unitCannotFind = countCannotFindModule(results.unit.stdout + results.unit.stderr);
  const unitPass = results.unit.status === 0 && unitCannotFind === 0;
  if (!unitPass) {
    errors.push(`UNIT: ${results.unit.status === 0 ? 'Cannot find module: ' + countCannotFindModule(results.unit.stdout + results.unit.stderr) : 'exit code ' + results.unit.status}`);
  }
  console.log(`  ${unitPass ? 'PASS' : 'FAIL'} (${results.unit.durationMs}ms, cannot_find_module=${unitCannotFind})`);

  // 3. E2E tests
  console.log('\n[3/3] E2E tests...');
  const e2eArgs = ['playwright', 'test'];
  if (SMOKE) e2eArgs.push('--grep', '@smoke');
  results.e2e = run('npx', e2eArgs);
  console.log(`  E2E raw: status=${results.e2e.status}, duration=${results.e2e.durationMs}ms`);
  const e2eCannotFind = countCannotFindModule(results.e2e.stdout + results.e2e.stderr);
  const e2ePass = results.e2e.status === 0 && e2eCannotFind === 0;

  const skippedMatch = (results.e2e.stdout + results.e2e.stderr).match(/(\d+) skipped/);
  const skipped = skippedMatch ? parseInt(skippedMatch[1]) : 0;
  const skippedOk = FULL ? (skipped === EXPECTED_SKIPPED) : true; // only check skipped for full run

  if (!e2ePass) errors.push(`E2E: exit code ${results.e2e.status}`);
  if (!skippedOk) errors.push(`E2E: skipped=${skipped}, expected ${EXPECTED_SKIPPED}`);
  if (e2eCannotFind > 0) errors.push(`E2E: Cannot find module count ${e2eCannotFind}`);

  console.log(`  ${e2ePass && skippedOk ? 'PASS' : 'FAIL'} (${results.e2e.durationMs}ms, skipped=${skipped}, cannot_find_module=${e2eCannotFind})`);

  // Post-checks
  const mongoAfter = countMongoFolders();
  const mongodLeft = getMongodCount();
  const folderLeak = mongoAfter > mongoBefore;
  const mongodLeak = mongodLeft > 0;

  if (folderLeak) errors.push(`LEAK: mongo-mem-* folders increased (${mongoBefore} -> ${mongoAfter})`);
  if (mongodLeak) errors.push(`LEAK: ${mongodLeft} mongod process(es) still running`);

  // Summary
  const wallMs = Date.now() - START;
  console.log('\n=== SUMMARY ===');
  console.log(`TSC: ${results.tsc.status === 0 ? 'PASS' : 'FAIL'}`);
  console.log(`UNIT: ${results.unit.status === 0 ? 'PASS' : 'FAIL'}`);
  console.log(`E2E: ${results.e2e.status === 0 ? 'PASS' : 'FAIL'} (skipped=${skipped}/${EXPECTED_SKIPPED})`);
  console.log(`Cannot find module: unit=${countCannotFindModule(results.unit.stdout + results.unit.stderr)} e2e=${countCannotFindModule(results.e2e.stdout + results.e2e.stderr)}`);
  console.log(`Mongo folders: ${mongoBefore} -> ${mongoAfter} ${mongoAfter > mongoBefore ? '(LEAK!)' : ''}`);
  console.log(`Mongod left: ${mongodLeft}`);
  console.log(`Wall time: ${(wallMs / 1000).toFixed(1)}s`);

  if (errors.length > 0) {
    console.log('\nFAILURES:');
    errors.forEach(e => console.log('  - ' + e));
    console.log('\nGATE: FAIL');
    process.exit(1);
  } else {
    console.log('\nGATE: PASS');
  }
}

main().catch(e => {
  console.error('GATE CRASH:', e);
  process.exit(1);
});
