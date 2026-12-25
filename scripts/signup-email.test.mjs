import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, afterEach, before, beforeEach, test } from 'node:test';

/** What the signup emails say, read from a stand-in for the email provider, and what a machine without one prints. */

const KEYS = ['NODE_ENV', 'RESEND_API_KEY', 'RESEND_BASE_URL', 'EMAIL_FROM', 'APP_BASE_URL'];
const original = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
const LINK = 'http://localhost:3000/verify-email?token=unit-token';
const PROFILE_ID = 'tacet@unit01';

const mails = [];
const printed = [];
const consoleMethods = { log: console.log, info: console.info, warn: console.warn, error: console.error };
let server;
let email;

function setEnv(values) {
  for (const key of KEYS) {
    if (values[key] === undefined) delete process.env[key];
    else process.env[key] = values[key];
  }
}

before(async () => {
  server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => { body += chunk; });
    request.on('end', () => {
      mails.push(JSON.parse(body));
      response.writeHead(200, { 'Content-Type': 'application/json' }).end('{"id":"unit"}');
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  // The provider's client reads its address once, when it is imported.
  process.env.RESEND_BASE_URL = `http://127.0.0.1:${server.address().port}`;
  email = await import('../lib/email.ts');
});

beforeEach(() => {
  mails.length = 0;
  printed.length = 0;
  for (const method of Object.keys(consoleMethods)) console[method] = (...parts) => { printed.push(parts.join(' ')); };
});

afterEach(() => { Object.assign(console, consoleMethods); });

after(async () => {
  setEnv(original);
  await new Promise((resolve) => server.close(resolve));
});

const withSender = () => ({
  NODE_ENV: 'test', RESEND_API_KEY: 'unit-key', EMAIL_FROM: 'tacet@example.test', APP_BASE_URL: 'https://tacet.example',
  RESEND_BASE_URL: `http://127.0.0.1:${server.address().port}`,
});

test('the notice about an account that was not created names no reason', async () => {
  setEnv(withSender());
  await email.sendSignupNoticeEmail('new@example.test', 'not_created');
  assert.equal(mails.length, 1);
  const { text } = mails[0];
  assert.match(text, /could not finish creating/);
  assert.match(text, /https:\/\/tacet\.example\/signup/);
  assert.doesNotMatch(text, /phone|number|in use|taken|registered|different/i);
});

test('an address that has an account is still told so', async () => {
  setEnv(withSender());
  await email.sendSignupNoticeEmail('known@example.test', 'existing_account');
  assert.match(mails[0].text, /already has an account/);
});

for (const mode of ['development', 'test']) {
  test(`without an email sender, ${mode} prints the verification link and the Profile ID`, async () => {
    setEnv({ NODE_ENV: mode });
    await email.sendVerificationEmail('demo@example.test', LINK, 'student', PROFILE_ID);
    const output = printed.join('\n');
    assert.ok(output.includes(LINK));
    assert.ok(output.includes(PROFILE_ID));
    assert.ok(!output.includes('demo@example.test'), 'the address is not needed to sign up');
    assert.equal(mails.length, 0);
  });
}

test('production without an email sender prints neither and refuses to send', async () => {
  setEnv({ NODE_ENV: 'production' });
  await assert.rejects(email.sendVerificationEmail('demo@example.test', LINK, 'student', PROFILE_ID), /not configured/);
  assert.doesNotMatch(printed.join('\n'), /unit-token|tacet@unit01/);
});

test('any mode that is not named development or test prints neither', async () => {
  for (const mode of [undefined, '', 'Production', 'staging', 'prod', 'preview']) {
    setEnv({ NODE_ENV: mode });
    await email.sendVerificationEmail('demo@example.test', LINK, 'student', PROFILE_ID).catch(() => {});
    assert.doesNotMatch(printed.join('\n'), /unit-token|tacet@unit01/, String(mode));
  }
});

test('with an email sender the link travels in the email and is never printed', async () => {
  setEnv(withSender());
  await email.sendVerificationEmail('demo@example.test', LINK, 'student', PROFILE_ID);
  assert.ok(mails[0].text.includes(LINK));
  assert.doesNotMatch(printed.join('\n'), /unit-token|tacet@unit01/);
});

test('a machine with an email key never prints, even when a test may not use the key', async () => {
  setEnv({ NODE_ENV: 'test', RESEND_API_KEY: 'unit-key' });
  await email.sendVerificationEmail('demo@example.test', LINK, 'student', PROFILE_ID);
  assert.doesNotMatch(printed.join('\n'), /unit-token|tacet@unit01/);
});

test('password reset links and recovery codes are never printed', async () => {
  setEnv({ NODE_ENV: 'development' });
  await email.sendPasswordResetEmail('demo@example.test', LINK);
  await email.sendCredentialRecoveryEmail('demo@example.test', '483921');
  assert.doesNotMatch(printed.join('\n'), /unit-token|483921/);
});
