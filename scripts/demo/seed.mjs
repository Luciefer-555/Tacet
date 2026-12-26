/**
 * Fill the local demo through the app's own routes, as people would: sign up,
 * open the emailed link, get approved, post challenges, submit, rank, release.
 * The only direct writes are the ones no route offers: the first admin, and
 * fixed Profile IDs so the demo logins can be written down.
 *
 * The accounts and passwords here are demo logins for a throwaway database on
 * this machine. The seed refuses to run against anything else.
 */
import mongoose from 'mongoose';

import { buildCreateRequest } from '../../lib/postingForm.ts';
import { runCreateAdmin } from '../create-admin.mjs';
import { DEMO_CHALLENGES, demoDrafts, DEMO_SUBMISSIONS } from './challenges.mjs';
import { assertDemoDatabase } from './env.mjs';

const COLLEGE = { collegeId: 'DEMO', collegeName: 'Demo College' };

export const DEMO_ACCOUNTS = [
  { key: 'admin', label: 'Admin', role: 'student', username: 'Demo Admin', email: 'admin@demo.edu', profileId: 'tacet@ADM001', password: 'Demo-Admin-2027', ...COLLEGE },
  { key: 'company', label: 'Company (TACET)', role: 'hiring_manager', username: 'TACET Hiring', email: 'hiring@tacet.test', profileId: 'tacet@CMP001', password: 'Demo-Company-2027', collegeName: 'TACET' },
  { key: 'mentor', label: 'Mentor', role: 'mentor', username: 'Demo Mentor', email: 'mentor@demo.edu', profileId: 'tacet@MEN001', password: 'Demo-Mentor-2027', ...COLLEGE },
  { key: 'asha', label: 'Student, has submitted', role: 'student', username: 'Asha Demo', email: 'asha@demo.edu', profileId: 'tacet@STU001', password: 'Demo-Student-2027', ...COLLEGE },
  { key: 'bala', label: 'Student, has submitted', role: 'student', username: 'Bala Demo', email: 'bala@demo.edu', profileId: 'tacet@STU002', password: 'Demo-Student-2027', ...COLLEGE },
  { key: 'chitra', label: 'Student, nothing submitted', role: 'student', username: 'Chitra Demo', email: 'chitra@demo.edu', profileId: 'tacet@STU003', password: 'Demo-Student-2027', ...COLLEGE },
];

const RANKING_TIMEOUT_MS = 10 * 60_000;

function client(baseUrl) {
  return async function call(method, route, { body, cookie } = {}) {
    const response = await fetch(`${baseUrl}${route}`, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(5 * 60_000),
    });
    const json = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`${method} ${route} answered ${response.status}: ${json.error ?? json.code ?? 'no message'}`);
    return { json, cookie: response.headers.getSetCookie().map((entry) => entry.split(';')[0]).join('; ') };
  };
}

async function signUp(call, standIn, users, account, index) {
  const { key: _key, label: _label, profileId, ...fields } = account;
  await call('POST', '/api/user/register', {
    body: { ...fields, phone: `+91 90000 0000${index}`, dateOfBirth: '2000-01-15', skills: [] },
  });
  const mail = await standIn.waitFor(account.email);
  const token = new URL(mail.link).searchParams.get('token');
  await call('POST', '/api/user/verify-email', { body: { token } });
  await users.updateOne({ email: account.email }, { $set: { profileId } });
}

async function rankAndRelease(call, problemId, cookie, log) {
  const started = await call('POST', `/api/submissions/rank/${problemId}`, { cookie });
  let job = started.json.job;
  const deadline = Date.now() + RANKING_TIMEOUT_MS;
  while (job?.status === 'running' && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    job = (await call('GET', `/api/submissions/rank/${problemId}?jobId=${job.jobId}`, { cookie })).json.job;
  }
  if (job?.status !== 'done') throw new Error(`ranking ended as ${job?.status ?? 'nothing'}`);
  log(`  ranked ${job.rankedCount} of ${job.submissionCount} submissions`);
  await call('POST', `/api/submissions/rank/${problemId}/release`, { body: {}, cookie });
  log('  results released');
}

