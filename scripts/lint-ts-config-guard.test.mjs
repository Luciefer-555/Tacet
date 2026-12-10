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

test('a fresh clone can typecheck: the typecheck script generates next-env.d.ts first', () => {
  const packageJson = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const typecheck = packageJson.scripts?.typecheck;

  // next-env.d.ts is gitignored, because Next generates it. tsconfig.json
  // includes it, and it is what declares the image-import module types - so on
  // a clone where no build has run, `tsc --noEmit` alone fails on
  // `import './lanyard.png'`. It passed on the author's machine only because a
  // previous build had left the file there.
  assert.ok(typecheck, 'package.json needs a typecheck script');
  assert.match(typecheck, /next typegen/, 'it has to generate the Next types before tsc');
  assert.match(typecheck, /tsc --noEmit/);
  assert.ok(
    typecheck.indexOf('next typegen') < typecheck.indexOf('tsc'),
    'generating the types after the typecheck would be pointless',
  );

  const gate = readFileSync(join(root, 'scripts/gate.mjs'), 'utf8');
  assert.match(gate, /next['"], ['"]typegen/, 'the gate must generate the types too, or it gates on a stale tree');
});
