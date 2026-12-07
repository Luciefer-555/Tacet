import test from 'node:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

/**
 * Every API route that reads a request body has to validate it with Zod.
 *
 * The point is not tidiness. A route that reads `body.role` or `body.collegeId`
 * straight off the parsed JSON is trusting a value the client chose, and an
 * unvalidated field reaching Mongoose is how an unexpected type becomes a 500
 * instead of a 400. AGENTS.md puts it as a rule: validate all input with Zod,
 * never trust client-sent identity.
 *
 * This test is a ratchet, not a style check: once a route validates its body,
 * nothing can quietly take that away, and a new body-taking route cannot land
 * without a schema.
 */

const API_ROOT = resolve(process.cwd(), 'app', 'api');

/** How a route reads its body: lib/http's helper, or the raw Request methods. */
const BODY_READERS = [/\breadJson\s*\(/, /\.json\s*\(\s*\)/, /\.formData\s*\(\s*\)/, /\breadBoundedBody\s*\(/];

/**
 * Routes that read a body but have no JSON object to validate. Each needs a
 * reason, and the list may only shrink.
 */
const NO_SCHEMA_NEEDED = new Map([
  // Nothing: every body-taking route currently validates its body.
]);

function routeFiles(dir) {
  const found = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      found.push(...routeFiles(full));
    } else if (entry === 'route.ts' || entry === 'route.tsx') {
      found.push(full);
    }
  }
  return found;
}

function readsBody(source) {
  return BODY_READERS.some((pattern) => pattern.test(source));
}

function validatesWithZod(source) {
  // `safeParse(` is the signal, not the zod import: several routes keep their
  // schema in lib/ (verify-tests uses verifyTestsSchema) and never name zod.
  // A zod import without a safeParse would not validate anything.
  return /\bsafeParse\s*\(/.test(source);
}

test('every API route that reads a body validates it with Zod', () => {
  const unvalidated = [];

  for (const file of routeFiles(API_ROOT)) {
    const source = readFileSync(file, 'utf8');
    if (!readsBody(source)) continue;

    const key = relative(API_ROOT, file).split(sep).join('/');
    if (NO_SCHEMA_NEEDED.has(key)) continue;
    if (!validatesWithZod(source)) unvalidated.push(key);
  }

  if (unvalidated.length > 0) {
    throw new Error(
      `These API routes read a request body without validating it with Zod:\n  ${unvalidated.join('\n  ')}\n` +
        'Add a schema and safeParse the body, returning 400 on failure. ' +
        'If a route genuinely has no JSON object to validate, add it to NO_SCHEMA_NEEDED with a reason.',
    );
  }
});

test('the exemption list may only shrink', () => {
  const stale = [];

  for (const key of NO_SCHEMA_NEEDED.keys()) {
    const file = join(API_ROOT, ...key.split('/'));
    let source;
    try {
      source = readFileSync(file, 'utf8');
    } catch {
      stale.push(`${key} (no such route)`);
      continue;
    }
    if (validatesWithZod(source)) stale.push(`${key} (now validates its body)`);
  }

  if (stale.length > 0) {
    throw new Error(`Remove these from NO_SCHEMA_NEEDED:\n  ${stale.join('\n  ')}`);
  }
});
