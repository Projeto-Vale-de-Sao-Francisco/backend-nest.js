import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import tsconfigPaths from 'vite-tsconfig-paths';
import { validationDatabaseUrl } from './test/postgres/connection.js';

const databaseUrl = validationDatabaseUrl();
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [tsconfigPaths()],
  test: {
    include: ['test/postgres/market-analytics.pg-test.ts'],
    pool: 'threads',
    maxWorkers: 1,
    fileParallelism: false,
    hookTimeout: 60000,
    testTimeout: 15000,
    env: { DATABASE_URL: databaseUrl, NODE_ENV: 'test' },
  },
});
