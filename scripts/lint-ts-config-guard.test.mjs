import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// The e2e build writes to .next-e2e. When it goes stale (a branch switch that
// deletes routes), its generated validator.ts referenced deleted route files and
// broke `tsc --noEmit` for the whole repo, and ESLint linted its minified output
// as source: 19,012 of 19,745 reported problems came from there. Both tools must
// leave that directory alone so they stay usable as gates.

const root = process.cwd();

test('ESLint ignores every build output directory, .next-e2e included', () => {
  const config = readFileSync(join(root, 'eslint.config.mjs'), 'utf8');
  const ignores = config.match(/ignores:\s*\[([^\]]*)\]/);
  assert.ok(ignores, 'eslint.config.mjs must declare an ignores list');
  for (const dir of ['node_modules/**', '.next/**', '.next-e2e/**', 'out/**']) {
    assert.ok(ignores[1].includes(`"${dir}"`), `ESLint must ignore ${dir}`);
  }
});

test('the TypeScript project excludes e2e build output and lists no include twice', () => {
  const tsconfig = JSON.parse(readFileSync(join(root, 'tsconfig.json'), 'utf8'));
  const include = tsconfig.include ?? [];

  const e2eEntries = include.filter((entry) => entry.includes('.next-e2e'));
  assert.deepEqual(e2eEntries, [], 'the e2e build must not gate the main typecheck');

  const duplicates = include.filter((entry, i) => include.indexOf(entry) !== i);
  assert.deepEqual(duplicates, [], 'include must not repeat a path');

  assert.ok((tsconfig.exclude ?? []).includes('.next-e2e'), 'tsconfig must exclude .next-e2e');
});
