import { vi } from 'vitest';

// The one Authentik (OIDC provider) boundary integration tests mock — every
// mechanic auth service constructs its own `new MechanicAuthentikServiceUtiles()`, and setupEnv.ts's
// `vi.mock` replaces that constructor with one that always returns this same
// object, so every instance in a test run shares — and every test file can
// configure/assert on — these same mock functions.
export const authentikMocks = {
  provisionMechanic: vi.fn(async (_phone: string, mechanicId: string) => ({
    authentikUserId: `ak-${mechanicId}`,
  })),
  getTokensForUser: vi.fn(async () => ({
    accessToken: 'integration-test-access-token',
    refreshToken: 'integration-test-oauth-refresh-token',
    expiresIn: 900,
    sessionUuid: 'integration-test-session-uuid',
  })),
  refreshOAuthToken: vi.fn(async () => ({
    accessToken: 'integration-test-access-token-2',
    refreshToken: 'integration-test-oauth-refresh-token-2',
    expiresIn: 900,
  })),
  revokeAccessToken: vi.fn(async () => undefined),
  revokeRefreshToken: vi.fn(async () => undefined),
  terminateSession: vi.fn(async () => undefined),
  terminateUserSessions: vi.fn(async () => undefined),
  getLatestAccessTokenPk: vi.fn(async (): Promise<number | null> => null),
  deleteAccessTokenByPk: vi.fn(async () => undefined),
  purgeUserOauthTokens: vi.fn(async () => undefined),
  endSession: vi.fn(async () => undefined),
  purgeMechanicAppTokens: vi.fn(async (_authentikPk: string) => undefined),
  setProfileVerified: vi.fn(async () => undefined),
  assignRoleGroup: vi.fn(async () => undefined),
  buildAuthUrl: vi.fn(
    (deviceId: string, nonce: string) =>
      `https://authentik.test/application/o/authorize/?device=${deviceId}&nonce=${nonce}`,
  ),
  exchangeCode: vi.fn(async () => ({
    accessToken: 'integration-test-access-token',
    refreshToken: 'integration-test-oauth-refresh-token',
    expiresIn: 900,
    preferredUsername: '85512345678',
    authentikPk: 'integration-test-authentik-pk',
    sessionUuid: 'integration-test-session-uuid',
  })),
};

export function resetAuthentikMocks(): void {
  Object.values(authentikMocks).forEach((fn) => fn.mockClear());
}
