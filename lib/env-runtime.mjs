const PLACEHOLDER_RE = /(?:change[-_ ]?me|replace[-_ ]?me|your[-_ ]|example|placeholder|dummy|secret123|password123)/i;

export function validateJwtSecret(secret) {
  if (!secret) return undefined;
  if (secret.length < 32) throw new Error('JWT_SECRET must be at least 32 characters long.');
  if (PLACEHOLDER_RE.test(secret)) throw new Error('JWT_SECRET must not contain an obvious placeholder value.');
  return secret;
}

export function getRequiredEnv(name, env = process.env) {
  const value = env[name]?.trim();
  if (!value) throw new Error(`${name} environment variable is missing.`);
  if (name === 'JWT_SECRET' && env.NODE_ENV === 'production') validateJwtSecret(value);
  return value;
}
