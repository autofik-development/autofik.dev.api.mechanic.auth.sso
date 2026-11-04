import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    // test/integration/** has its own config (vitest.integration.config.mts)
    // — real DB/Redis + mocked third-party boundaries, run via
    // `npm run test:integration`, not this unit config.
    exclude: [...configDefaults.exclude, 'test/integration/**'],
    env: {
      JWT_SECRET: 'test-jwt-secret',
      ACCESS_TOKEN_EXP: '15m',
      REFRESH_TOKEN_EXP: '7d',
      TELEGRAM_GATEWAY_TOKEN: 'test-gateway-token',
      TELEGRAM_GATEWAY_TTL: '300',
    },
    reporters: ['default', 'json'],
    outputFile: {
      json: './test-results/unit-results.json',
    },
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov', 'html', 'json-summary'],
      reportsDirectory: 'coverage',
      include: ['src/**/*.ts'],
      exclude: [
        'src/app.ts',
        'src/database/**',
        'src/entities/**',
        'src/enum/**',
        'src/swaggerApiDoc/**',
        'src/**/*.d.ts',
      ],
      thresholds: {
        statements: 95,
        branches: 95,
        functions: 95,
        lines: 95,
      },
    },
  },
});
