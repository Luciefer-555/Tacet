/**
 * RESEND_BASE_URL moves the mail sender, which the tests and the local demo use
 * to read mail on this machine. A production server must refuse it over plain
 * HTTP, or every account link would go to whatever listens there.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, test } from 'node:test';

import { validateRuntimeEnv } from '../lib/env.ts';
import { sendEmail } from '../lib/email.ts';

const PRODUCTION = {
  NODE_ENV: 'production', MONGODB_URI: 'mongodb://db.example/tacet', JWT_SECRET: 'a'.repeat(40),
  APP_BASE_URL: 'https://tacet.example', RESEND_API_KEY: 'key', EMAIL_FROM: 'TACET <a@tacet.example>',
  RANKING_SERVICE_SECRET: 's', NEO4J_URI: 'bolt://n', NEO4J_USER: 'u', NEO4J_PASSWORD: 'p', E2B_API_KEY: 'e',
};

describe('production refuses an email sender over plain HTTP', () => {
  test('the server does not start', () => {
    assert.throws(() => validateRuntimeEnv({ ...PRODUCTION, RESEND_BASE_URL: 'http://127.0.0.1:9' }), /RESEND_BASE_URL/);
    assert.throws(() => validateRuntimeEnv({ ...PRODUCTION, RESEND_BASE_URL: 'not a url' }), /RESEND_BASE_URL/);
    assert.doesNotThrow(() => validateRuntimeEnv(PRODUCTION));
    assert.doesNotThrow(() => validateRuntimeEnv({ ...PRODUCTION, RESEND_BASE_URL: 'https://mail.example' }));
  });

  test('and nothing is sent to one, if the server is running anyway', async () => {
    let received = 0;
    const server = http.createServer((_req, res) => { received += 1; res.end('{}'); });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const before = { ...process.env };
    Object.assign(process.env, {
      NODE_ENV: 'production', RESEND_API_KEY: 'key', EMAIL_FROM: 'a@tacet.example',
      RESEND_BASE_URL: `http://127.0.0.1:${server.address().port}`,
    });
    try {
      await assert.rejects(sendEmail({ to: 'x@demo.edu', subject: 's', body: 'b' }), /not configured/);
      assert.equal(received, 0);
    } finally {
      for (const key of ['NODE_ENV', 'RESEND_API_KEY', 'EMAIL_FROM', 'RESEND_BASE_URL']) {
        if (before[key] === undefined) delete process.env[key]; else process.env[key] = before[key];
      }
      server.close();
    }
  });
});
