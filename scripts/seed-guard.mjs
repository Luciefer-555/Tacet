export function validateSeedTarget({ argv = process.argv, env = process.env } = {}) {
  if (env.NODE_ENV === 'production') throw new Error('Development seeding is disabled in production.');
  if (!argv.includes('--allow')) throw new Error('Pass --allow to confirm this is an intentional development seed.');
  const uri = env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI is required.');

  let databaseName;
  try {
    databaseName = decodeURIComponent(new URL(uri).pathname.replace(/^\//, ''));
  } catch {
    throw new Error('MONGODB_URI must be a valid MongoDB URI.');
  }
  if (!/(?:_dev|_test)$/i.test(databaseName)) {
    throw new Error('The seed database name must end in _dev or _test.');
  }
  return { databaseName };
}

export function validateSeedPassword({ argv = process.argv, env = process.env } = {}) {
  const password = env.TACET_DEV_SEED_PASSWORD;
  if (!password) return undefined;
  if (!argv.includes('--set-password')) {
    throw new Error('Pass --set-password to apply TACET_DEV_SEED_PASSWORD to the dev accounts.');
  }
  if (password.length < 12) throw new Error('TACET_DEV_SEED_PASSWORD must be at least 12 characters.');
  return password;
}
