import { z } from 'zod';

import { dateOfBirthSchema } from '@/lib/ageGate';
import { generateCompanyId } from './registrationHelpers.mjs';
import { COMPANY_NAME_MAX } from '@/lib/companyImages';
import { isWorkEmail, WORK_EMAIL_REQUIRED } from '@/lib/workEmail';

const DEFAULT_CAMPUS = 'Default Campus';

export const registerSchema = z.object({
  username: z.string().trim().min(2, 'Username must be at least 2 characters long'),
  collegeId: z.string().trim().min(1, 'College ID is required.').optional().default('CAMPUS_DEFAULT'),
  collegeName: z.string().trim().min(1, 'Enter your college name or company name.').optional().default(DEFAULT_CAMPUS),
  email: z.string().email('Invalid email address'),
  phone: z
    .string()
    .regex(/^[+\d][\d\s-]{6,}$/i, 'Phone must be at least 7 characters and contain only digits, spaces, + or -'),
  skills: z.array(z.string().trim()).max(25).optional().default([]),
  role: z.enum(['student', 'hiring_manager', 'mentor']).optional().default('student'),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters long')
    .max(64, 'Password must be at most 64 characters long'),
  // Used once, to answer whether this person is old enough, and then dropped.
  // Only the result of that check reaches the database: see lib/ageGate.
  dateOfBirth: dateOfBirthSchema,
}).superRefine((value, context) => {
  if (value.role !== 'hiring_manager') return;
  if (!isWorkEmail(value.email)) context.addIssue({ code: 'custom', path: ['email'], message: WORK_EMAIL_REQUIRED });
  // A company account carries its company's name in collegeName, which defaults for other roles.
  if (!value.collegeName || value.collegeName === DEFAULT_CAMPUS || value.collegeName.length > COMPANY_NAME_MAX) {
    context.addIssue({ code: 'custom', path: ['collegeName'], message: `Enter your company name, up to ${COMPANY_NAME_MAX} characters.` });
  }
});

export { generateCompanyId };

export function companyIdForRegistration(role: 'student' | 'hiring_manager' | 'mentor'): string | undefined {
  return role === 'hiring_manager' ? generateCompanyId() : undefined;
}
