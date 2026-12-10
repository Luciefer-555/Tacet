import type { ChallengeLanguage } from '@/lib/challengeLanguages';

export interface ProblemCreateInput {
  role: 'student' | 'hiring_manager' | 'mentor' | 'admin';
  visibility?: 'open' | 'restricted';
  title?: string;
  description?: string;
  archetype?: string;
  difficulty?: 'Easy' | 'Medium' | 'Hard';
  problemFormat?: 'open_ended' | 'coding';
  companyId?: string;
  collegeIds?: string[];
  collegeId?: string;
  language?: ChallengeLanguage;
  gradingMode?: 'stdin_stdout' | 'function_signature';
  functionName?: string;
  parameters?: { name: string; type: string }[];
  returnType?: string;
  functionTestCases?: { inputs: Record<string, any>; expectedOutput: any; hidden: boolean }[];
  testCases?: { input: string; expectedOutput: string; hidden: boolean }[];
  enabledLanguages?: string[];
  starterCode?: Record<string, string>;
  sourceUrl?: string;
  sourceLicence?: string;
  sourceFetchedAt?: string | Date;
  hintsEnabled?: boolean;
  requiredSkills?: { name: string; weight: number }[];
  timeLimit?: number;
  opensAt?: string | Date;
  closesAt?: string | Date;
  status?: 'open' | 'closed' | 'draft';
  rawData?: string;
  variantCount?: number;
  companyName?: string;
  companyIndustry?: string;
  requiredSkillsOverride?: { name: string; weight: number }[];
}

export interface ValidationResult {
  valid: boolean;
  error?: string;
  sanitizedInput?: ProblemCreateInput;
}

/**
 * Validates problem creation input from clients.
 * Rejects visibility:"open" from mentors and hiring_managers.
 * Strips open-problem-only fields (sourceUrl, sourceLicence, sourceFetchedAt, hintsEnabled)
 * unless the caller is a trusted internal path (which doesn't exist yet).
 */
export function validateProblemCreateInput(input: ProblemCreateInput): ValidationResult {
  // Only students, mentors, and hiring_managers can create problems
  // (students can't actually create - checked by route auth)
  // Admin role doesn't have a problem creation route
  
  // Reject client-provided visibility:"open"
  if (input.visibility === 'open') {
    return {
      valid: false,
      error: 'visibility "open" is not allowed via this route. Public practice problems are created through a trusted internal process only.',
    };
  }

  // Reject client-provided open-problem-only fields
  const openProblemFields = ['sourceUrl', 'sourceLicence', 'sourceFetchedAt', 'hintsEnabled'] as const;
  for (const field of openProblemFields) {
    if (input[field] !== undefined && input[field] !== null) {
      return {
        valid: false,
        error: `${field} is not allowed via this route. Public practice problem metadata is set by a trusted internal process only.`,
      };
    }
  }

  // Default visibility to restricted
  const sanitizedInput = {
    ...input,
    visibility: 'restricted' as const,
  };

  return { valid: true, sanitizedInput };
}

/**
 * Validates that only trusted internal paths can set open-problem fields.
 * Used by the open problem creation script/route (not yet implemented).
 */
export function validateOpenProblemFields(input: Partial<ProblemCreateInput>): ValidationResult {
  // This is a placeholder for the trusted path validation
  // Currently no trusted path exists, so all such fields are rejected
  const allowedFields = ['title', 'description', 'difficulty', 'problemFormat', 'problemType', 'companyId', 'collegeIds', 'collegeId', 'language', 'gradingMode', 'functionName', 'parameters', 'returnType', 'functionTestCases', 'testCases', 'enabledLanguages', 'starterCode', 'requiredSkills', 'timeLimit', 'opensAt', 'closesAt', 'status', 'postedBy', 'postedByRole'];
  
  for (const key of Object.keys(input)) {
    if (!allowedFields.includes(key)) {
      return {
        valid: false,
        error: `${key} is not a recognized field for problem creation.`,
      };
    }
  }

  return { valid: true };
}
