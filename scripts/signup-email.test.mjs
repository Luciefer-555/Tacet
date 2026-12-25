import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, afterEach, before, beforeEach, test } from 'node:test';

/** What the signup emails say, read from a stand-in for the email provider. */

const KEYS = ['NODE_ENV', 'RESEND_API_KEY', 'RESEND_BASE_URL', 'EMAIL_FROM', 'APP_BASE_URL'];
const original = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));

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
