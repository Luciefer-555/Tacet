import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  declaredVariables,
  filledSecrets,
  missingFromEnvExample,
  parseComposeFile,
  publicPortOffenders,
  publishedHostPort,
  referencedVariables,
  undeclaredNetworks,
  unnamedDataVolumes,
} from '../lib/deploymentChecks.ts';

/**
 * The deployment files, checked as code.
 *
 * A `ports:` line on an internal service would publish it to the internet; a
 * bind mount where a named volume belongs loses the pilot's data on the
 * next `docker compose down -v`; a value left in the committed `.env.example`
 * is a leaked secret. None of those is visible in review, so they are tests.
 */

const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const compose = parseComposeFile(read('docker-compose.yml'));
const envExample = read('.env.example');

test('the parser reads services, networks, named volumes and ports', () => {
  const file = parseComposeFile(`
services:
  web:
    image: nginx:1.27
    ports:
      - "80:80"
    networks:
      - edge
  worker:
    build: ./worker
    privileged: true
    volumes:
      - data:/var/lib/data
    networks:
      - private

networks:
  edge:
  private:
    internal: true

volumes:
  data:
`);
  assert.deepEqual(Object.keys(file.services), ['web', 'worker']);
  assert.equal(file.services.web.image, 'nginx:1.27');
  assert.deepEqual(file.services.web.ports, ['80:80']);
  assert.equal(file.services.worker.build, './worker');
  assert.equal(file.services.worker.privileged, true);
  assert.deepEqual(file.services.worker.volumes, ['data:/var/lib/data']);
  assert.deepEqual(file.networks, { edge: { internal: false }, private: { internal: true } });
  assert.deepEqual(file.volumes, ['data']);
});

test('a published host port is read whichever form it is written in', () => {
  assert.equal(publishedHostPort('8001'), '8001');
  assert.equal(publishedHostPort('80:80'), '80');
  assert.equal(publishedHostPort('127.0.0.1:8001:8001'), '8001');
});

test('the offender list names any service that publishes a port it should not', () => {
  const file = parseComposeFile(`
services:
  caddy:
    ports:
      - "443:443"
  judge0:
    ports:
      - "2358:2358"
`);
  assert.deepEqual(publicPortOffenders(file, ['caddy']), ['judge0']);
  assert.deepEqual(publicPortOffenders(file, ['caddy', 'judge0']), []);
});

test('Caddy is the only service the internet can reach', () => {
  assert.deepEqual(
    publicPortOffenders(compose, ['caddy']),
    [],
    'only the reverse proxy may publish a host port',
  );
  assert.deepEqual(compose.services.caddy.ports, ['80:80', '443:443']);
});

test('no code-execution service runs on the host: student code goes to E2B sandboxes (D-56)', () => {
  // Judge0 needed privileged containers and cgroup v1, which our hosts do not have.
  for (const name of ['judge0', 'judge0-workers', 'db', 'redis']) {
    assert.equal(compose.services[name], undefined, `${name} must not come back without a decision record`);
  }
  assert.equal(compose.networks.sandbox, undefined, 'the Judge0 sandbox network is gone');
  assert.ok(!compose.volumes.includes('judge0_db'));
  assert.ok(!Object.values(compose.services).some((service) => (service.image ?? '').includes('judge0')));
  const raw = read('docker-compose.yml');
  assert.doesNotMatch(raw, /privileged:\s*true/, 'no container needs host privileges any more');
  assert.doesNotMatch(raw, /JUDGE0_/);
});

