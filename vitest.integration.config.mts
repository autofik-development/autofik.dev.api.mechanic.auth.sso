import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/integration/**/*.integration.test.ts'],
    setupFiles: ['test/integration/setupEnv.ts'],
    // All files share one Postgres/Redis instance and TRUNCATE between
    // tests — running files concurrently would race each other's data.
    fileParallelism: false,
    hookTimeout: 30000,
    testTimeout: 30000,
    reporters: ['default', 'json'],
    outputFile: {
      json: './test-results/integration-results.json',
    },
  },
});
