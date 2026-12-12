import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    setupFiles: ['test/setup.ts'],
    testTimeout: 120_000,
    exclude: [...configDefaults.exclude, '.tmp/**', 'e2e/**'],
  },
});
