import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const APP_API_DIR = join(process.cwd(), 'app', 'api');
const SEED_MODULE = 'scripts/seed-open-problems';

function scanDir(dir, results = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) scanDir(full, results);
    else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx') || entry.name.endsWith('.mjs')) {
      results.push(full);
    }
  }
  return results;
}

test('no file under app/api imports the seed-open-problems module', () => {
  const files = scanDir(APP_API_DIR);
  const violations = [];
  for (const file of files) {
    const content = readFileSync(file, 'utf-8');
    if (content.includes(SEED_MODULE)) {
      violations.push(file);
    }
  }
  assert.equal(violations.length, 0, `app/api files must not import seed module: ${violations.join(', ')}`);
});
