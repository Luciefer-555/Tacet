import assert from 'node:assert/strict';
import test from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

import { FREE_EMAIL_DOMAINS, isWorkEmail } from '../lib/workEmail.ts';
import { registerSchema } from '../lib/registrationSecurity.ts';

/** Company signup: work addresses only, one answer whatever already exists, and its limits. */

let mongod;
let store;
let limits;

test.before(async () => {
  process.env.APP_BASE_URL = 'https://tacet.test';
  mongod = await MongoMemoryServer.create();
  const url = new URL(mongod.getUri());
  url.pathname = '/company_signup_test';
  await mongoose.connect(url.toString());
  store = await import('../lib/companySignupStore.ts');
  limits = await import('../lib/recoveryRateLimit.ts');
  const { default: User } = await import('../models/user.ts');
  await User.init();
});

test.after(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

const collection = (name) => mongoose.connection.db.collection(name);
let serial = 0;
function signup(change = {}) {
  serial += 1;
  return { username: 'Asha Rao', companyName: 'Acme Robotics', email: `desk${serial}@acme.test`, phone: `+9190000${serial}0000`, password: 'a-long-password', skills: [], ...change };
}

/** Sign up and send the mail, recording what would have gone out. */
async function run(input) {
  const sent = [];
  const mail = await store.signUpCompany(input, {
    verification: async (user) => { sent.push({ kind: 'verification', to: user.email }); },
    notice: async (to, kind) => { sent.push({ kind, to }); },
  });
  await mail();
  return sent;
}

const form = { username: 'Asha Rao', phone: '+919000000000', password: 'a-long-password', dateOfBirth: '1990-01-01', role: 'hiring_manager', collegeName: 'Acme Robotics' };

test('free email providers are refused for a company, in any case and on any subdomain', () => {
  for (const domain of ['gmail.com', 'outlook.com', 'hotmail.com', 'hotmail.co.uk', 'yahoo.com', 'yahoo.co.in', 'proton.me', 'protonmail.com', 'icloud.com', 'rediffmail.com', 'mailinator.com']) {
    assert.ok(FREE_EMAIL_DOMAINS.has(domain), `${domain} is not in the list`);
    assert.equal(isWorkEmail(`desk@${domain}`), false, domain);
    assert.equal(isWorkEmail(`Desk@${domain.toUpperCase()}`), false, domain);
    assert.equal(isWorkEmail(`desk@mail.${domain}`), false, `a subdomain of ${domain}`);
    const parsed = registerSchema.safeParse({ ...form, email: `desk@${domain}` });
    assert.equal(parsed.success, false, domain);
    assert.match(parsed.error.issues[0].message, /work email/i);
  }
});

test('a company domain passes, including one that only looks like a provider', () => {
  for (const email of ['desk@acme.com', 'desk@notgmail.com', 'desk@gmail.com.acme.in']) {
    assert.equal(isWorkEmail(email), true, email);
    assert.equal(registerSchema.safeParse({ ...form, email }).success, true, email);
  }
});

test('the work email rule is for companies only', () => {
  assert.equal(registerSchema.safeParse({ ...form, role: 'mentor', email: 'mentor@gmail.com' }).success, true);
});

test('a company must give its name', () => {
  for (const collegeName of [undefined, '', '   ', 'x'.repeat(121)]) {
    const parsed = registerSchema.safeParse({ ...form, email: 'desk@acme.com', collegeName });
    assert.equal(parsed.success, false);
    assert.match(parsed.error.issues[0].message, /company name/i);
  }
});

test('a new company starts unverified and pending, and is mailed a link', async () => {
  const input = signup();
  assert.deepEqual(await run(input), [{ kind: 'verification', to: input.email }]);
  const user = await collection('users').findOne({ email: input.email });
  assert.equal(user.role, 'hiring_manager');
  assert.equal(user.emailVerified, false);
  assert.equal(user.companyApprovalStatus, 'pending');
  assert.match(user.companyId, /^COMP_[a-f0-9]{48}$/);
  assert.notEqual(user.passwordHash, input.password);
  const company = await collection('companies').findOne({ companyId: user.companyId });
  assert.equal(company.name, 'Acme Robotics');
});

test('an address that already has an account changes nothing and only its owner is told', async () => {
  const input = signup();
  await run(input);
  const before = await collection('users').findOne({ email: input.email });
  const sent = await run(signup({ email: input.email, companyName: 'Somebody Else' }));
  assert.deepEqual(sent, [{ kind: 'existing_account', to: input.email }]);
  assert.deepEqual(await collection('users').findOne({ email: input.email }), before);
  assert.equal(await collection('companies').countDocuments({ name: 'Somebody Else' }), 0);
});

test('a phone number in use creates nothing and the caller cannot tell', async () => {
  const input = signup();
  await run(input);
  const second = signup({ phone: input.phone });
  assert.deepEqual(await run(second), [{ kind: 'details_in_use', to: second.email }]);
  assert.equal(await collection('users').countDocuments({ email: second.email }), 0);
});

test('two signups for one address at the same moment make one account and no error', async () => {
  const email = 'race@acme.test';
  const sent = (await Promise.all([run(signup({ email })), run(signup({ email }))])).flat().map((entry) => entry.kind).sort();
  assert.deepEqual(sent, ['existing_account', 'verification']);
  assert.equal(await collection('users').countDocuments({ email }), 1);
});

test('a new link goes only to an unverified account that has waited, and nobody is told which', async () => {
  const input = signup();
  await run(input);
  const sent = [];
  const resend = (email) => store.resendVerificationTo(email, async (user) => { sent.push(user.email); });
  const issued = (at) => collection('users').updateOne({ email: input.email }, { $set: { emailVerificationTokenIssuedAt: at } });

  assert.equal(await resend('nobody@acme.test'), undefined);
  await issued(new Date());
  assert.equal(await resend(input.email), undefined);
  assert.deepEqual(sent, [], 'a link was sent a moment ago');
  await issued(new Date(Date.now() - 5 * 60 * 1000));
  assert.equal(await resend(input.email), undefined);
  assert.deepEqual(sent, [input.email]);
  await collection('users').updateOne({ email: input.email }, { $set: { emailVerified: true } });
  await resend(input.email);
  assert.equal(sent.length, 1, 'a verified account needs no link');
});

test('signup and resend are limited per address and per IP, known address or not', async () => {
  const saved = process.env.NODE_ENV;
  Object.assign(process.env, {
    NODE_ENV: 'test', TACET_TEST_ENFORCE_RATE_LIMITS: 'signup',
    REGISTER_RATE_LIMIT_IP_MAX: '8', RESEND_VERIFICATION_RATE_LIMIT_IP_MAX: '8',
  });
  try {
    const from = (ip) => new Request('https://tacet.test', { headers: { 'x-real-ip': ip } });
    for (const [name, allow] of [
      ['signup', (email, ip) => limits.allowRegistrationAttempt(email, from(ip))],
      ['resend', (email, ip) => limits.allowVerificationResend(from(ip), email)],
    ]) {
      const known = signup();
      await run(known);
      for (const email of [known.email, `unknown-${name}@acme.test`]) {
        for (let i = 0; i < 5; i += 1) assert.equal(await allow(email, `203.0.113.${i}`), true, `${name} ${i + 1}`);
        assert.equal(await allow(email.toUpperCase(), '203.0.113.99'), false, `${name}: a sixth for one address`);
      }
      for (let i = 0; i < 8; i += 1) assert.equal(await allow(`${name}-${i}@acme.test`, '198.51.100.7'), true, `${name} from one IP ${i + 1}`);
      assert.equal(await allow(`${name}-9@acme.test`, '198.51.100.7'), false, `${name}: a ninth from one IP`);
    }
  } finally {
    process.env.NODE_ENV = saved;
    for (const key of ['TACET_TEST_ENFORCE_RATE_LIMITS', 'REGISTER_RATE_LIMIT_IP_MAX', 'RESEND_VERIFICATION_RATE_LIMIT_IP_MAX']) delete process.env[key];
  }
});

test('the signup route looks nothing up before it has answered, so its timing says nothing', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../app/api/user/register/route.ts', import.meta.url), 'utf8');
  const branch = source.slice(source.indexOf("if (role === 'hiring_manager') {"), source.indexOf('return NextResponse.json(COMPANY_SIGNUP_ANSWER)'));
  assert.ok(branch.length > 0, 'the company branch moved: check it again');
  assert.match(branch, /^if \(role === 'hiring_manager'\) \{\s*after\(async \(\) => \{/);
  assert.match(branch, /signUpCompany/);
});
