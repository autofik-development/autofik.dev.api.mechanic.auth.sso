import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({
  mockMechanicRepo: { update: vi.fn(async () => undefined) },
  mockLoginUserByPhone: vi.fn(),
  mockSetUserPassword: vi.fn(async () => undefined),
  mockGetAuthCodeViaRecovery: vi.fn(),
  mockExchangeAuthCode: vi.fn(),
  mockRefreshOAuthToken: vi.fn(),
  mockRevokeToken: vi.fn(async () => ({ success: true })),
  mockDeleteUserSessions: vi.fn(async () => ({ success: true, deleted: 0, total: 0 })),
  mockDeleteUserOauthTokens: vi.fn(async () => ({ success: true, deleted: 0, total: 0 })),
  mockFindNewestSessionUuid: vi.fn(
    async (): Promise<{ success: boolean; uuid?: string; error?: string }> => ({
      success: true,
      uuid: 'sess-uuid-1',
    }),
  ),
  mockDeleteSessionByUuid: vi.fn(async () => ({ success: true })),
  mockGetUserInfo: vi.fn(),
  mockFindUserByUsername: vi.fn(),
  mockBuildAuthUrl: vi.fn((state: string) => `https://authentik.example.com/authorize?state=${state}`),
  mockGetLatestAccessTokenPk: vi.fn(async () => ({ success: true, pk: null as number | null })),
  mockDeleteAccessTokenByPk: vi.fn(async () => ({ success: true })),
  mockDeleteUserAppTokens: vi.fn(),

  // Redis mock — configurable per test to exercise lock acquire/release branches
  redisStore: new Map<string, string>(),
  mockRedisSet: vi.fn(),
  mockRedisGet: vi.fn(),
  mockRedisDel: vi.fn(),
}));

vi.mock('../../src/config/postgresqlConfigs', () => ({
  AppDataSource: { getRepository: vi.fn(() => hoisted.mockMechanicRepo) },
}));

vi.mock('../../src/config/authentikConfigs', () => ({
  AuthentikClient: vi.fn().mockImplementation(function () {
    return {
      loginUserByPhone: hoisted.mockLoginUserByPhone,
      setUserPassword: hoisted.mockSetUserPassword,
      getAuthCodeViaRecovery: hoisted.mockGetAuthCodeViaRecovery,
      exchangeAuthCode: hoisted.mockExchangeAuthCode,
      refreshOAuthToken: hoisted.mockRefreshOAuthToken,
      revokeToken: hoisted.mockRevokeToken,
      deleteUserSessions: hoisted.mockDeleteUserSessions,
      deleteUserOauthTokens: hoisted.mockDeleteUserOauthTokens,
      findNewestSessionUuid: hoisted.mockFindNewestSessionUuid,
      deleteSessionByUuid: hoisted.mockDeleteSessionByUuid,
      getUserInfo: hoisted.mockGetUserInfo,
      findUserByUsername: hoisted.mockFindUserByUsername,
      buildAuthUrl: hoisted.mockBuildAuthUrl,
      getLatestAccessTokenPk: hoisted.mockGetLatestAccessTokenPk,
      deleteAccessTokenByPk: hoisted.mockDeleteAccessTokenByPk,
      deleteUserAppTokens: hoisted.mockDeleteUserAppTokens,
    };
  }),
}));

vi.mock('../../src/config/redisConfig', () => ({
  getRedisClient: vi.fn(() => ({
    set: hoisted.mockRedisSet,
    get: hoisted.mockRedisGet,
    del: hoisted.mockRedisDel,
  })),
}));

import { MechanicAuthentikServiceUtiles } from '../../src/services/mechanicAuthentikService';

