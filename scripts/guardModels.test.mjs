import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findModelImports } from './guardModels.mjs';

test('findModelImports detects various import styles', async () => {
  const tempDir = mkdtempSync(tmpdir() + '/guard-test-');
  
  try {
    // Create subdirectories
    mkdirSync(join(tempDir, 'a'), { recursive: true });
    mkdirSync(join(tempDir, 'b'), { recursive: true });
    mkdirSync(join(tempDir, 'c'), { recursive: true });
    mkdirSync(join(tempDir, 'd'), { recursive: true });
    mkdirSync(join(tempDir, 'e'), { recursive: true });
    mkdirSync(join(tempDir, 'f'), { recursive: true });
    
    // a/one.ts - @/models/problem
    writeFileSync(join(tempDir, 'a/one.ts'), "import P from '@/models/problem';");
    
    // b/two.ts - ../../models/dbProblem
    writeFileSync(join(tempDir, 'b/two.ts'), 'import D from "../../models/dbProblem";');
    
    // c/three.ts - dynamic import @/models/submission
    writeFileSync(join(tempDir, 'c/three.ts'), 'const S = await import(\'@/models/submission\');');
    
    // d/four.ts - @/models/problemUnlock (must NOT be found)
    writeFileSync(join(tempDir, 'd/four.ts'), "import U from '@/models/problemUnlock';");
    
    // e/five.ts - import x from 'models/submission' (bare)
    writeFileSync(join(tempDir, 'e/five.ts'), "import x from 'models/submission';");
    
    // f/six.ts - no model import (must NOT be found)
    writeFileSync(join(tempDir, 'f/six.ts'), 'export const y = 1;');
    
    const results = findModelImports(tempDir).sort();
    
    // Expected: a/one.ts, b/two.ts, c/three.ts, e/five.ts
    const expected = ['a/one.ts', 'b/two.ts', 'c/three.ts', 'e/five.ts'].sort();
    assert.deepStrictEqual(results, expected);
  } finally {
    // Cleanup
    const fs = await import('node:fs');
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});