import bcrypt from 'bcryptjs';
import mongoose, { type Connection } from 'mongoose';
import { e2eIds, e2ePassword, e2eProfiles } from './accounts';

async function seedVerifiedUsers(connection: Connection) {
  const users = connection.collection('users');
  const companies = connection.collection('companies');
  const problems = connection.collection('problems');
  const submissions = connection.collection('submissions');
  const dbProblems = connection.collection('dbproblems');
  const passwordHash = await bcrypt.hash(e2ePassword, 12);
  const now = new Date();
  const definitions = [
    { key: 'admin', role: 'admin', profileId: e2eProfiles.admin, username: 'E2E admin', email: 'e2e-admin@example.test', phone: '+15550000006', collegeId: '', collegeName: '' },
    { key: 'student', role: 'student', profileId: e2eProfiles.student, username: 'E2E student', email: 'e2e-student@example.test', phone: '+15550000001', collegeId: 'E2E_TEST_COLLEGE', collegeName: 'E2E Test College' },
    { key: 'studentB', role: 'student', profileId: e2eProfiles.studentB, username: 'E2E student B', email: 'e2e-student-b@example.test', phone: '+15550000004', collegeId: 'E2E_TEST_COLLEGE', collegeName: 'E2E Test College' },
    { key: 'studentRateLimit', role: 'student', profileId: e2eProfiles.studentRateLimit, username: 'E2E rate limit student', email: 'e2e-student-rate-limit@example.test', phone: '+15550000007', collegeId: 'E2E_TEST_COLLEGE', collegeName: 'E2E Test College' },
    { key: 'hiringManager', role: 'hiring_manager', profileId: e2eProfiles.hiringManager, username: 'E2E hiring_manager', email: 'e2e-hiring_manager@example.test', phone: '+15550000002', collegeId: 'CAMPUS_DEFAULT', collegeName: 'E2E Test Company', companyId: 'COMP_E2E_TEST', companyApprovalStatus: 'approved' },
    { key: 'mentor', role: 'mentor', profileId: e2eProfiles.mentor, username: 'E2E mentor', email: 'e2e-mentor@example.test', phone: '+15550000003', collegeId: 'E2E_TEST_COLLEGE', collegeName: 'E2E Test College', mentorApprovalStatus: 'approved' },
    { key: 'pendingMentor', role: 'mentor', profileId: e2eProfiles.pendingMentor, username: 'E2E pending mentor', email: 'e2e-pending-mentor@example.test', phone: '+15550000005', collegeId: 'E2E_TEST_COLLEGE', collegeName: 'E2E Test College', mentorApprovalStatus: 'pending' },
  ] as const;
  const userIds: Record<(typeof definitions)[number]['key'], mongoose.Types.ObjectId> = {} as any;

  for (const user of definitions) {
    const _id = new mongoose.Types.ObjectId();
    userIds[user.key] = _id;
    await users.insertOne({
      _id,
      username: user.username,
      profileId: user.profileId,
      collegeId: user.collegeId,
      collegeName: user.collegeName,
      ...('companyId' in user ? { companyId: user.companyId } : {}),
      email: user.email,
      phone: user.phone,
      skills: [],
      branch: '',
      year: '',
      avatarUrl: '',
      role: user.role,
      joinedAt: now,
      passwordHash,
      emailVerified: true,
      emailVerificationTokenIssuedAt: null,
      loggedOutAt: null,
      ...('mentorApprovalStatus' in user ? { mentorApprovalStatus: user.mentorApprovalStatus } : {}),
      ...('companyApprovalStatus' in user ? { companyApprovalStatus: user.companyApprovalStatus } : {}),
      ...(user.key === 'mentor' ? { approvedBy: userIds.admin, approvedAt: now } : {}),
    });
  }

  await companies.insertOne({ companyId: 'COMP_E2E_TEST', name: 'E2E Test Company', createdBy: userIds.hiringManager, createdAt: now });

  const mentorProblemId = new mongoose.Types.ObjectId(e2eIds.mentorProblem);
  const hiringManagerProblemId = new mongoose.Types.ObjectId(e2eIds.hiringManagerProblem);
  const publicDatabaseProblemId = new mongoose.Types.ObjectId(e2eIds.publicDatabaseProblem);
  await problems.insertOne({
    _id: mentorProblemId,
    title: 'E2E Add Two Numbers',
    description: 'Read two integers and print their sum.',
    difficulty: 'Easy',
    status: 'open',
    collegeId: 'E2E_TEST_COLLEGE',
    problemType: 'mentor_challenge',
    problemFormat: 'coding',
    gradingMode: 'stdin_stdout',
    language: 'python',
    enabledLanguages: ['python'],
    shareCode: e2eIds.mentorProblemShareCode,
    starterCode: { python: 'import sys\n\n# Write your solution here\n' },
    testCases: [{ input: '1 2', expectedOutput: '3', hidden: false }],
    referenceSolution: 'Read two integers and print their sum.',
    postedBy: userIds.mentor,
    postedByRole: 'mentor',
    requiredSkills: [{ name: 'Problem solving', weight: 1 }],
    variants: [{ variantId: 'e2e-mentor-default', title: 'E2E Add Two Numbers', description: 'Add two integers.' }],
    createdAt: now,
  });
  await problems.insertOne({
    _id: hiringManagerProblemId,
    title: 'E2E Product Brief',
    description: 'Describe a practical solution to the product brief.',
    difficulty: 'Medium',
    status: 'open',
    companyId: 'COMP_E2E_TEST',
    problemType: 'company',
    problemFormat: 'open_ended',
    postedBy: userIds.hiringManager,
    postedByRole: 'hiring_manager',
    requiredSkills: [{ name: 'Communication', weight: 1 }],
    variants: [{ variantId: 'e2e-company-default', title: 'E2E Product Brief', description: 'Describe a practical solution.' }],
    createdAt: now,
  });
  await submissions.insertOne({
    _id: new mongoose.Types.ObjectId(e2eIds.submission),
    problemId: hiringManagerProblemId,
    studentId: userIds.studentB,
    content: 'I would validate the workflow, prioritize users, and measure the outcome.',
    code: null,
    language: null,
    testResults: [],
    correctnessScore: null,
    correctnessGatePassed: null,
    status: 'submitted',
    aiScore: null,
    aiRationale: null,
    submittedAt: now,
    createdAt: now,
    updatedAt: now,
  });
  await dbProblems.insertOne({
    _id: publicDatabaseProblemId,
    title: 'E2E Public Database Query',
    description: 'Read the sample users table.',
    difficulty: 'Easy',
    dbType: 'sql',
    schemaDefinition: 'CREATE TABLE users (id INT, role TEXT); INSERT INTO users VALUES (1, \'engineer\');',
    referenceQuery: 'SELECT role FROM users WHERE id = 1;',
    expectedResult: [{ role: 'engineer' }],
    resultComparisonMode: 'unordered',
    status: 'open',
    postedBy: userIds.hiringManager,
    postedByRole: 'hiring_manager',
    problemType: 'company',
    companyId: 'COMP_E2E_TEST',
    collegeIds: ['E2E_TEST_COLLEGE'],
    createdAt: now,
    updatedAt: now,
  });

  // Mentor SQL challenge, reached only through its share code.
  await dbProblems.insertOne({
    _id: new mongoose.Types.ObjectId(e2eIds.mentorSqlChallenge),
    title: 'E2E Mentor SQL Challenge',
    description: 'Return the role of user 1.',
    difficulty: 'Easy',
    dbType: 'sql',
    schemaDefinition: 'CREATE TABLE users (id INT, role TEXT); INSERT INTO users VALUES (1, \'engineer\');',
    referenceQuery: 'SELECT role FROM users WHERE id = 1;',
    expectedResult: [{ role: 'engineer' }],
    resultComparisonMode: 'unordered',
    status: 'open',
    postedBy: userIds.mentor,
    postedByRole: 'mentor',
    problemType: 'mentor_challenge',
    collegeId: 'E2E_TEST_COLLEGE',
    shareCode: e2eIds.mentorSqlChallengeShareCode,
    createdAt: now,
    updatedAt: now,
  });

  // Mentor Mongo challenge, reached only through its share code.
  await dbProblems.insertOne({
    _id: new mongoose.Types.ObjectId(e2eIds.mentorMongoChallenge),
    title: 'E2E Mentor Mongo Challenge',
    description: 'Find the engineer document.',
    difficulty: 'Easy',
    dbType: 'mongodb',
    schemaDefinition: JSON.stringify([
      { name: 'Asha', role: 'engineer' },
      { name: 'Ravi', role: 'designer' },
    ]),
    referenceQuery: JSON.stringify({ role: 'engineer' }),
    expectedResult: [{ name: 'Asha', role: 'engineer' }],
    resultComparisonMode: 'unordered',
    status: 'open',
    postedBy: userIds.mentor,
    postedByRole: 'mentor',
    problemType: 'mentor_challenge',
    collegeId: 'E2E_TEST_COLLEGE',
    shareCode: e2eIds.mentorMongoChallengeShareCode,
    createdAt: now,
    updatedAt: now,
  });

  // Open (public practice) problem - visible to all verified students
  const openProblemId = new mongoose.Types.ObjectId('650000000000000000000007');
  await problems.insertOne({
    _id: openProblemId,
    title: 'E2E Open Practice Problem',
    description: 'A public practice problem for all verified students.',
    difficulty: 'Easy',
    status: 'open',
    visibility: 'open',
    timeLimit: 3600,
    sourceUrl: 'https://example.com/open-problem',
    sourceLicence: 'MIT',
    hintsEnabled: false,
    problemType: 'company',
    problemFormat: 'coding',
    gradingMode: 'stdin_stdout',
    language: 'python',
    enabledLanguages: ['python'],
    testCases: [{ input: 'hello', expectedOutput: 'olleh', hidden: false }],
    referenceSolution: 'print(input()[::-1])',
    postedBy: userIds.hiringManager,
    postedByRole: 'hiring_manager',
    requiredSkills: [{ name: 'Basic I/O', weight: 1 }],
    variants: [{ variantId: 'e2e-open-default', title: 'E2E Open Practice Problem', description: 'Reverse a string.' }],
    createdAt: now,
  });

  // Restricted problem with collegeIds targeting a specific college
  const restrictedProblemId = new mongoose.Types.ObjectId('650000000000000000000008');
  await problems.insertOne({
    _id: restrictedProblemId,
    title: 'E2E Restricted College Problem',
    description: 'A problem restricted to a specific college.',
    difficulty: 'Medium',
    status: 'open',
    visibility: 'restricted',
    collegeIds: ['TARGET_COLLEGE_ONLY'],
    problemType: 'company',
    problemFormat: 'coding',
    gradingMode: 'stdin_stdout',
    language: 'python',
    enabledLanguages: ['python'],
    testCases: [{ input: 'test', expectedOutput: 'tset', hidden: false }],
    referenceSolution: 'print(input()[::-1])',
    postedBy: userIds.hiringManager,
    postedByRole: 'hiring_manager',
    requiredSkills: [{ name: 'String manipulation', weight: 1 }],
    variants: [{ variantId: 'e2e-restricted-default', title: 'E2E Restricted College Problem', description: 'Reverse a string.' }],
    createdAt: now,
  });
}

/**
 * The suite enforces the challenge limiter on purpose (global-setup sets
 * CHALLENGE_RATE_LIMIT_USER_MAX to 5 over a 15-minute window), and every student
 * test signs in as the same seeded student. A spec that opens more than five
 * share codes therefore spends the whole budget part-way through the file, and
 * whichever test comes next gets the 429 page instead of the challenge — which
 * is what looked like a flaky test.
 *
 * Only the `challenge:` keys are cleared, so the login-lockout tests and the one
 * that asserts the "Too many attempts" page still have to earn their own limit.
 */
export async function resetChallengeLookupLimits(connection: Connection): Promise<void> {
  await connection
    .collection<{ _id: string }>('recoveryratelimits')
    .deleteMany({ _id: { $regex: '^challenge:' } });
}

export async function resetAndSeedE2eDatabase(connection: Connection): Promise<void> {
  const collections = await connection.db!.listCollections().toArray();
  await Promise.all(collections.map(({ name }) => connection.collection(name).deleteMany({})));
  await seedVerifiedUsers(connection);
}
