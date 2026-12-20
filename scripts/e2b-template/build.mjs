/**
 * Build (or rebuild) the `tacet-runner` E2B template. Needs E2B_API_KEY in the
 * environment and is run by hand, never by CI:
 *
 *   node --env-file=.env.local scripts/e2b-template/build.mjs --allow
 *
 * Then confirm the toolchains with:
 *
 *   node --env-file=.env.local --import ./scripts/register-loader.mjs --experimental-strip-types scripts/e2b-smoke.mjs --allow --toolchains
 */
import { Template, defaultBuildLogger } from 'e2b';
import { template, TEMPLATE_NAME } from './template.mjs';

if (!process.argv.includes('--allow')) {
  console.error('Pass --allow to build the template on your E2B account.');
  process.exit(1);
}
if (!process.env.E2B_API_KEY?.trim()) {
  console.error('E2B_API_KEY is not set in the environment.');
  process.exit(1);
}

// 2 vCPU and 1 GiB: Java and rustc compile comfortably; each test also has its own 5 s limit.
await Template.build(template, TEMPLATE_NAME, { cpuCount: 2, memoryMB: 1024, onBuildLogs: defaultBuildLogger() });
console.log(`Built template ${TEMPLATE_NAME}.`);
