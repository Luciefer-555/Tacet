import { z } from 'zod';

import { dateOfBirthSchema } from '@/lib/ageGate';
import { generateCompanyId } from './registrationHelpers.mjs';

export const registerSchema = z.object({
  username: z.string().min(2, 'Username must be at least 2 characters long'),
  collegeId: z.string().trim().optional().default('CAMPUS_DEFAULT'),
  collegeName: z.string().trim().optional().default('Default Campus'),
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
});

export { generateCompanyId };

export function companyIdForRegistration(role: 'student' | 'hiring_manager' | 'mentor'): string | undefined {
  return role === 'hiring_manager' ? generateCompanyId() : undefined;
}
