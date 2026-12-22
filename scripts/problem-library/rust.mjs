/**
 * Local rustc for the two hand-written Rust problems. The seeder verifies Rust
 * only in the sandbox; this is for their tests, which skip without a compiler.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

const EXE = process.platform === 'win32' ? '.exe' : '';

/** TACET_RUSTC, rustc on PATH, or rustup's default location; null when none runs. */
export const RUSTC = [process.env.TACET_RUSTC, 'rustc', join(homedir(), '.cargo', 'bin', `rustc${EXE}`)]
  .filter((candidate) => candidate && (candidate === 'rustc' || existsSync(candidate)))
  .find((candidate) => spawnSync(candidate, ['--version']).status === 0) ?? null;

/** Compiles with the sandbox's flags (lib/runner/policy.ts) and returns the index of the first failing case, or -1. */
export function withRustProgram(source, use) {
  const dir = mkdtempSync(join(tmpdir(), 'tacet-rust-'));
  try {
    writeFileSync(join(dir, 'main.rs'), source, 'utf8');
    const compiled = spawnSync(RUSTC, ['-O', '--edition', '2021', '-o', `main${EXE}`, 'main.rs'], { cwd: dir, encoding: 'utf8' });
    if (compiled.status !== 0) throw new Error(`rustc failed: ${compiled.stderr}`);
    return use((stdin) => spawnSync(join(dir, `main${EXE}`), [], { input: stdin, encoding: 'utf8', timeout: 20_000 }));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
