/**
 * What the local demo may know about this machine.
 *
 * The app is given an environment built from nothing: a few operating-system
 * variables, the demo's own settings, and an empty value for every name an env
 * file in the repo sets. Next.js never overrides a variable that is already
 * there, so no `.env.local` can point the demo at a real database or mail
 * sender.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const OS_VARIABLES = [
  'PATH', 'Path', 'SYSTEMROOT', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'USERPROFILE', 'HOME',
  'APPDATA', 'LOCALAPPDATA', 'COMSPEC', 'PATHEXT', 'HOMEDRIVE', 'HOMEPATH', 'PROCESSOR_ARCHITECTURE',
];

/** The same line shape dotenv reads: `NAME=`, `export NAME=` and `NAME: value`. */
const ASSIGNMENT = /^\s*(?:export\s+)?([\w.-]+)(?:\s*=|:\s)\s*(.*)$/;

export const DEMO_DATABASE = 'tacet_demo';

export function assertDemoShell(env) {
  if (env.NODE_ENV === 'production') {
    throw new Error('The local demo does not run when NODE_ENV is production.');
  }
}

/** A cap from the settings. 0 is a real cap: spend nothing. */
export function spendCap(env, name, fallback) {
  const value = env[name]?.trim();
  return value && /^\d+$/.test(value) ? Number(value) : fallback;
}

/** Only the throwaway database on this machine, which the launcher itself starts. */
export function assertDemoDatabase(uri) {
  if (!new RegExp(`^mongodb://127\\.0\\.0\\.1:\\d+/${DEMO_DATABASE}(\\?[^,]*)?$`).test(uri ?? '')) {
    throw new Error(`Refusing to write: this is not the local demo database (${DEMO_DATABASE} on 127.0.0.1).`);
  }
}

function assignments(file) {
  return readFileSync(file, 'utf8').split(/\r?\n/).map((line) => ASSIGNMENT.exec(line)).filter(Boolean);
}

/** Every env file the app or the ranking service would read by itself. */
function localEnvFiles(root) {
  return [root, path.join(root, 'ranking-service')]
    .filter((directory) => existsSync(directory))
    .flatMap((directory) => readdirSync(directory)
      .filter((name) => name.startsWith('.env') && name !== '.env.example')
      .map((name) => path.join(directory, name)));
}

export function demoAppEnv({ root, shell, settings }) {
  const env = {};
  for (const key of OS_VARIABLES) if (shell[key]) env[key] = shell[key];
  for (const file of localEnvFiles(root)) {
    for (const [, name] of assignments(file)) env[name] = '';
  }
  return Object.assign(env, settings);
}

/** The named keys and nothing else, from the first file that gives each one a value. */
export function readKeys(files, names) {
  const values = {};
  const sources = {};
  for (const file of files.filter((candidate) => existsSync(candidate))) {
    for (const [, name, raw] of assignments(file)) {
      if (!names.includes(name) || values[name]) continue;
      const quoted = /^(["'`])(.*?)\1/.exec(raw);
      const value = (quoted ? quoted[2] : raw.split('#')[0]).trim();
      if (value) [values[name], sources[name]] = [value, file];
    }
  }
  return { values, sources };
}
