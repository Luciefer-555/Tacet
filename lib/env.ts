export type RuntimeEnv = NodeJS.ProcessEnv;

const PLACEHOLDER_RE = /(?:change[-_ ]?me|replace[-_ ]?me|your[-_ ]|example|placeholder|dummy|secret123|password123)/i;

export function validateJwtSecret(secret: string | undefined): string | undefined {
  if (!secret) return undefined;
  if (secret.length < 32) throw new Error('JWT_SECRET must be at least 32 characters long.');
  if (PLACEHOLDER_RE.test(secret)) throw new Error('JWT_SECRET must not contain an obvious placeholder value.');
  return secret;
}

const PRODUCTION_REQUIRED = [
  'MONGODB_URI',
  'JWT_SECRET',
  'APP_BASE_URL',
  'RESEND_API_KEY',
  'EMAIL_FROM',
  'RANKING_SERVICE_SECRET',
  'NEO4J_URI',
  'NEO4J_USER',
  'NEO4J_PASSWORD',
] as const;

export type ProductionEnvName = typeof PRODUCTION_REQUIRED[number];

export function validateRuntimeEnv(env: RuntimeEnv): void {
  if (env.NODE_ENV !== 'production') return;
  const testHarness = env.TACET_TEST_HARNESS === '1';
  const required = testHarness
    ? PRODUCTION_REQUIRED.filter((name) => !['APP_BASE_URL', 'RESEND_API_KEY', 'EMAIL_FROM'].includes(name))
    : PRODUCTION_REQUIRED;
  const missing = required.filter((name) => !env[name]?.trim());
  if (missing.length) {
    throw new Error(`Missing required production environment variable(s): ${missing.join(', ')}.`);
  }
  validateJwtSecret(env.JWT_SECRET);
  if (testHarness) return;
  const baseUrl = env.APP_BASE_URL!.trim();
  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new Error('APP_BASE_URL must be a valid absolute URL.');
  }
  if (parsed.protocol !== 'https:') throw new Error('APP_BASE_URL must use HTTPS in production.');
}

export function getRequiredEnv(name: string, env: RuntimeEnv = process.env): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`${name} environment variable is missing.`);
  if (name === 'JWT_SECRET' && env.NODE_ENV === 'production') validateJwtSecret(value);
  return value;
}
