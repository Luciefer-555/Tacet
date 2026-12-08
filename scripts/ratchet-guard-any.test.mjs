import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ESLint } from 'eslint';

/**
 * `any` in lib/ and app/ is pre-existing debt, so `@typescript-eslint/no-explicit-any`
 * is a warning rather than an error: making it fail the gate today would mean a
 * hand rewrite of every API route before the pilot. This ratchet is what keeps it
 * from being a licence to add more. The counts may only SHRINK.
 *
 * When you remove an `any`, lower that file's number (or delete the line). When the
 * list is empty, make the rule an error in eslint.config.mjs and delete this file.
 */
const BASELINE = {
  'app/api/challenges/[code]/route.ts': 7,
  'app/api/db-problems/[problemId]/mongo-preview/route.ts': 1,
  'app/api/db-problems/[problemId]/route.ts': 1,
  'app/api/db-problems/[problemId]/seed/route.ts': 1,
  'app/api/db-problems/create/route.ts': 3,
  'app/api/db-submissions/create/route.ts': 6,
  'app/api/db-submissions/for-problem/[problemId]/route.ts': 2,
  'app/api/problems/[id]/export/route.ts': 1,
  'app/api/problems/[id]/route.ts': 3,
  'app/api/problems/create-with-variants/route.ts': 1,
  'app/api/problems/create/route.ts': 9,
  'app/api/problems/route.ts': 4,
  'app/api/stats/hiring-manager/route.ts': 3,
  'app/api/stats/mentor/route.ts': 3,
  'app/api/stats/student/route.ts': 4,
  'app/api/submissions/create/route.ts': 19,
  'app/api/submissions/for-problem/[problemId]/[submissionId]/route.ts': 1,
  'app/api/submissions/for-problem/[problemId]/route.ts': 1,
  'app/api/submissions/mine/route.ts': 1,
  'app/api/submissions/rank/[problemId]/route.ts': 3,
  'app/api/submissions/run/route.ts': 28,
  'app/api/test-sessions/auto-promote/route.ts': 3,
  'app/api/test-sessions/draft/route.ts': 2,
  'app/api/test-sessions/start/route.ts': 4,
  'app/api/user/login/route.ts': 3,
  'app/api/user/profile/route.ts': 1,
  'app/api/user/register/route.ts': 4,
  'app/api/user/resend-verification/route.ts': 1,
  'app/challenge/[code]/page.tsx': 3,
  'lib/access.ts': 1,
  'lib/auth.ts': 2,
  'lib/challengeEditing.ts': 6,
  'lib/challengeWorkspace.ts': 1,
  'lib/dbSandbox.ts': 12,
  'lib/executionSlots.ts': 1,
  'lib/function-grading/compare-output.ts': 2,
  'lib/graphSync.ts': 1,
  'lib/http.ts': 1,
  'lib/mongodb.ts': 2,
  'lib/problemValidation.ts': 2,
  'lib/rankingJobs.ts': 8,
  'lib/referenceVerification.ts': 1,
  'lib/reviewSubmissions.ts': 4,
  'lib/submissionAttempts.ts': 2,
  'lib/submissionGrading.ts': 10,
};

const ANY_RULE = '@typescript-eslint/no-explicit-any';

function relative(absolutePath) {
  const normalised = absolutePath.split('\\').join('/');
  const root = process.cwd().split('\\').join('/');
  return normalised.startsWith(`${root}/`) ? normalised.slice(root.length + 1) : normalised;
}

test('no-explicit-any is reported, not switched off', () => {
  const config = readFileSync('eslint.config.mjs', 'utf8');
  assert.match(
    config,
    /"@typescript-eslint\/no-explicit-any":\s*"(warn|error)"/,
    'the rule must stay on so the ratchet has something to count',
  );
});

test('the `any` count in lib/ and app/ never grows', async () => {
  const eslint = new ESLint();
  const results = await eslint.lintFiles(['lib', 'app']);

  const counts = {};
  for (const result of results) {
    const hits = result.messages.filter((message) => message.ruleId === ANY_RULE).length;
    if (hits) counts[relative(result.filePath)] = hits;
  }

  const grown = [];
  for (const [file, count] of Object.entries(counts)) {
    const allowed = BASELINE[file] ?? 0;
    if (count > allowed) grown.push(`${file}: ${count} > ${allowed} allowed`);
  }
  assert.deepEqual(grown, [], `new \`any\` added. Type these properly instead:\n${grown.join('\n')}`);

  const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
  const allowedTotal = Object.values(BASELINE).reduce((sum, n) => sum + n, 0);
  assert.ok(total <= allowedTotal, `total \`any\` grew: ${total} > ${allowedTotal}`);

  // Keep the baseline honest: a file that is clean now must leave the list, so the
  // numbers stay a true picture of the remaining debt rather than slack to spend.
  const stale = Object.keys(BASELINE).filter((file) => (counts[file] ?? 0) < BASELINE[file]);
  assert.deepEqual(
    stale,
    [],
    `BASELINE is above the real count for these files; lower or remove their lines:\n${stale.join('\n')}`,
  );
});
