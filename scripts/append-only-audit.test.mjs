import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * The grading audit log is append-only. Nothing enforces that in MongoDB, so this
 * is the enforcement: it fails if any code path can modify or remove a record.
 *
 * A re-grade that overwrote the grade before it would leave no way to show a
 * company what a submission scored and when, which is the whole reason the log
 * exists.
 */

const ROOTS = ['app', 'lib', 'models', 'scripts'];
const SELF = join('scripts', 'append-only-audit.test.mjs');

// Methods that change or remove stored documents.
const MUTATORS = [
  'updateOne', 'updateMany', 'findOneAndUpdate', 'findOneAndReplace', 'replaceOne',
  'deleteOne', 'deleteMany', 'findOneAndDelete', 'findByIdAndUpdate', 'findByIdAndDelete',
  'remove', 'bulkWrite', 'drop',
];

function sourceFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
      out.push(...sourceFiles(full));
    } else if (/\.(ts|tsx|mjs|cjs|js)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function filesToScan() {
  const files = [];
  for (const root of ROOTS) {
    try {
      if (statSync(root).isDirectory()) files.push(...sourceFiles(root));
    } catch {
      // the root is absent in this checkout; nothing to scan
    }
  }
  return files.filter((file) => relative(process.cwd(), file) !== SELF && file !== SELF);
}

test('nothing updates or deletes a grading audit record', () => {
  const offenders = [];
  const modelCall = new RegExp('GradingAudit\\s*\\.\\s*(' + MUTATORS.join('|') + ')\\b');
  // Reaching the collection directly bypasses the model entirely.
  const rawCall = new RegExp("collection\\(\\s*['\"]gradingaudits['\"]\\s*\\)\\s*\\.\\s*(" + MUTATORS.join('|') + ')\\b');

  for (const file of filesToScan()) {
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, index) => {
      const hit = line.match(modelCall) ?? line.match(rawCall);
      if (hit) offenders.push(`${file.split('\\').join('/')}:${index + 1}  ${hit[1]}`);
    });
  }

  assert.deepEqual(
    offenders,
    [],
    'the grading audit log is append-only; write a new record instead of changing one:\n' + offenders.join('\n'),
  );
});

test('nothing updates or deletes an approval audit record', () => {
  const offenders = [];
  const modelCall = new RegExp('ApprovalAudit\\s*\\.\\s*(' + MUTATORS.join('|') + ')\\b');
  const rawCall = new RegExp("collection\\(\\s*['\"]approvalaudits['\"]\\s*\\)\\s*\\.\\s*(" + MUTATORS.join('|') + ')\\b');

  for (const file of filesToScan()) {
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, index) => {
      const hit = line.match(modelCall) ?? line.match(rawCall);
      if (hit) offenders.push(`${file.split('\\').join('/')}:${index + 1}  ${hit[1]}`);
    });
  }

  assert.deepEqual(
    offenders,
    [],
    'the approval audit trail is append-only; write a new record instead of changing one:\n' + offenders.join('\n'),
  );
});

test('the audit log never stores answer keys or student code', () => {
  const schema = readFileSync(join('models', 'gradingAudit.ts'), 'utf8');
  // The verdicts say which case passed, never what the case was.
  for (const forbidden of ['expectedOutput', 'actualOutput', 'expectedResult', 'referenceQuery', 'referenceSolution']) {
    const declared = new RegExp('^\\s*' + forbidden + '\\s*:', 'm');
    assert.ok(!declared.test(schema), `${forbidden} must not be a field on the grading audit schema`);
  }
  assert.ok(!/^\s*code\s*:/m.test(schema), 'the student\'s code must not be a field on the grading audit schema');
});