export async function seedDemo({ baseUrl, mongoUri, standIn, root, log = console.log }) {
  assertDemoDatabase(mongoUri);
  const connection = await mongoose.createConnection(mongoUri).asPromise();
  try {
    const marker = connection.collection('localdemo');
    const seeded = await marker.findOne({ _id: 'seed' });
    if (seeded) {
      log('Demo data is already there; keeping it.');
      return seeded.links;
    }
    // A seed that stopped half way is started again from an empty demo database.
    await connection.dropDatabase();
    await Promise.all(['users', 'problems', 'dbproblems'].map((name) => connection.createCollection(name).catch(() => {})));

    const call = client(baseUrl);
    const users = connection.collection('users');
    log('Seeding accounts...');
    for (const [index, account] of DEMO_ACCOUNTS.entries()) await signUp(call, standIn, users, account, index + 1);
    log('The Profile IDs in those emails are replaced by the fixed demo ones listed at the end.');
    await runCreateAdmin({ argv: ['--apply'], env: { MONGODB_URI: mongoUri, ADMIN_EMAILS: DEMO_ACCOUNTS[0].email }, log: () => {} });

    const cookies = {};
    async function logIn(key) {
      const account = DEMO_ACCOUNTS.find((entry) => entry.key === key);
      cookies[key] ??= (await call('POST', '/api/user/login', { body: { profileId: account.profileId, password: account.password } })).cookie;
      return cookies[key];
    }
    const idOf = async (key) => String((await users.findOne({ email: DEMO_ACCOUNTS.find((entry) => entry.key === key).email }, { projection: { _id: 1 } }))._id);

    const admin = await logIn('admin');
    await call('PATCH', `/api/admin/companies/${await idOf('company')}`, { body: { decision: 'approve' }, cookie: admin });
    await call('PATCH', `/api/admin/mentors/${await idOf('mentor')}`, { body: { decision: 'approve' }, cookie: admin });

    log('Posting challenges (each reference solution is checked by running it)...');
    const company = await logIn('company');
    const drafts = demoDrafts(root);
    const problemIds = {};
    const links = [];
    const codes = {};
    for (const [index, draft] of drafts.entries()) {
      const { url, body } = buildCreateRequest(draft, { isMentor: false });
      problemIds[DEMO_CHALLENGES[index].key] = String((await call('POST', url, { body, cookie: company })).json.problem._id);
      const { key } = DEMO_CHALLENGES[index];
      const share = (await call('GET', `/api/problems/${problemIds[key]}/share`, { cookie: company })).json;
      codes[key] = share.shareCode;
      links.push({ title: draft.title, url: share.url });
      log(`  posted: ${draft.title}`);
    }

    log('Submitting as two students...');
    for (const [key, solutions] of Object.entries(DEMO_SUBMISSIONS)) {
      const reference = drafts[DEMO_CHALLENGES.findIndex((challenge) => challenge.key === key)].referenceSolution;
      for (const [index, student] of ['asha', 'bala'].entries()) {
        const cookie = await logIn(student);
        // Opening the company's link is what gives a student the challenge.
        await call('GET', `/api/challenges/${codes[key]}`, { cookie });
        const entry = solutions[index];
        // A list is an answer sheet, an object a written answer, and anything else a program.
        const answer = Array.isArray(entry) ? { answers: entry }
          : entry && typeof entry === 'object' ? entry
            : { code: entry ?? reference, language: 'python' };
        await call('POST', '/api/submissions/create', {
          body: { problemId: problemIds[key], ...answer },
          cookie,
        });
      }
      log(`  submitted: ${key}`);
    }
    await marker.insertOne({ _id: 'seed', problemIds, links, seededAt: new Date() });

    log('Ranking and releasing the coding challenge, so the quiz and shortlisting can be tried at once...');
    try {
      await rankAndRelease(call, problemIds.algorithm, company, log);
    } catch (error) {
      log(`  could not: ${error.message}. Rank it from the company account.`);
    }
    return links;
  } finally {
    await connection.close();
  }
}
