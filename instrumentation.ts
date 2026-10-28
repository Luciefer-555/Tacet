import { validateRuntimeEnv } from './lib/env';

export async function register(): Promise<void> {
  validateRuntimeEnv(process.env);
}
