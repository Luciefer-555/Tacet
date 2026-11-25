import test from 'node:test';
import assert from 'node:assert/strict';
import { findModelImports } from './guardModels.mjs';
import { join, resolve } from 'node:path';

const API_ROOT = join(process.cwd(), 'app', 'api');

// Files that legitimately import models directly (write paths, must always be allowed)
const PERMANENT = [
  'problems/create/route.ts',
  'problems/create-with-variants/route.ts',
  'db-problems/create/route.ts',
];

// All other routes that currently import models directly.
// These must be migrated to use lib/scope.ts or lib/access.ts.
// This list may only SHRINK over time.
// Untracked draft included with comment.
const GRANDFATHERED = [
  'challenges/[code]/route.ts',
  'classes/[classId]/students/[studentId]/overview/route.ts',
  'db-problems/[problemId]/route.ts',
  'db-problems/[problemId]/mongo-preview/route.ts',
  'db-problems/[problemId]/seed/route.ts',
  'db-submissions/create/route.ts',
  'db-submissions/for-problem/[problemId]/route.ts',
  'db-submissions/mine/route.ts',
  'problems/[id]/leaderboard/route.ts', // untracked draft, to be rewritten
  'problems/[id]/route.ts',
  'problems/[id]/share/route.ts',
  'problems/open/route.ts',
  'problems/route.ts',
  'stats/hiring-manager/route.ts',
  'stats/mentor/route.ts',
  'stats/student/route.ts',
  'submissions/create/route.ts',
  'submissions/for-problem/[problemId]/route.ts',
  'submissions/mine/route.ts',
  'submissions/rank/[problemId]/route.ts',
  'submissions/run/route.ts',
  'test-sessions/auto-promote/route.ts',
  'test-sessions/draft/route.ts',
  'test-sessions/start/route.ts',
];

test('ratchet guard: no new direct model imports in app/api', () => {
  const apiRoot = join(process.cwd(), 'app', 'api');
  const found = findModelImports(resolve(process.cwd(), 'app', 'api'));
  
  const PERMANENT_SET = new Set(PERMANENT);
  const GRANDFATHERED_SET = new Set(GRANDFATHERED);
  const ALLOWED = new Set([...PERMANENT, ...GRANDFATHERED]);
  
  // (1) any found file not in PERMANENT or GRANDFATHERED -> fail
  const unexpected = [];
  for (const file of found) {
    if (!ALLOWED.has(file)) {
      unexpected.push(file);
    }
  }
  
  // (2) any GRANDFATHERED file that exists but no longer matches -> fail
  const missing = [];
  for (const file of GRANDFATHERED) {
    if (!found.includes(file)) {
      missing.push(file);
    }
  }
  
  // (3) PERMANENT and GRANDFATHERED do not overlap
  const overlap = PERMANENT.filter(f => GRANDFATHERED.includes(f));
  
  const errors = [];
  if (unexpected.length > 0) {
    throw new Error('NEW direct model imports detected in app/api (must use lib/scope.ts or lib/access.ts):\n' +
      unexpected.map(f => `  ${f}`).join('\n') +
      '\n\nAllowed files:\n' + Array.from(new Set([...PERMANENT, ...GRANDFATHERED])).sort().map(f => `  ${f}`).join('\n'));
  }
  if (missing.length > 0) {
    throw new Error('GRANDFATHERED files no longer import models directly (remove from GRANDFATHERED):\n' +
      missing.map(f => `  ${f}`).join('\n'));
  }
  if (overlap.length > 0) {
    throw new Error('PERMANENT and GRANDFATHERED overlap:\n' +
      overlap.map(f => `  ${f}`).join('\n'));
  }
});