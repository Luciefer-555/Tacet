const { readdirSync, readFileSync } = require('fs');
const { join, extname, relative } = require('path');

const MODEL_REGEX = /['"](?:@\/|(?:\.\.?\/)+)?models\/(?:problem|dbProblem|submission)(?:\.[tj]s)?['"]/;

function tryReadFile(filePath) {
  try {
    // Try UTF-8 first
    return require('fs').readFileSync(filePath, 'utf-8');
  } catch {
    try {
      // Fallback to UTF-16 LE (common on Windows)
      return require('fs').readFileSync(filePath, 'utf16le');
    } catch {
      return '';
    }
  }
}

function findModelImports(rootDir) {
  const results = [];

  function walk(dir) {
    const entries = require('fs').readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = require('path').join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (require('path').extname(entry.name) === '.ts' || require('path').extname(entry.name) === '.tsx') {
        const content = tryReadFile(full);
        if (MODEL_REGEX.test(content)) {
          results.push(require('path').relative(rootDir, full).replace(/\\/g, '/'));
        }
      }
    }
  }

  walk(rootDir);
  return results.sort();
}

module.exports = { findModelImports };