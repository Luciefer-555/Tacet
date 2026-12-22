/**
 * The `tacet-runner` E2B template: E2B's own base image plus every toolchain
 * the challenge languages need. lib/runner/policy.ts LANGUAGE_COMMANDS is the
 * other half of this file; a language added there needs its compiler here.
 *
 * Rust comes from rustup at one pinned version: Debian's package is years
 * behind what students write. To upgrade, change RUST_VERSION and rebuild.
 *
 * Python stays stdlib-only for grading (problems are pure Python by rule), so
 * no pip packages are installed.
 */
import { Template } from 'e2b';

export const TEMPLATE_NAME = 'tacet-runner';

export const RUST_VERSION = '1.100.1';
const RUSTUP_VERSION = '1.29.4';
/** SHA-256 of that rustup-init for x86_64 Linux, from static.rust-lang.org. */
const RUSTUP_SHA256 = 'dd881cd289f588cae10e098b675fe77e2dc66cba7246a2ef2381f33a0f363c13';

export const TOOLCHAIN_PACKAGES = [
  'python3', // python
  'gcc', // c
  'g++', // cpp
  'default-jdk-headless', // java (javac + java)
  'libc6-dev', // headers and libc to link c and rust
  'curl', // fetches rustup
  'ca-certificates',
  'sqlite3', // sql
  'coreutils', // timeout(1) and date(1), used by the per-test limits
];

// Students' code runs as another user and without RUSTUP_HOME, so rustc is
// linked straight to the toolchain's own binary, not to the rustup proxy.
const RUST_INSTALL = [
  'cd /tmp',
  `curl --proto '=https' --tlsv1.2 -sSfO https://static.rust-lang.org/rustup/archive/${RUSTUP_VERSION}/x86_64-unknown-linux-gnu/rustup-init`,
  `echo "${RUSTUP_SHA256}  rustup-init" | sha256sum -c -`,
  'chmod +x rustup-init',
  `RUSTUP_HOME=/usr/local/rustup CARGO_HOME=/usr/local/cargo ./rustup-init -y --no-modify-path --profile minimal --default-toolchain ${RUST_VERSION} `,
  `ln -s /usr/local/rustup/toolchains/${RUST_VERSION}-x86_64-unknown-linux-gnu/bin/rustc /usr/local/bin/rustc`,
  'chmod -R a+rX /usr/local/rustup',
  'rm rustup-init',
  'rustc --version',
].join(' && ');

export const template = Template()
  .fromBaseImage()
  .aptInstall(TOOLCHAIN_PACKAGES, { noInstallRecommends: true })
  .runCmd(RUST_INSTALL, { user: 'root' });
