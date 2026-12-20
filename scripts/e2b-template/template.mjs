/**
 * The `tacet-runner` E2B template: E2B's own base image plus every toolchain
 * the challenge languages need. lib/runner/policy.ts LANGUAGE_COMMANDS is the
 * other half of this file; a language added there needs its compiler here.
 *
 * Python stays stdlib-only for grading (problems are pure Python by rule), so
 * no pip packages are installed.
 */
import { Template } from 'e2b';

export const TEMPLATE_NAME = 'tacet-runner';

export const TOOLCHAIN_PACKAGES = [
  'python3', // python
  'gcc', // c
  'g++', // cpp
  'default-jdk-headless', // java (javac + java)
  'rustc', // rust
  'sqlite3', // sql
  'coreutils', // timeout(1) and date(1), used by the per-test limits
];

export const template = Template()
  .fromBaseImage()
  .aptInstall(TOOLCHAIN_PACKAGES, { noInstallRecommends: true });
