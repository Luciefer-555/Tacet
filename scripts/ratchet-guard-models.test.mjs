import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, extname } from 'node:path';

/**
 * Ratchet guard: scans app/api/**/*.ts for direct imports of
 * models/problem, models/dbProblem, models/submission.
 * Fails if any NEW file imports these models directly.
 * Only the allowlisted files (create routes, graph sync, seed script) may import them.
 */

const API_ROOT = join(process.cwd(), 'app', 'api');
const ALLOWED = new Set([
  'app/api/problems/create/route.ts',
  'app/api/problems/create-with-variants/route.ts',
  'app/api/db-problems/create/route.ts',
  'lib/graphSync.ts',
  'scripts/seed-open-problems/index.mjs',
  'lib/challengeWorkspace.ts',
  'lib/studentProblemVisibility.ts',
]);

const MODELS = ['models/problem', 'models/dbProblem', 'models/submission'];

function collectTsFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectTsFiles(full));
    } else if (extname(entry.name) === '.ts') {
      files.push(full);
    }
  }
  return files;
}

function hasModelImport(filePath: string): boolean {
  const content = readFileSync(filePath, 'utf-8');
  return MODELS.some(m => content.includes(`from '${m}'`) || content.includes(`from "${m}"`));
}

test('ratchet guard: no new direct model imports in app/api', () => {
  const apiFiles = collectTsFiles(API_ROOT);
  const violations: string[] = [];

  for (const file of apiFiles) {
    const rel = file.replace(process.cwd() + '\\', '').replace(/\\/g, '/');
    if (hasModelImport(file) && !ALLOWED.has(rel)) {
      violations.push(rel);
    }
  }

  if (violations.length > 0) {
    const msg = 'NEW direct model imports detected in app/api (must use lib/scope.ts or lib/access.ts):\n' +
      violations.map(v => `  ${v}`).join('\n') +
      '\n\nAllowed files:\n' + Array.from(ALLOWED).sort().map(a => `  ${a}`).join('\n');
    throw new Error(msg);
  }
});