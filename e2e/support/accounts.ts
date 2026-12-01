export const e2ePassword = 'e2e-test-password-123';

export const e2eProfiles = {
  student: 'tacet@E2E101',
  studentB: 'tacet@E2E102',
  studentRateLimit: 'tacet@E2E103',
  hiringManager: 'tacet@E2E201',
  mentor: 'tacet@E2E301',
  pendingMentor: 'tacet@E2E302',
  admin: 'tacet@E2E401',
} as const;

export const e2eClass = {
  classId: 'E2E-CLASS-01',
  password: 'e2e-class-password-123',
};

export const e2eIds = {
  class: '650000000000000000000001',
  mentorProblem: '650000000000000000000002',
  mentorProblemShareCode: 'E2ESHARE',
  hiringManagerProblem: '650000000000000000000003',
  submission: '650000000000000000000004',
  publicDatabaseProblem: '650000000000000000000005',
  openProblem: '650000000000000000000007',
  restrictedProblem: '650000000000000000000008',
  mentorSqlChallenge: '650000000000000000000009',
  mentorSqlChallengeShareCode: 'E2EDBSQ2',
  mentorMongoChallenge: '650000000000000000000010',
  mentorMongoChallengeShareCode: 'E2EMNGB2',
} as const;
import { assertTestMode } from '../../scripts/assert-test-mode.mjs';

assertTestMode();
