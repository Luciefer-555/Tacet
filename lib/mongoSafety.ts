export function assertMongoUriSafeForTests(uri: string | undefined, env: NodeJS.ProcessEnv = process.env): void {
  const isTest = env.NODE_ENV === 'test' || env.TACET_TEST_HARNESS === '1';
  if (!isTest || !uri) return;
  if (/^mongodb\+srv:\/\//i.test(uri.trim())) {
    throw new Error('Test runs cannot connect to Atlas; provide a local in-memory MongoDB URI.');
  }
}
