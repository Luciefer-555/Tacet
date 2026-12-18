import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const layout = readFileSync(new URL('../app/layout.tsx', import.meta.url), 'utf8');
const mocks = readFileSync(new URL('../e2e/support/font-responses.cjs', import.meta.url), 'utf8');

test('no font is loaded from a local file, so no font binary has to be committed', () => {
  assert.doesNotMatch(layout, /next\/font\/local/);
  assert.doesNotMatch(layout, /melodrame/i);
});

test('the display font ships with its OFL licence text', () => {
  assert.match(layout, /Bricolage_Grotesque/);
  const licenceUrl = new URL('../licenses/OFL-BricolageGrotesque.txt', import.meta.url);
  assert.ok(existsSync(licenceUrl), 'licenses/OFL-BricolageGrotesque.txt is missing');
  const text = readFileSync(licenceUrl, 'utf8');
  assert.match(text, /SIL OPEN FONT LICENSE Version 1\.1/);
  assert.match(text, /Bricolage Grotesque Project Authors/);
});

test('every Google font in the layout has an offline stub for browser tests', () => {
  const imported = layout.match(/import \{([^}]+)\} from "next\/font\/google"/)?.[1] ?? '';
  const families = imported.split(',').map(name => name.trim().replace(/_/g, '+')).filter(Boolean);
  assert.ok(families.length >= 4, `expected four Google fonts, found ${families.join(', ')}`);
  for (const family of families) {
    assert.ok(mocks.includes(`'${family}'`), `e2e/support/font-responses.cjs has no stub for ${family}`);
  }
});
