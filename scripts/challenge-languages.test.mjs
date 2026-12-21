import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

import {
  CHALLENGE_LANGUAGES,
  CHALLENGE_LANGUAGE_LABELS,
  FUNCTION_GRADING_LANGUAGES,
  enabledLanguagesFor,
  isChallengeLanguage,
} from '../lib/challengeLanguages.ts';
import { LANGUAGE_COMMANDS } from '../lib/runner/policy.ts';

test('Rust is a supported challenge language, end to end', () => {
  assert.ok(CHALLENGE_LANGUAGES.includes('rust'));
  // Without runner commands the submission would be accepted and then fail to run.
  assert.ok(LANGUAGE_COMMANDS.rust?.compile);
  assert.ok(CHALLENGE_LANGUAGE_LABELS.rust, 'a language with no label shows up blank in the picker');
  assert.deepEqual(enabledLanguagesFor({ enabledLanguages: ['rust'] }), ['rust']);
  assert.equal(isChallengeLanguage('rust'), true);
  assert.equal(isChallengeLanguage('cobol'), false);
});

test('every supported language has runner commands and a label', () => {
  for (const language of CHALLENGE_LANGUAGES) {
    assert.ok(LANGUAGE_COMMANDS[language]?.run, `${language} has no runner commands`);
    assert.ok(CHALLENGE_LANGUAGE_LABELS[language], `${language} has no label`);
  }
  // And nothing in the runner map that is not offered, except SQL, which runs
  // for database problems: commands with no language behind them are dead
  // configuration that looks like support.
  for (const language of Object.keys(LANGUAGE_COMMANDS)) {
    assert.ok(CHALLENGE_LANGUAGES.includes(language) || language === 'sql', `${language} has runner commands but is not offered`);
  }
});

test('function-signature grading stays Java-only, because the harness emits Java', () => {
  assert.deepEqual([...FUNCTION_GRADING_LANGUAGES], ['java']);
  const grading = readFileSync(resolve(process.cwd(), 'lib', 'submissionGrading.ts'), 'utf8');
  assert.match(grading, /buildJavaHarness/, 'if the harness is no longer Java-only, widen FUNCTION_GRADING_LANGUAGES');
});

test('a legacy problem with only `language` still resolves', () => {
  assert.deepEqual(enabledLanguagesFor({ language: 'python' }), ['python']);
  assert.deepEqual(enabledLanguagesFor({}), ['python'], 'no language at all falls back to python');
  assert.deepEqual(enabledLanguagesFor({ enabledLanguages: ['nope'] }), [], 'an unsupported language is dropped');
});

/**
 * The list used to be copied into ten places, so a route could accept a
 * language a model would reject. This keeps there being one copy.
 */
test('nothing declares its own copy of the language list', () => {
  const roots = ['app', 'lib', 'models', 'components'].map((dir) => resolve(process.cwd(), dir));
  const allowed = new Set([join('lib', 'challengeLanguages.ts')]);

  // A literal list naming at least three of the languages is a second copy.
  const copyPattern = /['"](python|java|cpp|rust)['"]\s*,\s*['"](python|java|c|cpp|rust)['"]\s*,\s*['"](python|java|c|cpp|rust)['"]/;

  const offenders = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) {
        walk(full);
        continue;
      }
      if (!/\.(ts|tsx)$/.test(entry)) continue;
      const key = relative(process.cwd(), full);
      if (allowed.has(key)) continue;
      const source = readFileSync(full, 'utf8');
      if (copyPattern.test(source)) offenders.push(key.split(sep).join('/'));
    }
  };
  for (const root of roots) walk(root);

  assert.deepEqual(
    offenders,
    [],
    'Import CHALLENGE_LANGUAGES from lib/challengeLanguages.ts instead of repeating the list',
  );
});