test('the app and the ranking service get the E2B key by name only, from .env', () => {
  const raw = read('docker-compose.yml');
  assert.match(raw, /E2B_API_KEY: \$\{E2B_API_KEY\}/, 'passed through by name, never a literal');
  assert.equal((raw.match(/E2B_API_KEY: \$\{E2B_API_KEY\}/g) ?? []).length, 2, 'both the app and the ranking service');
  assert.doesNotMatch(raw, /E2B_API_KEY:\s*['"]?e2b_/, 'no key value in the compose file');
});

test('the data stores keep their data in declared named volumes', () => {
  assert.deepEqual(unnamedDataVolumes(compose, ['mongo', 'neo4j']), []);
  for (const name of ['mongo_data', 'neo4j_data']) {
    assert.ok(compose.volumes.includes(name), `${name} must be a named volume`);
  }
  assert.ok(compose.services.mongo.volumes.some((entry) => entry.startsWith('mongo_data:')));
  assert.ok(compose.services.neo4j.volumes.some((entry) => entry.startsWith('neo4j_data:')));
});

test('every network a service joins is declared', () => {
  assert.deepEqual(undeclaredNetworks(compose), []);
});

test('the ranking service image is pinned to Python 3.12', () => {
  const dockerfile = read('ranking-service/Dockerfile');
  const from = /^FROM\s+(\S+)/m.exec(dockerfile);
  assert.ok(from, 'the ranking service needs a Dockerfile with a FROM line');
  assert.match(from[1], /^python:3\.12(\.\d+)?-/, `pinned to 3.12, found ${from[1]}`);
  assert.ok(!/^FROM\s+python:(3\.13|latest|3-)/m.test(dockerfile));
  // One worker, because the rate limiter is per process (D-44).
  assert.match(dockerfile, /--workers",\s*"1"/);
});

test('the ranking service image installs Tesseract, while it is still root', () => {
  const dockerfile = read('ranking-service/Dockerfile').replaceAll(/^#.*$/gm, '');
  const install = dockerfile.search(/apt-get install [^\n]*\btesseract-ocr\b/);
  assert.ok(install > 0, 'a scanned answer cannot be read without it');
  assert.ok(install < dockerfile.indexOf('USER ranking'));
  assert.doesNotMatch(read('ranking-service/sand_flea.py'), /[A-Z]:\\/, 'a Windows path does not exist in the image');
});

test('the compose file builds the ranking service rather than pulling an image', () => {
  assert.equal(compose.services['ranking-service'].image, null);
  assert.equal(compose.services.app.image, null);
  for (const name of ['mongo', 'neo4j', 'caddy']) {
    assert.ok(compose.services[name].image, `${name} needs an image`);
    assert.match(compose.services[name].image, /:[\w.-]+$/, `${name}'s image must be pinned, not :latest or untagged`);
    assert.ok(!compose.services[name].image.endsWith(':latest'), `${name} must not float on :latest`);
  }
});

test('every variable the deployment files reference is in .env.example', () => {
  const needed = [
    ...referencedVariables(read('docker-compose.yml')),
    ...referencedVariables(read('Caddyfile')).filter((name) => name.startsWith('TACET_')),
  ];
  assert.ok(needed.length > 10, 'the compose file should be reading its configuration from the environment');
  assert.deepEqual(missingFromEnvExample(envExample, needed), []);
});

test('.env.example carries no values for anything that looks like a secret', () => {
  assert.deepEqual(filledSecrets(envExample), [], 'the template is committed; a filled secret is a leaked secret');
});

test('.env.example still declares what production requires', () => {
  const declared = new Set(declaredVariables(envExample));
  for (const name of [
    'MONGODB_URI', 'JWT_SECRET', 'APP_BASE_URL', 'RESEND_API_KEY', 'EMAIL_FROM',
    'RANKING_SERVICE_SECRET', 'NEO4J_URI', 'NEO4J_USER', 'NEO4J_PASSWORD',
    'NVIDIA_API_KEY', 'E2B_API_KEY', 'TACET_DOMAIN',
  ]) {
    assert.ok(declared.has(name), `${name} must be in the template`);
  }
});

test('the Caddyfile serves the configured domain and nothing hardcoded', () => {
  const caddyfile = read('Caddyfile');
  assert.match(caddyfile, /\{\$TACET_DOMAIN\}/, 'the domain comes from the environment');
  assert.match(caddyfile, /reverse_proxy app:3000/, 'it proxies to the app container by service name');
  assert.match(caddyfile, /Strict-Transport-Security/);
});

test('the backup script keeps its dump off the container and prunes old ones', () => {
  const script = read('scripts/backup-mongo.sh');
  assert.match(script, /set -euo pipefail/, 'a backup that half-fails silently is worse than none');
  assert.match(script, /mongodump/);
  assert.match(script, /BACKUP_KEEP_DAYS/, 'old dumps are pruned, or the disk fills');
  assert.ok(!/MONGO_ROOT_PASSWORD=\S/.test(script), 'the password is read from the environment, never written here');
});

test('the public site refuses /api/internal before it reaches the app', () => {
  const caddyfile = read('Caddyfile');
  const site = caddyfile.slice(caddyfile.indexOf('{$TACET_DOMAIN} {'), caddyfile.indexOf('www.{$TACET_DOMAIN}'));
  assert.match(site, /@internal\s+path\s+\/api\/internal\*/, 'the matcher covers the path and everything that starts with it');
  assert.match(site, /respond\s+@internal\s+404/, 'Caddy answers it itself');
});

test('the deadline sweep secret reaches the app by name and is declared in the template', () => {
  const compose = read('docker-compose.yml');
  assert.match(compose, /RANK_SWEEP_SECRET:\s*\$\{RANK_SWEEP_SECRET\}/);
  const declared = new Set(declaredVariables(envExample));
  assert.ok(declared.has('RANK_SWEEP_SECRET'));
  assert.ok(declared.has('RANK_SWEEP_BATCH'));
  assert.deepEqual(filledSecrets(envExample), []);
});

test('Caddy sets X-Real-IP on every proxied request, which overwrites anything the client sent', () => {
  // Caddy docs, reverse_proxy header_up: `header_up Name value` sets the header "overwriting any
  // existing values". The sweep route refuses any request that still carries X-Real-IP.
  const caddyfile = read('Caddyfile');
  const site = caddyfile.slice(caddyfile.indexOf('{$TACET_DOMAIN} {'), caddyfile.indexOf('www.{$TACET_DOMAIN}'));
  // The block holds {placeholders}, so it ends at the closing brace on its own line, not the first "}".
  const proxyBlock = site.match(/reverse_proxy\s+app:3000\s*\{\r?\n([\s\S]*?)\r?\n\t\}/);
  assert.ok(proxyBlock, 'the app is proxied with a block that can carry header_up lines');
  assert.match(proxyBlock[1], /^\s*header_up\s+X-Real-IP\s+\{remote_host\}\s*$/m);
  assert.doesNotMatch(proxyBlock[1], /header_up\s+-X-Real-IP|header_up\s+\+X-Real-IP/i, 'it sets the header; it must not delete or append to it');
  assert.equal((site.match(/reverse_proxy/g) ?? []).length, 1, 'there is one proxied route, so no path reaches the app without the header');
  assert.doesNotMatch(caddyfile, /trusted_proxies/, 'no proxy is trusted to have set client headers for us');
});

test('the internal-route matcher is a prefix, so no suffix or encoded spelling slips past it', () => {
  // Observed against a real caddy:2.8-alpine (DEPLOY.md, section 9): the exact form
  // "/api/internal /api/internal/*" let "/api/internal;x/..." and "/api/internal%00/..." through.
  const caddyfile = read('Caddyfile');
  assert.match(caddyfile, /^\s*@internal\s+path\s+\/api\/internal\*\s*$/m);
  assert.doesNotMatch(caddyfile, /@internal\s+path[^\n]*\/api\/internal\/\*/, 'the slash-star form is the one that leaked');
});

test('the internal-route block comes before the proxy, so it is answered first', () => {
  // Caddy's directive order puts respond before reverse_proxy whatever the order in the file; the
  // file keeps them in that order as well so a reader sees it.
  const caddyfile = read('Caddyfile');
  assert.ok(caddyfile.indexOf('respond @internal 404') < caddyfile.indexOf('reverse_proxy app:3000'));
});
