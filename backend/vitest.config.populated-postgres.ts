import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import tsconfigPaths from 'vite-tsconfig-paths';
import { populatedDatabaseUrl } from './test/postgres/populated-connection.js';

const databaseUrl = populatedDatabaseUrl();
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [tsconfigPaths()],
  test: {
    include: ['test/postgres/populated-migrations.pg-test.ts'],
    pool: 'threads',
    maxWorkers: 1,
    fileParallelism: false,
    hookTimeout: 180000,
    testTimeout: 30000,
    env: { DATABASE_URL: databaseUrl, NODE_ENV: 'test' },
  },
});
