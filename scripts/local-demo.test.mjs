/**
 * The local demo (npm run demo:local) runs the real app against throwaway data.
 * What these hold: it can never touch a real database or mail anybody, its email
 * stand-in cannot be used in production, and it counts what it spends.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { pathToFileURL } from 'node:url';

import { assertDemoDatabase, assertDemoShell, demoAppEnv, readKeys, spendCap } from './demo/env.mjs';
import { startEmailStandIn, startMeter } from './demo/services.mjs';

const scratch = mkdtempSync(path.join(tmpdir(), 'tacet-demo-test-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

describe('the demo cannot reach anything real', () => {
  test('it refuses a shell that says it is production', () => {
    assert.throws(() => assertDemoShell({ NODE_ENV: 'production' }), /production/i);
    assert.doesNotThrow(() => assertDemoShell({}));
  });

  test('it refuses any database but the local demo one', () => {
    assert.doesNotThrow(() => assertDemoDatabase('mongodb://127.0.0.1:27391/tacet_demo'));
    for (const uri of [
      'mongodb+srv://user:pw@cluster.example/tacet_demo',
      'mongodb://db.example:27017/tacet_demo',
      'mongodb://127.0.0.1:27017/seeby',
      'mongodb://127.0.0.1:27017,db.example:27017/tacet_demo',
    ]) assert.throws(() => assertDemoDatabase(uri), /demo database/, uri);
  });

  test("an .env file in the repo cannot override the demo's settings", () => {
    const root = mkdtempSync(path.join(scratch, 'repo-'));
    writeFileSync(path.join(root, '.env.local'), 'MONGODB_URI=mongodb+srv://real.example/seeby\nRESEND_API_KEY=real\nSECRET_EXTRA=real\n');
    writeFileSync(path.join(root, '.env'), 'export NEO4J_URI="bolt+s://real.example"\n');
    const env = demoAppEnv({ root, shell: process.env, settings: { MONGODB_URI: 'mongodb://127.0.0.1:1/tacet_demo' } });

    // What `next start` does with these files, in a process given this environment.
    const nextEnv = pathToFileURL(path.resolve('node_modules/@next/env/dist/index.js')).href;
    const seen = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e',
      `const m = await import(${JSON.stringify(nextEnv)}); (m.default ?? m).loadEnvConfig(process.argv[1], false, { info() {}, error() {} });` +
      `console.log(JSON.stringify([process.env.MONGODB_URI, process.env.RESEND_API_KEY, process.env.SECRET_EXTRA, process.env.NEO4J_URI]));`,
      root], { env, encoding: 'utf8' }));
    assert.deepEqual(seen, ['mongodb://127.0.0.1:1/tacet_demo', '', '', '']);
  });

  test('the environment it builds carries nothing else from the shell', () => {
    const env = demoAppEnv({ root: scratch, shell: { PATH: 'p', MONGODB_URI: 'real', SOMETHING: 'x' }, settings: {} });
    assert.equal(env.PATH, 'p');
    assert.equal(env.MONGODB_URI, undefined);
    assert.equal(env.SOMETHING, undefined);
  });

  test('it takes only the named keys from env files, the first file that has one winning', () => {
    const first = path.join(scratch, 'first.env');
    const second = path.join(scratch, 'second.env');
    writeFileSync(first, 'E2B_API_KEY=\nNVIDIA_API_KEY="nvidia-1"\nMONGODB_URI=real\n');
    writeFileSync(second, 'E2B_API_KEY=e2b-2 # note\nNVIDIA_API_KEY=nvidia-2\n');
    const { values, sources } = readKeys([path.join(scratch, 'missing'), first, second], ['E2B_API_KEY', 'NVIDIA_API_KEY']);
    assert.deepEqual(values, { E2B_API_KEY: 'e2b-2', NVIDIA_API_KEY: 'nvidia-1' });
    assert.deepEqual(sources, { E2B_API_KEY: second, NVIDIA_API_KEY: first });
  });
});

describe('the email stand-in', () => {
  const mail = {
    from: 'TACET <demo@tacet.test>', to: 'asha@demo.edu', subject: 'Verify your Tacet student account',
    text: 'Open this link:\n\nhttp://localhost:3200/verify-email?token=abc123\n\nYour Profile ID is tacet@ABC123. You need it to log in.',
  };

  test('logs each link and Profile ID, and keeps the latest in a file', async () => {
    const file = path.join(scratch, 'mail.txt');
    const lines = [];
    const standIn = await startEmailStandIn({ env: {}, file, log: (line) => lines.push(line) });
    try {
      const response = await fetch(`${standIn.url}/emails`, { method: 'POST', body: JSON.stringify(mail) });
      assert.equal(response.status, 200);
      assert.ok((await response.json()).id);
      const log = lines.join('\n');
      assert.match(log, /verify-email\?token=abc123/);
      assert.match(log, /tacet@ABC123/);
      assert.match(readFileSync(file, 'utf8'), /verify-email\?token=abc123/);
      assert.equal((await standIn.waitFor('asha@demo.edu')).link, 'http://localhost:3200/verify-email?token=abc123');
    } finally {
      await standIn.close();
    }
  });

  test('keeps a character that arrives in two pieces whole', async () => {
    const file = path.join(scratch, 'split.txt');
    const standIn = await startEmailStandIn({ env: {}, file, log() {} });
    try {
      const body = Buffer.from(JSON.stringify({ ...mail, text: 'Hello Zoë' }));
      const cut = body.indexOf(Buffer.from('ë')) + 1;
      await new Promise((resolve, reject) => {
        const request = http.request(`${standIn.url}/emails`, { method: 'POST' }, (response) => response.resume().on('end', resolve));
        request.on('error', reject);
        request.write(body.subarray(0, cut));
        setTimeout(() => request.end(body.subarray(cut)), 50);
      });
      assert.match(readFileSync(file, 'utf8'), /Hello Zoë/);
    } finally {
      await standIn.close();
    }
  });

  test('does not start when the environment says production', async () => {
    await assert.rejects(
      startEmailStandIn({ env: { NODE_ENV: 'production' }, file: path.join(scratch, 'no.txt'), log() {} }),
      /production/i,
    );
  });
});

describe('the spend meter', () => {
  test('takes a cap from the settings, including none at all', () => {
    assert.equal(spendCap({}, 'CAP', 200), 200);
    assert.equal(spendCap({ CAP: '0' }, 'CAP', 200), 0);
    assert.equal(spendCap({ CAP: '7' }, 'CAP', 200), 7);
    assert.equal(spendCap({ CAP: 'lots' }, 'CAP', 200), 200);
  });

  test('passes calls through, counts them, and refuses past the cap', async () => {
    const seen = [];
    const upstream = http.createServer((req, res) => {
      seen.push(`${req.method} ${req.url} ${req.headers['x-api-key'] ?? ''}`);
      res.writeHead(201, { 'Content-Type': 'application/json' }).end('{"ok":true}');
    });
    await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${upstream.address().port}`;
    const lines = [];
    const meter = await startMeter({ sandboxLimit: 2, modelLimit: 1, e2bOrigin: origin, nimOrigin: origin, log: (line) => lines.push(line) });
    try {
      const create = () => fetch(`${meter.e2bUrl}/sandboxes`, { method: 'POST', headers: { 'x-api-key': 'k' }, body: '{}' });
      assert.equal((await create()).status, 201);
      assert.equal((await fetch(`${meter.e2bUrl}/sandboxes/abc`, { method: 'DELETE' })).status, 201);
      assert.equal((await create()).status, 201);
      assert.equal((await create()).status, 429);
      assert.equal((await fetch(meter.nimUrl, { method: 'POST', body: '{}' })).status, 201);
      assert.equal((await fetch(meter.nimUrl, { method: 'POST', body: '{}' })).status, 429);
      assert.equal((await fetch(meter.modelCallUrl, { method: 'POST' })).status, 429);
      assert.deepEqual(meter.counts(), { sandboxes: 2, modelCalls: 1 });
      // A refused call never reaches the service.
      assert.deepEqual(seen, [
        'POST /sandboxes k', 'DELETE /sandboxes/abc ', 'POST /sandboxes k', 'POST /v1/chat/completions ',
      ]);
      assert.match(lines.join('\n'), /E2B sandboxes: 2\/2/);
      assert.match(lines.join('\n'), /model calls: 1\/1/);
    } finally {
      await meter.close();
      upstream.close();
    }
  });
});