describe('MechanicAuthentikServiceUtiles', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.AUTHENTIK_URL = 'https://authentik.example.com';
    process.env.AUTHENTIK_MECHANIC_FREELAND_CLIENT_ID = 'mech-client-id';
    process.env.AUTHENTIK_MECHANIC_FREELAND_CLIENT_SECRET = 'mech-client-secret';
    process.env.AUTHENTIK_MECHANIC_FREELAND_REDIRECT_URI = 'https://app.example.com/mech-callback';
    process.env.AUTHENTIK_API_TOKEN = 'api-token';

    // Default: redis lock always fails to acquire (Redis unavailable-like), so most
    // tests don't need to worry about lock bookkeeping unless explicitly testing it.
    hoisted.mockRedisSet.mockResolvedValue(null);
    hoisted.mockRedisGet.mockResolvedValue(null);
    hoisted.mockRedisDel.mockResolvedValue(1);
  });

  describe('provisionMechanic', () => {
    it('creates an Authentik user and saves the authentikUserId', async () => {
      hoisted.mockLoginUserByPhone.mockResolvedValue({ success: true, user: { pk: 42 }, isNew: true });

      const service = new MechanicAuthentikServiceUtiles();
      const result = await service.provisionMechanic('+15551234567', 'mechanic-uuid-1');

      expect(hoisted.mockLoginUserByPhone).toHaveBeenCalledWith(
        '15551234567',
        '15551234567@phone.autofik.dev',
        expect.any(String),
      );
      expect(hoisted.mockMechanicRepo.update).toHaveBeenCalledWith('mechanic-uuid-1', {
        authentikUserId: '42',
      });
      expect(result).toEqual({ authentikUserId: '42' });
    });

    it('returns an empty authentikUserId and warns when phone strips to empty', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const service = new MechanicAuthentikServiceUtiles();
      const result = await service.provisionMechanic('+', 'mechanic-empty-phone');

      expect(result).toEqual({ authentikUserId: '' });
      expect(hoisted.mockLoginUserByPhone).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('mechanic-empty-phone'));
      warnSpy.mockRestore();
    });

    it('returns empty authentikUserId and warns when loginUserByPhone reports failure', async () => {
      hoisted.mockLoginUserByPhone.mockResolvedValue({ success: false, error: 'service unavailable' });

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const service = new MechanicAuthentikServiceUtiles();
      const result = await service.provisionMechanic('+15551234567', 'mechanic-uuid-2');

      expect(result).toEqual({ authentikUserId: '' });
      expect(hoisted.mockMechanicRepo.update).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('mechanic-uuid-2'));
      warnSpy.mockRestore();
    });

    it('returns empty authentikUserId when loginUserByPhone throws unexpectedly', async () => {
      hoisted.mockLoginUserByPhone.mockRejectedValue(new Error('network timeout'));

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const service = new MechanicAuthentikServiceUtiles();
      const result = await service.provisionMechanic('+15551234567', 'mechanic-uuid-3');

      expect(result).toEqual({ authentikUserId: '' });
      expect(hoisted.mockMechanicRepo.update).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('network timeout'));
      warnSpy.mockRestore();
    });

    it('returns empty authentikUserId when a non-Error value is thrown', async () => {
      hoisted.mockLoginUserByPhone.mockRejectedValue('plain string failure');

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const service = new MechanicAuthentikServiceUtiles();
      const result = await service.provisionMechanic('+15551234567', 'mechanic-uuid-4');

      expect(result).toEqual({ authentikUserId: '' });
      warnSpy.mockRestore();
    });
  });

  describe('getTokensForUser', () => {
    it('sets a fresh password then obtains tokens via recovery-link authorization code flow', async () => {
      hoisted.mockGetAuthCodeViaRecovery.mockResolvedValue({
        code: 'auth-code-xyz',
        codeVerifier: 'verifier-abc',
      });
      hoisted.mockExchangeAuthCode.mockResolvedValue({
        accessToken: 'access-tok',
        refreshToken: 'refresh-tok',
        expiresIn: 900,
      });

      const service = new MechanicAuthentikServiceUtiles();
      const result = await service.getTokensForUser('pk-42', '+6281234567');

      expect(hoisted.mockSetUserPassword).toHaveBeenCalledWith('pk-42', expect.any(String));
      expect(hoisted.mockGetAuthCodeViaRecovery).toHaveBeenCalledWith(
        'pk-42',
        expect.any(String),
        '6281234567',
        expect.any(String),
      );
      expect(hoisted.mockExchangeAuthCode).toHaveBeenCalledWith('auth-code-xyz', 'verifier-abc');
      expect(hoisted.mockFindNewestSessionUuid).toHaveBeenCalledWith('6281234567', 'pk-42');
      expect(result).toEqual({
        accessToken: 'access-tok',
        refreshToken: 'refresh-tok',
        expiresIn: 900,
        sessionUuid: 'sess-uuid-1',
      });
    });

    it('returns tokens without a sessionUuid when session capture fails (best-effort)', async () => {
      hoisted.mockGetAuthCodeViaRecovery.mockResolvedValue({ code: 'c', codeVerifier: 'v' });
      hoisted.mockExchangeAuthCode.mockResolvedValue({
        accessToken: 'access-tok',
        refreshToken: 'refresh-tok',
        expiresIn: 900,
      });
      hoisted.mockFindNewestSessionUuid.mockResolvedValue({ success: false, error: 'api down' });

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const service = new MechanicAuthentikServiceUtiles();
      const result = await service.getTokensForUser('pk-42', '+6281234567');

      expect(result.accessToken).toBe('access-tok');
      expect(result.sessionUuid).toBeUndefined();
      warnSpy.mockRestore();
    });

    it('propagates errors from getAuthCodeViaRecovery', async () => {
      hoisted.mockGetAuthCodeViaRecovery.mockRejectedValue(
        new Error('flow executor step limit exceeded'),
      );

      const service = new MechanicAuthentikServiceUtiles();
      await expect(service.getTokensForUser('pk-42', '+6281234567')).rejects.toThrow(
        'flow executor step limit exceeded',
      );
    });

    it('acquires the redis lock, runs the flow, and releases it when the token matches', async () => {
      let storedToken: string | undefined;
      hoisted.mockRedisSet.mockImplementation(async (_key: string, token: string) => {
        storedToken = token;
        return 'OK';
      });
      hoisted.mockRedisGet.mockImplementation(async () => storedToken);
      hoisted.mockGetAuthCodeViaRecovery.mockResolvedValue({ code: 'c', codeVerifier: 'v' });
      hoisted.mockExchangeAuthCode.mockResolvedValue({
        accessToken: 'a',
        refreshToken: 'r',
        expiresIn: 900,
      });

      const service = new MechanicAuthentikServiceUtiles();
      await service.getTokensForUser('pk-99', '+6281234567');

      expect(hoisted.mockRedisSet).toHaveBeenCalledWith(
        'lock:authentik:mechanic:pk-99',
        expect.any(String),
        'PX',
        30000,
        'NX',
      );
      expect(hoisted.mockRedisDel).toHaveBeenCalledWith('lock:authentik:mechanic:pk-99');
    });

    it('does not release the lock when the stored token no longer matches (stolen/expired lock)', async () => {
      hoisted.mockRedisSet.mockResolvedValue('OK');
      hoisted.mockRedisGet.mockResolvedValue('someone-elses-token');
      hoisted.mockGetAuthCodeViaRecovery.mockResolvedValue({ code: 'c', codeVerifier: 'v' });
      hoisted.mockExchangeAuthCode.mockResolvedValue({
        accessToken: 'a',
        refreshToken: 'r',
        expiresIn: 900,
      });

      const service = new MechanicAuthentikServiceUtiles();
      await service.getTokensForUser('pk-100', '+6281234567');

      expect(hoisted.mockRedisDel).not.toHaveBeenCalled();
    });

    it('proceeds without a lock when redis is unavailable during acquisition', async () => {
      hoisted.mockRedisSet.mockRejectedValue(new Error('redis down'));
      hoisted.mockGetAuthCodeViaRecovery.mockResolvedValue({ code: 'c', codeVerifier: 'v' });
      hoisted.mockExchangeAuthCode.mockResolvedValue({
        accessToken: 'a',
        refreshToken: 'r',
        expiresIn: 900,
      });

      const service = new MechanicAuthentikServiceUtiles();
      const result = await service.getTokensForUser('pk-101', '+6281234567');

      expect(result.accessToken).toBe('a');
      expect(hoisted.mockRedisDel).not.toHaveBeenCalled();
    });

    it('logs a warning but does not throw when releasing the lock fails', async () => {
      hoisted.mockRedisSet.mockResolvedValue('OK');
      hoisted.mockRedisGet.mockRejectedValue(new Error('redis get failed'));
      hoisted.mockGetAuthCodeViaRecovery.mockResolvedValue({ code: 'c', codeVerifier: 'v' });
      hoisted.mockExchangeAuthCode.mockResolvedValue({
        accessToken: 'a',
        refreshToken: 'r',
        expiresIn: 900,
      });

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const service = new MechanicAuthentikServiceUtiles();
      const result = await service.getTokensForUser('pk-102', '+6281234567');

      expect(result.accessToken).toBe('a');
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('failed to release lock'),
        'pk-102',
        expect.any(Error),
      );
      warnSpy.mockRestore();
    });
  });

  describe('buildAuthUrl', () => {
    it('builds a base64url-encoded state and delegates to the client', () => {
      const service = new MechanicAuthentikServiceUtiles();
      const url = service.buildAuthUrl('device-1', 'nonce-1');

      expect(hoisted.mockBuildAuthUrl).toHaveBeenCalledWith(expect.any(String));
      const [state] = hoisted.mockBuildAuthUrl.mock.calls[0];
      const decoded = JSON.parse(Buffer.from(state, 'base64url').toString());
      expect(decoded).toEqual({ deviceId: 'device-1', nonce: 'nonce-1' });
      expect(url).toContain('https://authentik.example.com');
    });
  });

  describe('exchangeCode', () => {
    it('exchanges the code, resolves the user, and captures the session uuid', async () => {
      hoisted.mockExchangeAuthCode.mockResolvedValue({
        accessToken: 'access-1',
        refreshToken: 'refresh-1',
        expiresIn: 900,
      });
      hoisted.mockGetUserInfo.mockResolvedValue({
        success: true,
        user: { preferred_username: '15551234567' },
      });
      hoisted.mockFindUserByUsername.mockResolvedValue({ success: true, user: { pk: 77 } });
      hoisted.mockFindNewestSessionUuid.mockResolvedValue({ success: true, uuid: 'sess-2' });

      const service = new MechanicAuthentikServiceUtiles();
      const result = await service.exchangeCode('auth-code', 'verifier');

      expect(hoisted.mockExchangeAuthCode).toHaveBeenCalledWith('auth-code', 'verifier');
      expect(hoisted.mockFindUserByUsername).toHaveBeenCalledWith('15551234567');
      expect(result).toEqual({
        accessToken: 'access-1',
        refreshToken: 'refresh-1',
        expiresIn: 900,
        preferredUsername: '15551234567',
        authentikPk: '77',
        sessionUuid: 'sess-2',
      });
    });

    it('works without a codeVerifier', async () => {
      hoisted.mockExchangeAuthCode.mockResolvedValue({
        accessToken: 'access-1',
        refreshToken: 'refresh-1',
        expiresIn: 900,
      });
      hoisted.mockGetUserInfo.mockResolvedValue({
        success: true,
        user: { preferred_username: '15551234567' },
      });
      hoisted.mockFindUserByUsername.mockResolvedValue({ success: true, user: { pk: 77 } });

      const service = new MechanicAuthentikServiceUtiles();
      await service.exchangeCode('auth-code');

      expect(hoisted.mockExchangeAuthCode).toHaveBeenCalledWith('auth-code', undefined);
    });

    it('throws when getUserInfo fails after code exchange', async () => {
      hoisted.mockExchangeAuthCode.mockResolvedValue({
        accessToken: 'access-1',
        refreshToken: 'refresh-1',
        expiresIn: 900,
      });
      hoisted.mockGetUserInfo.mockResolvedValue({ success: false, error: 'bad token' });

      const service = new MechanicAuthentikServiceUtiles();
      await expect(service.exchangeCode('auth-code')).rejects.toThrow(
        'Failed to get user info from Authentik after code exchange',
      );
    });

    it('throws when the resolved username has no matching Authentik user', async () => {
      hoisted.mockExchangeAuthCode.mockResolvedValue({
        accessToken: 'access-1',
        refreshToken: 'refresh-1',
        expiresIn: 900,
      });
      hoisted.mockGetUserInfo.mockResolvedValue({
        success: true,
        user: { preferred_username: '15551234567' },
      });
      hoisted.mockFindUserByUsername.mockResolvedValue({ success: true, user: null });

      const service = new MechanicAuthentikServiceUtiles();
      await expect(service.exchangeCode('auth-code')).rejects.toThrow(
        'Authentik user not found for username: 15551234567',
      );
    });

    it('handles a missing preferred_username by falling back to an empty string', async () => {
      hoisted.mockExchangeAuthCode.mockResolvedValue({
        accessToken: 'access-1',
        refreshToken: 'refresh-1',
        expiresIn: 900,
      });
      hoisted.mockGetUserInfo.mockResolvedValue({ success: true, user: {} });
      hoisted.mockFindUserByUsername.mockResolvedValue({ success: false, user: null });

      const service = new MechanicAuthentikServiceUtiles();
      await expect(service.exchangeCode('auth-code')).rejects.toThrow(
        'Authentik user not found for username: ',
      );
      expect(hoisted.mockFindUserByUsername).toHaveBeenCalledWith('');
    });

    it('returns without a sessionUuid and warns when session capture fails', async () => {
      hoisted.mockExchangeAuthCode.mockResolvedValue({
        accessToken: 'access-1',
        refreshToken: 'refresh-1',
        expiresIn: 900,
      });
      hoisted.mockGetUserInfo.mockResolvedValue({
        success: true,
        user: { preferred_username: '15551234567' },
      });
      hoisted.mockFindUserByUsername.mockResolvedValue({ success: true, user: { pk: 77 } });
      hoisted.mockFindNewestSessionUuid.mockResolvedValue({ success: false, error: 'api down' });

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const service = new MechanicAuthentikServiceUtiles();
      const result = await service.exchangeCode('auth-code');

      expect(result.sessionUuid).toBeUndefined();
      warnSpy.mockRestore();
    });
  });

  describe('refreshOAuthToken', () => {
    it('delegates to the client and returns new tokens', async () => {
      hoisted.mockRefreshOAuthToken.mockResolvedValue({
        accessToken: 'new-access',
        refreshToken: 'new-refresh',
        expiresIn: 1800,
      });

      const service = new MechanicAuthentikServiceUtiles();
      const result = await service.refreshOAuthToken('old-refresh-token');

      expect(hoisted.mockRefreshOAuthToken).toHaveBeenCalledWith('old-refresh-token');
      expect(result).toEqual({
        accessToken: 'new-access',
        refreshToken: 'new-refresh',
        expiresIn: 1800,
      });
    });
  });

  describe('revokeAccessToken', () => {
    it('revokes the access token silently on success', async () => {
      hoisted.mockRevokeToken.mockResolvedValue({ success: true });
      const service = new MechanicAuthentikServiceUtiles();
      await service.revokeAccessToken('tok-1');
      expect(hoisted.mockRevokeToken).toHaveBeenCalledWith('tok-1', 'access_token');
    });

    it('warns when the revoke fails', async () => {
      hoisted.mockRevokeToken.mockResolvedValue({ success: false, error: 'bad token' });
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const service = new MechanicAuthentikServiceUtiles();
      await service.revokeAccessToken('tok-1');
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('revokeAccessToken failed'),
        'bad token',
      );
      warnSpy.mockRestore();
    });
  });

  describe('revokeRefreshToken', () => {
    it('revokes the refresh token silently on success', async () => {
      hoisted.mockRevokeToken.mockResolvedValue({ success: true });
      const service = new MechanicAuthentikServiceUtiles();
      await service.revokeRefreshToken('rtok-1');
      expect(hoisted.mockRevokeToken).toHaveBeenCalledWith('rtok-1', 'refresh_token');
    });

    it('warns when the revoke fails', async () => {
      hoisted.mockRevokeToken.mockResolvedValue({ success: false, error: 'bad refresh token' });
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const service = new MechanicAuthentikServiceUtiles();
      await service.revokeRefreshToken('rtok-1');
      expect(warnSpy).toHaveBeenCalled();
      warnSpy.mockRestore();
    });
  });

  describe('terminateUserSessions', () => {
    it('deletes all sessions for a user on success', async () => {
      hoisted.mockDeleteUserSessions.mockResolvedValue({ success: true, deleted: 2, total: 2 });
      const service = new MechanicAuthentikServiceUtiles();
      await service.terminateUserSessions('15551234567', 'pk-1');
      expect(hoisted.mockDeleteUserSessions).toHaveBeenCalledWith('15551234567', 'pk-1');
    });

    it('warns when deletion fails', async () => {
      hoisted.mockDeleteUserSessions.mockResolvedValue({ success: false, error: 'boom' });
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const service = new MechanicAuthentikServiceUtiles();
      await service.terminateUserSessions('15551234567', 'pk-1');
      expect(warnSpy).toHaveBeenCalled();
      warnSpy.mockRestore();
    });
  });

  describe('terminateSession', () => {
    it('deletes a session by uuid on success', async () => {
      hoisted.mockDeleteSessionByUuid.mockResolvedValue({ success: true });
      const service = new MechanicAuthentikServiceUtiles();
      await service.terminateSession('sess-uuid-9');
      expect(hoisted.mockDeleteSessionByUuid).toHaveBeenCalledWith('sess-uuid-9');
    });

    it('warns when deletion fails', async () => {
      hoisted.mockDeleteSessionByUuid.mockResolvedValue({ success: false, error: 'not found' });
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const service = new MechanicAuthentikServiceUtiles();
      await service.terminateSession('sess-uuid-9');
      expect(warnSpy).toHaveBeenCalled();
      warnSpy.mockRestore();
    });
  });

  describe('getLatestAccessTokenPk', () => {
    it('returns the pk on success', async () => {
      hoisted.mockGetLatestAccessTokenPk.mockResolvedValue({ success: true, pk: 55 });
      const service = new MechanicAuthentikServiceUtiles();
      const pk = await service.getLatestAccessTokenPk('pk-1');
      expect(pk).toBe(55);
    });

    it('warns and returns null when the lookup fails', async () => {
      hoisted.mockGetLatestAccessTokenPk.mockResolvedValue({
        success: false,
        pk: null,
        error: 'not found',
      });
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const service = new MechanicAuthentikServiceUtiles();
      const pk = await service.getLatestAccessTokenPk('pk-1');
      expect(pk).toBeNull();
      expect(warnSpy).toHaveBeenCalled();
      warnSpy.mockRestore();
    });
  });

  describe('deleteAccessTokenByPk', () => {
    it('deletes the token by pk on success', async () => {
      hoisted.mockDeleteAccessTokenByPk.mockResolvedValue({ success: true });
      const service = new MechanicAuthentikServiceUtiles();
      await service.deleteAccessTokenByPk(101);
      expect(hoisted.mockDeleteAccessTokenByPk).toHaveBeenCalledWith(101);
    });

    it('warns when deletion fails', async () => {
      hoisted.mockDeleteAccessTokenByPk.mockResolvedValue({ success: false, error: 'gone' });
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const service = new MechanicAuthentikServiceUtiles();
      await service.deleteAccessTokenByPk(101);
      expect(warnSpy).toHaveBeenCalled();
      warnSpy.mockRestore();
    });
  });

  describe('purgeUserOauthTokens', () => {
    it('purges all oauth tokens on success', async () => {
      hoisted.mockDeleteUserOauthTokens.mockResolvedValue({ success: true, deleted: 3, total: 3 });
      const service = new MechanicAuthentikServiceUtiles();
      await service.purgeUserOauthTokens('pk-1');
      expect(hoisted.mockDeleteUserOauthTokens).toHaveBeenCalledWith('pk-1');
    });

    it('warns when the purge fails', async () => {
      hoisted.mockDeleteUserOauthTokens.mockResolvedValue({ success: false, error: 'boom' });
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const service = new MechanicAuthentikServiceUtiles();
      await service.purgeUserOauthTokens('pk-1');
      expect(warnSpy).toHaveBeenCalled();
      warnSpy.mockRestore();
    });
  });

  describe('endSession', () => {
    it('revokes each access token, revokes the refresh token, and sweeps login sessions', async () => {
      const service = new MechanicAuthentikServiceUtiles();
      await service.endSession({
        accessTokens: ['access-jwt-1', 'access-jwt-2'],
        refreshToken: 'refresh-tok',
        username: '15551234567',
        authentikUserId: 'pk-42',
      });

      expect(hoisted.mockRevokeToken).toHaveBeenCalledWith('access-jwt-1', 'access_token');
      expect(hoisted.mockRevokeToken).toHaveBeenCalledWith('access-jwt-2', 'access_token');
      expect(hoisted.mockRevokeToken).toHaveBeenCalledWith('refresh-tok', 'refresh_token');
      expect(hoisted.mockDeleteUserSessions).toHaveBeenCalledWith('15551234567', 'pk-42');
    });

    it('deletes exactly one session when a sessionUuid is given — never the user-wide sweep', async () => {
      const service = new MechanicAuthentikServiceUtiles();
      await service.endSession({
        accessTokens: ['access-jwt'],
        refreshToken: 'refresh-tok',
        sessionUuid: 'sess-uuid-1',
        username: '15551234567',
        authentikUserId: 'pk-42',
      });

      expect(hoisted.mockDeleteSessionByUuid).toHaveBeenCalledWith('sess-uuid-1');
      expect(hoisted.mockDeleteUserSessions).not.toHaveBeenCalled();
    });

    it('revokes exactly the access tokens it is given', async () => {
      const service = new MechanicAuthentikServiceUtiles();
      await service.endSession({ accessTokens: ['access-jwt'] });

      expect(hoisted.mockRevokeToken).toHaveBeenCalledTimes(1);
      expect(hoisted.mockRevokeToken).toHaveBeenCalledWith('access-jwt', 'access_token');
    });

    it('skips the refresh-token revoke when none is given', async () => {
      const service = new MechanicAuthentikServiceUtiles();
      await service.endSession({});

      expect(hoisted.mockRevokeToken).not.toHaveBeenCalled();
      expect(hoisted.mockDeleteUserSessions).not.toHaveBeenCalled();
    });

    it('skips the session sweep unless both username and authentikUserId are given', async () => {
      const service = new MechanicAuthentikServiceUtiles();
      await service.endSession({ username: '15551234567' });
      await service.endSession({ authentikUserId: 'pk-42' });

      expect(hoisted.mockDeleteUserSessions).not.toHaveBeenCalled();
    });

    it('does not let one failing step block the others', async () => {
      hoisted.mockRevokeToken.mockRejectedValueOnce(new Error('authentik down'));

      const service = new MechanicAuthentikServiceUtiles();
      await service.endSession({
        accessTokens: ['access-jwt'],
        refreshToken: 'refresh-tok',
        username: '15551234567',
        authentikUserId: 'pk-42',
      });

      expect(hoisted.mockRevokeToken).toHaveBeenCalledWith('refresh-tok', 'refresh_token');
      expect(hoisted.mockDeleteUserSessions).toHaveBeenCalledWith('15551234567', 'pk-42');
    });
  });

  describe('getClient (env validation & caching)', () => {
    it('throws when a required environment variable is missing', () => {
      delete process.env.AUTHENTIK_URL;
      const service = new MechanicAuthentikServiceUtiles();
      expect(() => service.buildAuthUrl('d', 'n')).toThrow(
        'Missing required environment variable: AUTHENTIK_URL',
      );
    });

    it('builds the Authentik client once and reuses it across calls', async () => {
      const { AuthentikClient } = await import('../../src/config/authentikConfigs');
      const service = new MechanicAuthentikServiceUtiles();
      service.buildAuthUrl('d1', 'n1');
      service.buildAuthUrl('d2', 'n2');
      expect(AuthentikClient).toHaveBeenCalledTimes(1);
    });
  });
});

