import { defineConfig } from 'vitest/config';

// Unit tests: pure functions, no database.
export default defineConfig({
  test: {
    globals: true,
    root: './',
    include: ['src/**/*.spec.ts'],
  },
});
