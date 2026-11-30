export function validationDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  if (env.SIVALE_POSTGRES_TESTS !== '1') {
    throw new Error('PostgreSQL integration tests require SIVALE_POSTGRES_TESTS=1');
  }
  // Never derive the test destination from DATABASE_URL or load a dotenv file.
  const raw = env.SIVALE_TEST_DATABASE_URL;
  if (!raw) throw new Error('Explicit SIVALE_TEST_DATABASE_URL is required');
  let url: URL;
  try { url = new URL(raw); }
  catch { throw new Error('Invalid disposable database URL; value omitted'); }
  const port = env.SIVALE_TEST_PORT;
  if (
    url.protocol !== 'postgresql:' || url.hostname !== '127.0.0.1' ||
    url.pathname !== '/sivale_validation' || url.username !== 'sivale_ci' || !url.password ||
    !port || !/^[1-9]\d*$/.test(port) || Number(port) > 65535 || url.port !== port ||
    url.search || url.hash
  ) throw new Error('Tests require the disposable sivale_validation service and its explicit local port');
  if (env.DATABASE_URL && env.DATABASE_URL !== raw) {
    throw new Error('DATABASE_URL differs from the explicitly authorized test connection');
  }
  return raw;
}
