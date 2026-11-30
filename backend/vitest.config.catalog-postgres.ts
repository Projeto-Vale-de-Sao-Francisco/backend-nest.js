import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import tsconfigPaths from 'vite-tsconfig-paths';
import { validationDatabaseUrl } from './test/postgres/connection.js';

const databaseUrl = validationDatabaseUrl();
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [tsconfigPaths()],
  test: {
    // Different suffix: existing *.pg-spec.ts discovery remains unchanged.
    include: ['test/postgres/catalog-import.pg-test.ts'],
    pool: 'threads',
    maxWorkers: 1,
    fileParallelism: false,
    hookTimeout: 60000,
    // Outlive the tools' own 60s transaction timeout so failures can settle
    // and clean up before the next fixture starts.
    testTimeout: 90000,
    env: { DATABASE_URL: databaseUrl, NODE_ENV: 'test' },
  },
});
