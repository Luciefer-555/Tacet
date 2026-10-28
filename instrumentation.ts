import { loadRuntimeEnv } from './lib/env';

export async function register(): Promise<void> {
  loadRuntimeEnv(process.env);
}
