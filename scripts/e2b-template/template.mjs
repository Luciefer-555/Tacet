/**
 * The `tacet-runner` E2B template: E2B's own base image plus every toolchain
 * the challenge languages need. lib/runner/policy.ts LANGUAGE_COMMANDS is the
 * other half of this file; a language added there needs its compiler here.
 *
 * Rust comes from rustup at one pinned version: Debian's package is years
 * behind what students write. To upgrade, change RUST_VERSION and rebuild.
 *
 * Node, TypeScript, Go and .NET are pinned too, and live under /opt/tacet so
 * that nothing already in the image changes. The commands name them by absolute
 * path.
 *
 * Python stays stdlib-only for grading (problems are pure Python by rule).
 * pandas and NumPy go into their own virtual environment, for a data science
 * template that does not exist yet; `python3` cannot import them.
 */
import { Template } from 'e2b';

export const TEMPLATE_NAME = 'tacet-runner';

export const RUST_VERSION = '1.100.1';
const RUSTUP_VERSION = '1.29.4';
/** SHA-256 of that rustup-init for x86_64 Linux, from static.rust-lang.org. */
const RUSTUP_SHA256 = 'dd881cd289f588cae10e098b675fe77e2dc66cba7246a2ef2381f33a0f363c13';

export const NODE_VERSION = '26.15.1';
/** From https://nodejs.org/dist/v26.15.1/SHASUMS256.txt */
const NODE_SHA256 = '1866b4e5a0116e006cdffd40c32980429760613406df18fa5e8900efd0a662cd';
export const TYPESCRIPT_VERSION = '7.1.2';
const NODE_TYPES_VERSION = '26.6.12';
const UNDICI_TYPES_VERSION = '8.9.0';
export const GO_VERSION = '1.27.5';
/** From https://go.dev/dl/?mode=json */
const GO_SHA256 = '174b28eaedab04ef98bf14ee72d24122d14f66fcde618c76028b61d9f88fff91';
export const DOTNET_SDK_VERSION = '10.0.405';
/** From https://builds.dotnet.microsoft.com/dotnet/release-metadata/10.0/releases.json */
const DOTNET_SHA512 = '04194d97c08e371b9a91fa0617ad23dc6b228d3f7c776201c01af1433d569f95f3f30c88c6617c3bbc70f54eb8b4c4333a8b02bdb3ec80fb684dce54e2a37da5';
/** Every package pip installs, dependencies included: it is run with --no-deps. */
export const DATA_SCIENCE_PACKAGES = ['numpy==2.4.6', 'pandas==3.1.2', 'python-dateutil==2.9.0.post0', 'six==1.17.0'];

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

/** Download one archive, check it against its published digest, and unpack it. */
const fetchChecked = ({ url, file, tool, digest, into, strip = '' }) => [
  'cd /tmp',
  `curl --proto '=https' --tlsv1.2 -sSfL -o ${file} ${url}`,
  `echo "${digest}  ${file}" | ${tool} -c -`,
  `mkdir -p ${into}`,
  `tar -xzf ${file} -C ${into}${strip}`,
  `rm ${file}`,
];

export const NODE_INSTALL = [
  ...fetchChecked({ url: `https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-x64.tar.gz`, file: 'node.tar.gz', tool: 'sha256sum', digest: NODE_SHA256, into: '/opt/tacet/node', strip: ' --strip-components=1' }),
  '/opt/tacet/node/bin/node --version',
].join(' && ');

export const TYPESCRIPT_INSTALL = [
  `PATH=/opt/tacet/node/bin:$PATH npm install --prefix /opt/tacet/ts --no-audit --no-fund --ignore-scripts typescript@${TYPESCRIPT_VERSION} @types/node@${NODE_TYPES_VERSION} undici-types@${UNDICI_TYPES_VERSION}`,
  'chmod -R a+rX /opt/tacet/ts',
  '/opt/tacet/node/bin/node /opt/tacet/ts/node_modules/typescript/bin/tsc --version',
].join(' && ');

