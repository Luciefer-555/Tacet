// Custom loader to resolve .ts extensions for relative imports and @/ aliases
// Usage: node --import ./scripts/register-loader.mjs --experimental-strip-types --test scripts/seed-open-problems/real-apply.test.mjs

import { resolve as pathResolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { access } from 'node:fs/promises';

const PROJECT_ROOT = fileURLToPath(new URL('../', import.meta.url));
const EXTENSIONS = ['.ts', '.tsx', '.js', '.mjs'];

async function tryResolve(basePath, specifier) {
  for (const ext of EXTENSIONS) {
    const fullPath = pathResolve(basePath, specifier + ext);
    try {
      await access(fullPath);
      return pathToFileURL(fullPath).href;
    } catch { /* not resolvable at this candidate path; try the next one */ }
  }
  return null;
}

export async function resolve(specifier, context, nextResolve) {
  // Handle @/ alias (tsconfig paths: "@/*": ["./*"])
  if (specifier.startsWith('@/')) {
    const rest = specifier.slice(2);
    const found = await tryResolve(PROJECT_ROOT, rest);
    if (found) return nextResolve(found, context);
  }
  
  // Handle relative imports that might need .ts extension
  if (specifier.startsWith('.') && !specifier.endsWith('.ts') && !specifier.endsWith('.js') && !specifier.endsWith('.mjs') && !specifier.includes('node:')) {
    const parentURL = context.parentURL;
    if (parentURL) {
      const parentDir = fileURLToPath(new URL('.', parentURL));
      const found = await tryResolve(parentDir, specifier);
      if (found) return nextResolve(found, context);
    }
  }
  
  return nextResolve(specifier, context);
}