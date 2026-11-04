import path from 'path';
import dotenv from 'dotenv';
import { vi } from 'vitest';

// Runs before each integration test file is imported. `override: true` makes
// sure these values win even though src/config/*.ts each call the bare
// `dotenv.config()` (which loads the repo-root .env) at import time — dotenv
// never overwrites a variable that's already set, so as long as this file
// runs first, the real .env's dev/prod credentials are never touched.
dotenv.config({ path: path.resolve(__dirname, '../.env.integration'), override: true });

// Third-party network boundaries mocked for every integration test:
// Authentik (OIDC provider) and the Plasgate SMS gateway. The Telegram
// Gateway needs no mock — TELEGRAM_GATEWAY_TEST=true (.env.integration)
// makes UserOtpService bypass it entirely and use a fixed local code.
// Postgres (AppDataSource) and Redis (getRedisClient) are never mocked —
// they're real containers, see docker/docker-compose.test.yaml.
vi.mock('../../src/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/utils')>();
  const { authentikMocks } = await import('./mocks/authentikServiceUtiles');
  return {
    ...actual,
    AuthentikServiceUtiles: vi.fn().mockImplementation(function () {
      return authentikMocks;
    }),
  };
});

vi.mock('../../src/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/config')>();
  const { smsGatewayMocks } = await import('./mocks/smsGateway');
  return {
    ...actual,
    PlasgateSmsClient: vi.fn().mockImplementation(function () {
      return smsGatewayMocks;
    }),
  };
});
