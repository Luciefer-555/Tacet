export function assertTestMode({ env = process.env, uri = env.MONGODB_URI } = {}) {
  if (env.NODE_ENV !== 'test') throw new Error('This test fixture is available only when NODE_ENV=test.');
  if (uri && /^mongodb\+srv:\/\//i.test(uri.trim())) {
    throw new Error('Tests cannot connect to Atlas; provide an in-memory or local MongoDB URI.');
  }
}
