import { defineConfig } from 'vitest/config';

// API tests: run against a real PostgreSQL database named by TEST_DATABASE_URL.
// The database is rebuilt from the migration files at the start of each run.
// Files run one at a time because they share that database.
export default defineConfig({
  test: {
    globals: true,
    root: './',
    include: ['test/**/*.e2e-spec.ts'],
    globalSetup: ['./test/global-setup.ts'],
    setupFiles: ['./test/setup-env.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
