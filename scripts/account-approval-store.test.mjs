import test from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

/**
 * The approve and reject decision against a real mongod: the status change, the
 * append-only audit record, and the email. The email transport is injected, so
 * these tests see exactly which messages would have been sent.
 */

let mongod;
let store;
let ApprovalAudit;

const adminId = new mongoose.Types.ObjectId();

test.before(async () => {
  mongod = await MongoMemoryServer.create();
  const url = new URL(mongod.getUri());
  url.pathname = '/account_approval_store_test';
  await mongoose.connect(url.toString());
  store = await import('../lib/accountApprovalStore.ts');
  ApprovalAudit = (await import('../models/approvalAudit.ts')).default;
});

test.after(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

test.beforeEach(async () => {
  // A fresh database per case, so no test reaches into the audit collection to clear it.
  await mongoose.connection.db.dropDatabase();
});

let serial = 0;
async function insertUser(fields) {
  serial += 1;
  const { insertedId } = await mongoose.connection.db.collection('users').insertOne({
    username: 'Someone',
    email: `${new mongoose.Types.ObjectId().toString()}@example.test`,
    profileId: `tacet@APR${String(serial).padStart(3, '0')}`,
    phone: `90000${String(serial).padStart(5, '0')}`,
    joinedAt: new Date(),
    ...fields,
  });
  return insertedId.toString();
}

const readUser = (id) => mongoose.connection.db.collection('users').findOne({ _id: new mongoose.Types.ObjectId(id) });

function recorder() {
  const sent = [];
  return { sent, notify: async (message) => { sent.push(message); } };
}

test('approving a pending mentor changes the status, audits once and emails once', async () => {
  const id = await insertUser({ role: 'mentor', mentorApprovalStatus: 'pending', collegeId: 'SVCE' });
  const mail = recorder();

  const result = await store.decideApproval(
    { kind: 'mentor', subjectId: id, decision: 'approve', adminId: adminId.toString() },
    { notify: mail.notify },
  );

  assert.equal(result.status, 'changed');
  assert.equal(result.emailSent, true);
  const user = await readUser(id);
  assert.equal(user.mentorApprovalStatus, 'approved');
  assert.equal(user.approvedBy.toString(), adminId.toString());
  assert.equal(mail.sent.length, 1);
  assert.equal(mail.sent[0].decision, 'approve');
  assert.equal(mail.sent[0].email, user.email);

  const audits = await ApprovalAudit.find({ subjectId: id }).lean();
  assert.equal(audits.length, 1);
  assert.equal(audits[0].fromStatus, 'pending');
  assert.equal(audits[0].toStatus, 'approved');
  assert.equal(audits[0].decidedBy.toString(), adminId.toString());
});

test('approve is idempotent: a second approve changes nothing, sends nothing, audits nothing', async () => {
  const id = await insertUser({ role: 'mentor', mentorApprovalStatus: 'pending', collegeId: 'SVCE' });
  const mail = recorder();
  const input = { kind: 'mentor', subjectId: id, decision: 'approve', adminId: adminId.toString() };

  await store.decideApproval(input, { notify: mail.notify });
  const first = await readUser(id);
  const again = await store.decideApproval({ ...input, adminId: new mongoose.Types.ObjectId().toString() }, { notify: mail.notify });
  const second = await readUser(id);

  assert.equal(again.status, 'unchanged');
  assert.equal(second.mentorApprovalStatus, 'approved');
  assert.equal(second.approvedAt.getTime(), first.approvedAt.getTime(), 'a repeat approve must not move approvedAt');
  assert.equal(second.approvedBy.toString(), adminId.toString(), 'a repeat approve must not change who approved');
  assert.equal(mail.sent.length, 1);
  assert.equal(await ApprovalAudit.countDocuments({ subjectId: id }), 1);
});

test('a legacy mentor with no status is already approved', async () => {
  const id = await insertUser({ role: 'mentor', collegeId: 'SVCE' });
  const mail = recorder();
  const result = await store.decideApproval(
    { kind: 'mentor', subjectId: id, decision: 'approve', adminId: adminId.toString() },
    { notify: mail.notify },
  );
  assert.equal(result.status, 'unchanged');
  assert.equal(mail.sent.length, 0);
});

test('rejecting stores the reason, emails it, and a repeat rejection changes nothing', async () => {
  const id = await insertUser({ role: 'mentor', mentorApprovalStatus: 'pending', collegeId: 'SVCE' });
  const mail = recorder();
  const input = { kind: 'mentor', subjectId: id, decision: 'reject', reason: 'Not on the SVCE faculty list.', adminId: adminId.toString() };

  const first = await store.decideApproval(input, { notify: mail.notify });
  assert.equal(first.status, 'changed');
  const user = await readUser(id);
  assert.equal(user.mentorApprovalStatus, 'rejected');
  assert.equal(user.approvalReason, 'Not on the SVCE faculty list.');
  assert.equal(user.approvedBy, undefined);
  assert.equal(mail.sent[0].reason, 'Not on the SVCE faculty list.');

  const again = await store.decideApproval(input, { notify: mail.notify });
  assert.equal(again.status, 'unchanged');
  assert.equal((await readUser(id)).mentorApprovalStatus, 'rejected', 'a rejected user stays rejected');
  assert.equal(mail.sent.length, 1);
  const audit = await ApprovalAudit.findOne({ subjectId: id }).lean();
  assert.equal(audit.reason, 'Not on the SVCE faculty list.');
});

test('approving a rejected mentor later clears the old reason', async () => {
  const id = await insertUser({ role: 'mentor', mentorApprovalStatus: 'rejected', approvalReason: 'old', collegeId: 'SVCE' });
  await store.decideApproval(
    { kind: 'mentor', subjectId: id, decision: 'approve', adminId: adminId.toString() },
    { notify: recorder().notify },
  );
  const user = await readUser(id);
  assert.equal(user.mentorApprovalStatus, 'approved');
  assert.equal(user.approvalReason, undefined);
});

test('a company with no recorded status counts as pending and can be approved', async () => {
  const id = await insertUser({ role: 'hiring_manager', companyId: 'acme' });
  const result = await store.decideApproval(
    { kind: 'company', subjectId: id, decision: 'approve', adminId: adminId.toString() },
    { notify: recorder().notify },
  );
  assert.equal(result.status, 'changed');
  assert.equal((await readUser(id)).companyApprovalStatus, 'approved');
  const audit = await ApprovalAudit.findOne({ subjectId: id }).lean();
  assert.equal(audit.fromStatus, 'pending');
});

test('the decision only applies to the right role', async () => {
  const studentId = await insertUser({ role: 'student', collegeId: 'SVCE' });
  const mentorId = await insertUser({ role: 'mentor', mentorApprovalStatus: 'pending', collegeId: 'SVCE' });
  const mail = recorder();
  assert.equal((await store.decideApproval(
    { kind: 'mentor', subjectId: studentId, decision: 'approve', adminId: adminId.toString() }, { notify: mail.notify },
  )).status, 'not_found');
  assert.equal((await store.decideApproval(
    { kind: 'company', subjectId: mentorId, decision: 'approve', adminId: adminId.toString() }, { notify: mail.notify },
  )).status, 'not_found');
  assert.equal((await store.decideApproval(
    { kind: 'mentor', subjectId: new mongoose.Types.ObjectId().toString(), decision: 'approve', adminId: adminId.toString() },
    { notify: mail.notify },
  )).status, 'not_found');
  assert.equal(mail.sent.length, 0);
  assert.equal(await ApprovalAudit.countDocuments({}), 0);
});

test('a failed email does not undo the decision, and says it was not sent', async () => {
  const id = await insertUser({ role: 'mentor', mentorApprovalStatus: 'pending', collegeId: 'SVCE' });
  const result = await store.decideApproval(
    { kind: 'mentor', subjectId: id, decision: 'approve', adminId: adminId.toString() },
    { notify: async () => { throw new Error('mail down'); } },
  );
  assert.equal(result.status, 'changed');
  assert.equal(result.emailSent, false);
  assert.equal((await readUser(id)).mentorApprovalStatus, 'approved');
  assert.equal(await ApprovalAudit.countDocuments({ subjectId: id }), 1);
});
