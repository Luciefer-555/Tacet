import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

/**
 * A page the product names but does not have.
 *
 * Text that reads as a link is a promise. "Privacy Policy" rendered as a
 * clickable span, with no page behind it, tells a student a policy exists when
 * none does — worse than saying nothing, because it manufactures trust in a
 * document nobody has written. This guard fails whenever the interface names
 * one of those documents, or links to an internal route that is not there.
 */

const ROOT = path.resolve(import.meta.dirname, '..');
const UI_DIRS = ['app', 'components'];

/** Documents a user would reasonably expect to be able to read. */
const PROMISED_DOCUMENTS = [
  'Privacy Policy',
  'Terms of Service',
  'Terms and Conditions',
  'Cookie Policy',
  'Data Policy',
  'Acceptable Use',
];

/** Routes that exist outside app/'s folder structure or are served by other means. */
const KNOWN_ROUTES = new Set(['/', '/uploads']);

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === 'node_modules' || entry === '.next') continue;
      out.push(...walk(full));
    } else if (/\.(tsx|jsx)$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

function uiFiles() {
  return UI_DIRS.flatMap((dir) => walk(path.join(ROOT, dir)));
}

/** Top-level app routes that actually have a page. */
function appRoutes() {
  const routes = new Set(KNOWN_ROUTES);
  const appDir = path.join(ROOT, 'app');
  const collect = (dir, prefix) => {
    for (const entry of readdirSync(dir)) {
      const full = path.join(dir, entry);
      if (!statSync(full).isDirectory()) continue;
      if (entry === 'api') continue;
      const route = `${prefix}/${entry}`;
      const hasPage = readdirSync(full).some((file) => /^page\.(tsx|jsx)$/.test(file));
      if (hasPage) routes.add(route);
      collect(full, route);
    }
  };
  collect(appDir, '');
  return routes;
}

test('the interface does not name a policy document the product does not have', () => {
  const offenders = [];
  for (const file of uiFiles()) {
    const source = readFileSync(file, 'utf8');
    for (const document of PROMISED_DOCUMENTS) {
      if (!source.includes(document)) continue;
      offenders.push(`${path.relative(ROOT, file)}: names "${document}"`);
    }
  }
  assert.deepEqual(
    offenders,
    [],
    `the interface promises a document that does not exist; remove the text or write the page:\n${offenders.join('\n')}`
  );
});

test('every internal link points at a route that exists', () => {
  const routes = appRoutes();
  const broken = [];
  for (const file of uiFiles()) {
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(/href=["'](\/[^"'`${}]*)["']/g)) {
      const target = match[1].split(/[?#]/)[0].replace(/\/$/, '') || '/';
      // Dynamic segments are checked by their parent route.
      const base = `/${target.split('/').filter(Boolean)[0] ?? ''}`;
      if (routes.has(target) || routes.has(base)) continue;
      broken.push(`${path.relative(ROOT, file)}: ${match[1]}`);
    }
  }
  assert.deepEqual(broken, [], `internal links with no page behind them:\n${broken.join('\n')}`);
});
