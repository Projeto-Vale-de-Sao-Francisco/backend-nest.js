// Independent database and opt-in. Never reuse the fully migrated suite's URL.
export function populatedDatabaseUrl(
  env: NodeJS.ProcessEnv = process.env,
): string {
  if (env.SIVALE_POPULATED_POSTGRES_TESTS !== '1')
    throw new Error(
      'Populated migration tests require SIVALE_POPULATED_POSTGRES_TESTS=1',
    );
  const raw = env.SIVALE_POPULATED_TEST_DATABASE_URL;
  if (!raw)
    throw new Error('Explicit SIVALE_POPULATED_TEST_DATABASE_URL is required');
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('Invalid disposable populated database URL; value omitted');
  }
  const port = env.SIVALE_POPULATED_TEST_PORT;
  if (
    url.protocol !== 'postgresql:' ||
    url.hostname !== '127.0.0.1' ||
    url.pathname !== '/sivale_populated_validation' ||
    url.username !== 'sivale_ci' ||
    !url.password ||
    !port ||
    !/^[1-9]\d*$/.test(port) ||
    Number(port) > 65535 ||
    url.port !== port ||
    url.search ||
    url.hash ||
    (env.DATABASE_URL && env.DATABASE_URL !== raw) ||
    env.SIVALE_TEST_DATABASE_URL ||
    env.IMPORT_DATABASE_URL ||
    env.PRELIMINARY_DATABASE_URL
  ) {
    throw new Error(
      'Populated tests require only the independent sivale_populated_validation localhost service',
    );
  }
  return raw;
}
