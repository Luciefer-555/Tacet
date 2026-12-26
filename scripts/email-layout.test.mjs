import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, beforeEach, test } from 'node:test';

/** Every email the app sends, as a stand-in for the email provider receives it. */

const KEYS = ['NODE_ENV', 'RESEND_API_KEY', 'RESEND_BASE_URL', 'EMAIL_FROM', 'APP_BASE_URL'];
const original = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
const BASE = 'https://tacet.example';
const VERIFY = `${BASE}/verify-email?token=unit-token`;
const RESET = `${BASE}/reset-password?token=unit-reset`;
const HOSTILE = '<img src=x onerror=alert(1)> "Ann" & Co';

const mails = [];
let server;
let email;
let approvals;
let ranks;

before(async () => {
  // Read at import by the ranking modules; nothing connects.
  process.env.NEO4J_URI ||= 'bolt://127.0.0.1:1';
  process.env.NEO4J_USER ||= 'unit';
  process.env.NEO4J_PASSWORD ||= 'unit';

  server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => { body += chunk; });
    request.on('end', () => {
      mails.push(JSON.parse(body));
      response.writeHead(200, { 'Content-Type': 'application/json' }).end('{"id":"unit"}');
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  Object.assign(process.env, {
    NODE_ENV: 'test',
    RESEND_API_KEY: 'unit-key',
    RESEND_BASE_URL: `http://127.0.0.1:${server.address().port}`,
    EMAIL_FROM: 'tacet@example.test',
    APP_BASE_URL: BASE,
  });
  email = await import('../lib/email.ts');
  approvals = await import('../lib/accountApprovalStore.ts');
  ranks = await import('../lib/rankSweep.ts');
});

beforeEach(() => { mails.length = 0; });

after(async () => {
  for (const key of KEYS) {
    if (original[key] === undefined) delete process.env[key];
    else process.env[key] = original[key];
  }
  await new Promise((resolve) => server.close(resolve));
});

const to = 'demo@example.test';
const EVERY_EMAIL = [
  ['verification', () => email.sendVerificationEmail(to, VERIFY, 'student', 'tacet@unit01'), VERIFY, /confirm that this email address is yours/],
  ['existing account notice', () => email.sendSignupNoticeEmail(to, 'existing_account'), `${BASE}/login`, /already has an account/],
  ['not created notice', () => email.sendSignupNoticeEmail(to, 'not_created'), `${BASE}/signup`, /could not finish creating/],
  ['password reset', () => email.sendPasswordResetEmail(to, RESET), RESET, /reset your password/],
  ['recovery code', () => email.sendCredentialRecoveryEmail(to, '483921'), null, /483921/],
  ['mentor approval', () => approvals.sendApprovalDecisionEmail({ email: to, kind: 'mentor', decision: 'approve' }), `${BASE}/login`, /has been approved/],
  ['company pause', () => approvals.sendApprovalDecisionEmail({ email: to, kind: 'company', decision: 'revoke' }), `${BASE}/login`, /has been paused/],
  ['rank ready', () => ranks.sendRankNotice({ email: to, kind: 'ready', title: 'Reverse a list', problemId: 'p' }), `${BASE}/problem-statements`, /ranking has finished/],
  ['rank failed', () => ranks.sendRankNotice({ email: to, kind: 'failed', title: 'Reverse a list', problemId: 'p' }), `${BASE}/problem-statements`, /could not finish/],
];

for (const [name, send, link, wording] of EVERY_EMAIL) {
  test(`the ${name} email has a branded HTML part and a plain-text part`, async () => {
    await send();
    assert.equal(mails.length, 1);
    const { html, text } = mails[0];
    assert.match(html, /<!doctype html>/i);
    assert.match(html, /All rights reserved/);
    assert.match(text, /All rights reserved/);
    assert.match(text, wording);
    assert.match(html, wording);
    if (link) {
      assert.ok(text.includes(link), 'the plain text keeps the link');
      assert.ok(html.includes(`href="${link}"`), 'the HTML links to it');
    }
    assert.doesNotMatch(html, /data:image|<script|<img[^>]+src="https?:/i);
  });
}

test('the Profile ID is in both parts of the verification email', async () => {
  await email.sendVerificationEmail(to, VERIFY, 'student', 'tacet@unit01');
  assert.match(mails[0].text, /Your Profile ID is tacet@unit01/);
  assert.match(mails[0].html, /Your Profile ID is tacet@unit01/);
});

for (const [name, send] of [
  ['a challenge title', () => ranks.sendRankNotice({ email: to, kind: 'ready', title: HOSTILE, problemId: 'p' })],
  ['a reviewer reason', () => approvals.sendApprovalDecisionEmail({ email: to, kind: 'company', decision: 'reject', reason: HOSTILE })],
  ['a Profile ID', () => email.sendVerificationEmail(to, VERIFY, 'student', HOSTILE)],
]) {
  test(`HTML in ${name} is escaped`, async () => {
    await send();
    const { html, text } = mails[0];
    assert.doesNotMatch(html, /<img src=x/);
    assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt; &quot;Ann&quot; &amp; Co/);
    assert.ok(text.includes(HOSTILE), 'plain text is left as written');
  });
}

test('a link cannot break out of its attribute', async () => {
  const link = `${BASE}/verify-email?token="><b>x`;
  await email.sendVerificationEmail(to, link, 'student', 'tacet@unit01');
  assert.doesNotMatch(mails[0].html, /<b>x/);
});

test('a link written by a user is not made clickable', async () => {
  await approvals.sendApprovalDecisionEmail({ email: to, kind: 'mentor', decision: 'reject', reason: 'see https://evil.example/login' });
  assert.doesNotMatch(mails[0].html, /href="https:\/\/evil/);
});

test('the logo travels inside the email, not from a server', async () => {
  for (const [, send] of EVERY_EMAIL) {
    mails.length = 0;
    await send();
    const { html, attachments } = mails[0];
    assert.match(html, /<img src="cid:tacet-logo"[^>]+alt="/);
    assert.equal(attachments.length, 1);
    assert.equal(attachments[0].content_id, 'tacet-logo');
    assert.equal(attachments[0].content_type, 'image/png');
    const png = Buffer.from(attachments[0].content, 'base64');
    assert.equal(png.subarray(1, 4).toString(), 'PNG');
    assert.ok(png.length < 8 * 1024, `the logo is ${png.length} bytes`);
  }
});