// The standard library is compiled once here, so a student's compile does not
// spend its time limit on it. Each sandbox is used once, so a shared writable
// cache cannot carry anything from one submission to another.
export const GO_INSTALL = [
  ...fetchChecked({ url: `https://go.dev/dl/go${GO_VERSION}.linux-amd64.tar.gz`, file: 'go.tar.gz', tool: 'sha256sum', digest: GO_SHA256, into: '/opt/tacet' }),
  'mkdir -p /opt/tacet/gocache',
  'GOCACHE=/opt/tacet/gocache GOTOOLCHAIN=local GOPROXY=off CGO_ENABLED=0 /opt/tacet/go/bin/go build std',
  'chmod -R a+rwX /opt/tacet/gocache',
  '/opt/tacet/go/bin/go version',
].join(' && ');

export const DOTNET_INSTALL = [
  ...fetchChecked({ url: `https://builds.dotnet.microsoft.com/dotnet/Sdk/${DOTNET_SDK_VERSION}/dotnet-sdk-${DOTNET_SDK_VERSION}-linux-x64.tar.gz`, file: 'dotnet.tar.gz', tool: 'sha512sum', digest: DOTNET_SHA512, into: '/opt/tacet/dotnet' }),
  'DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=1 /opt/tacet/dotnet/dotnet --version',
].join(' && ');

/** Each line is single-quoted for the shell, so none may hold a single quote. */
const writeLines = (path, lines) => `printf '%s\\n' ${lines.map((line) => `'${line}'`).join(' ')} > ${path}`;

/** A plain console project. Its list of package sources is empty, so a restore can fetch nothing. */
export const CSHARP_INSTALL = [
  'mkdir -p /opt/tacet/csharp',
  writeLines('/opt/tacet/csharp/main.csproj', [
    '<Project Sdk="Microsoft.NET.Sdk">',
    '  <PropertyGroup>',
    '    <OutputType>Exe</OutputType>',
    '    <TargetFramework>net10.0</TargetFramework>',
    '    <AssemblyName>main</AssemblyName>',
    '    <ImplicitUsings>enable</ImplicitUsings>',
    '    <Nullable>disable</Nullable>',
    '    <UseAppHost>false</UseAppHost>',
    '    <InvariantGlobalization>true</InvariantGlobalization>',
    '  </PropertyGroup>',
    '</Project>',
  ]),
  writeLines('/opt/tacet/csharp/nuget.config', ['<configuration><packageSources><clear /></packageSources></configuration>']),
  writeLines('/opt/tacet/csharp/build.sh', [
    '#!/bin/bash',
    '# Build Program.cs in the current directory as a console project, with no network.',
    'export DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1 DOTNET_SKIP_FIRST_TIME_EXPERIENCE=1 DOTNET_GENERATE_ASPNET_CERTIFICATE=false DOTNET_CLI_WORKLOAD_UPDATE_NOTIFY_DISABLE=1',
    'export DOTNET_EnableWriteXorExecute=0 DOTNET_EnableDiagnostics=0 DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=1',
    'export MSBUILDDISABLENODEREUSE=1 DOTNET_CLI_USE_MSBUILD_SERVER=0 MSBuildEnableWorkloadResolver=false',
    'cp /opt/tacet/csharp/main.csproj /opt/tacet/csharp/nuget.config . || exit 2',
    'exec /opt/tacet/dotnet/dotnet build main.csproj -c Release -o out --nologo -v quiet -p:UseSharedCompilation=false -clp:NoSummary',
  ]),
  'chmod -R a+rX /opt/tacet/csharp',
].join(' && ');

export const DATA_SCIENCE_INSTALL = [
  'python3 -m venv /opt/tacet/datascience',
  `/opt/tacet/datascience/bin/pip install --no-cache-dir --only-binary=:all: --no-deps ${DATA_SCIENCE_PACKAGES.join(' ')}`,
  'chmod -R a+rX /opt/tacet/datascience',
  '/opt/tacet/datascience/bin/python -I -c "import numpy, pandas; print(numpy.__version__, pandas.__version__)"',
].join(' && ');

/** The steps added after Rust, in order. A new one goes at the end, so the layers before it are reused. */
export const ADDED_STEPS = [NODE_INSTALL, TYPESCRIPT_INSTALL, GO_INSTALL, DOTNET_INSTALL, CSHARP_INSTALL, DATA_SCIENCE_INSTALL];

export const template = ADDED_STEPS.reduce(
  (built, step) => built.runCmd(step, { user: 'root' }),
  Template()
    .fromBaseImage()
    .aptInstall(TOOLCHAIN_PACKAGES, { noInstallRecommends: true })
    .runCmd(RUST_INSTALL, { user: 'root' }),
);
