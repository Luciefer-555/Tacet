import { randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { generateCompanyId, generateProfileId } from '../lib/registrationHelpers.mjs';

dotenv.config({ path: '.env.local' });

const uri = process.env.MONGODB_URI;
if (!uri) throw new Error('MONGODB_URI is required in .env.local.');

const parsedUri = new URL(uri);
const databaseName = decodeURIComponent(parsedUri.pathname.replace(/^\//, ''));
if (!/(dev|test)/i.test(databaseName)) {
  throw new Error(`Refusing to seed database "${databaseName}": its name must contain "dev" or "test".`);
}

console.log(`Seed target: ${parsedUri.host}/${databaseName}`);

const definitions = [
  { key: 'student', role: 'student', username: 'Tacet Dev Student', email: 'dev-student@example.test', phone: '+15550001001', collegeId: 'DEV_TEST_COLLEGE', collegeName: 'Tacet Dev College' },
  { key: 'hiring_manager', role: 'hiring_manager', username: 'Tacet Dev Hiring Manager', email: 'dev-hiring-manager@example.test', phone: '+15550001002', collegeId: 'CAMPUS_DEFAULT', collegeName: 'Tacet Dev Company' },
  { key: 'mentor', role: 'mentor', username: 'Tacet Dev Mentor', email: 'dev-mentor@example.test', phone: '+15550001003', collegeId: 'DEV_TEST_COLLEGE', collegeName: 'Tacet Dev College', mentorApprovalStatus: 'approved' },
  { key: 'admin', role: 'admin', username: 'Tacet Dev Admin', email: 'dev-admin@example.test', phone: '+15550001004', collegeId: '', collegeName: '' },
];

let connection;
try {
  connection = await mongoose.createConnection(uri).asPromise();
  const users = connection.collection('users');
  const companies = connection.collection('companies');
  const results = [];

  for (const definition of definitions) {
    const prior = await users.findOne({ email: definition.email });
    let profileId = prior?.profileId;
    for (let attempt = 0; !profileId && attempt < 10; attempt += 1) {
      const candidate = generateProfileId();
      if (!(await users.findOne({ profileId: candidate }))) profileId = candidate;
    }
    if (!profileId) throw new Error(`Could not generate a unique profile ID for ${definition.key}.`);

    const password = randomBytes(18).toString('base64url');
    const passwordHash = await bcrypt.hash(password, 12);
    const companyId = definition.role === 'hiring_manager'
      ? (prior?.companyId || generateCompanyId())
      : undefined;
    const userId = prior?._id ?? new mongoose.Types.ObjectId();
    const now = new Date();
    const user = {
      _id: userId,
      username: definition.username,
      profileId,
      collegeId: definition.collegeId,
      collegeName: definition.collegeName,
      ...(companyId ? { companyId } : {}),
      email: definition.email,
      phone: definition.phone,
      skills: [],
      branch: '',
      year: '',
      avatarUrl: '',
      role: definition.role,
      joinedAt: prior?.joinedAt ?? now,
      passwordHash,
      emailVerified: true,
      emailVerificationTokenIssuedAt: null,
      loggedOutAt: null,
      ...(definition.mentorApprovalStatus ? { mentorApprovalStatus: definition.mentorApprovalStatus } : {}),
    };

    await users.replaceOne({ email: definition.email }, user, { upsert: true });
    if (companyId) {
      await companies.updateOne(
        { companyId },
        { $set: { name: definition.collegeName, createdBy: userId }, $setOnInsert: { createdAt: now } },
        { upsert: true },
      );
    }
    results.push({ role: definition.role, profileId, password });
  }

  for (const account of results) {
    console.log(`${account.role}: Profile ID ${account.profileId} | Password ${account.password}`);
  }
} finally {
  await connection?.close();
}
