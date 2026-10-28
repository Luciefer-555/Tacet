import { getRequiredEnv as getRequiredEnvRuntime, validateJwtSecret as validateJwtSecretRuntime } from './env-runtime.mjs';

export type RuntimeEnv = NodeJS.ProcessEnv;
export interface TacetRuntimeEnv extends RuntimeEnv {
  MONGODB_URI?: string;
  JWT_SECRET?: string;
  APP_BASE_URL?: string;
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
  RANKING_SERVICE_SECRET?: string;
  NEO4J_URI?: string;
  NEO4J_USER?: string;
  NEO4J_PASSWORD?: string;
  SANDBOX_MONGODB_URI?: string;
  NVIDIA_API_KEY?: string;
  GNANI_API_KEY?: string;
}

export function validateJwtSecret(secret: string | undefined): string | undefined {
  return validateJwtSecretRuntime(secret);
}

export function getRequiredEnv(name: string, env: RuntimeEnv = process.env): string {
  return getRequiredEnvRuntime(name, env);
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

export type ValidatedProductionEnv = Pick<RuntimeEnv, ProductionEnvName>;

export function loadRuntimeEnv(env: RuntimeEnv = process.env): TacetRuntimeEnv {
  validateRuntimeEnv(env);
  return env;
}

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
