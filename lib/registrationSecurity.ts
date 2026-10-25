import { randomBytes } from 'node:crypto';
import { z } from 'zod';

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
});

export function generateCompanyId(): string {
  return `COMP_${randomBytes(24).toString('hex')}`;
}

export function companyIdForRegistration(role: 'student' | 'hiring_manager' | 'mentor'): string | undefined {
  return role === 'hiring_manager' ? generateCompanyId() : undefined;
}
