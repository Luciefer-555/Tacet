import { readdirSync, readFileSync } from 'node:fs';
import { join, extname, relative } from 'node:path';

const MODEL_REGEX = /['"](?:@\/|(?:\.\.?\/)+)?models\/(?:problem|dbProblem|submission)(?:\.[tj]s)?['"]/;

export function findModelImports(rootDir) {
  const results = [];
  
  function walk(dir) {
    const entries = readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (extname(entry.name) === '.ts' || extname(entry.name) === '.tsx') {
        const content = readFileSync(full, 'utf-8');
        if (MODEL_REGEX.test(content)) {
          results.push(relative(rootDir, full).replace(/\\/g, '/'));
        }
      }
    }
  }
  
  walk(rootDir);
  return results.sort();
}