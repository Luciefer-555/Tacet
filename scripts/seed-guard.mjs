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