describe('MechanicAuthentikServiceUtiles.purgeMechanicAppTokens', () => {
  beforeEach(() => {
    hoisted.mockDeleteUserAppTokens.mockReset();
    for (const name of [
      'AUTHENTIK_URL',
      'AUTHENTIK_MECHANIC_FREELAND_CLIENT_ID',
      'AUTHENTIK_MECHANIC_FREELAND_CLIENT_SECRET',
      'AUTHENTIK_MECHANIC_FREELAND_REDIRECT_URI',
      'AUTHENTIK_API_TOKEN',
    ]) {
      vi.stubEnv(name, 'test');
    }
    vi.stubEnv('AUTHENTIK_MECHANIC_FREELAND_APP_SLUG', 'mechanic-app');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('deletes the tokens of the mechanic application only', async () => {
    hoisted.mockDeleteUserAppTokens.mockResolvedValue({ success: true });

    await new MechanicAuthentikServiceUtiles().purgeMechanicAppTokens('42');

    expect(hoisted.mockDeleteUserAppTokens).toHaveBeenCalledWith('42', 'mechanic-app');
  });

  it('logs a failure instead of throwing', async () => {
    vi.stubEnv('AUTHENTIK_MECHANIC_FREELAND_APP_SLUG', '');
    hoisted.mockDeleteUserAppTokens.mockResolvedValue({ success: false, error: 'no slug' });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await new MechanicAuthentikServiceUtiles().purgeMechanicAppTokens('42');

    expect(hoisted.mockDeleteUserAppTokens).toHaveBeenCalledWith('42', '');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('purgeMechanicAppTokens'), 'no slug');
  });
});
