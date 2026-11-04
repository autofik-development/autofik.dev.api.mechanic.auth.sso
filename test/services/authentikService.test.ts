import { beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({
  mockUserRepo: { update: vi.fn(async () => undefined) },
  mockLoginUserByPhone: vi.fn(),
  mockSetUserPassword: vi.fn(async () => undefined),
  mockGetAuthCodeViaRecovery: vi.fn(),
  mockExchangeAuthCode: vi.fn(),
  mockRefreshOAuthToken: vi.fn(),
  mockSetUserAttributes: vi.fn(),
  mockAddUserToGroup: vi.fn(),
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
  mockGetLatestAccessTokenPk: vi.fn(async () => ({ success: true, pk: 7 })),
  mockDeleteAccessTokenByPk: vi.fn(async () => ({ success: true })),
  mockRedis: {
    set: vi.fn(async () => 'OK'),
    get: vi.fn(async (): Promise<string | null> => null),
    del: vi.fn(async () => 1),
  },
}));

vi.mock('../../src/config/postgresqlConfigs', () => ({
  AppDataSource: { getRepository: vi.fn(() => hoisted.mockUserRepo) },
}));

vi.mock('../../src/config/redisConfig', () => ({
  getRedisClient: () => hoisted.mockRedis,
}));

vi.mock('../../src/config/authentikConfigs', () => ({
  AuthentikClient: vi.fn().mockImplementation(function () {
    return {
      loginUserByPhone: hoisted.mockLoginUserByPhone,
      setUserPassword: hoisted.mockSetUserPassword,
      getAuthCodeViaRecovery: hoisted.mockGetAuthCodeViaRecovery,
      exchangeAuthCode: hoisted.mockExchangeAuthCode,
      refreshOAuthToken: hoisted.mockRefreshOAuthToken,
      setUserAttributes: hoisted.mockSetUserAttributes,
      addUserToGroup: hoisted.mockAddUserToGroup,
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
    };
  }),
}));

import { AuthentikServiceUtiles } from '../../src/utils/authentikUtiles';

describe('AuthentikServiceUtiles', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.AUTHENTIK_URL = 'https://authentik.example.com';
    process.env.AUTHENTIK_CLIENT_ID = 'client-id';
    process.env.AUTHENTIK_CLIENT_SECRET = 'client-secret';
    process.env.AUTHENTIK_REDIRECT_URI = 'https://app.example.com/callback';
    process.env.AUTHENTIK_API_TOKEN = 'api-token';
  });

  describe('provisionUser', () => {
    it('creates an Authentik user and saves the authentikUserId', async () => {
      hoisted.mockLoginUserByPhone.mockResolvedValue({ success: true, user: { pk: 42 }, isNew: true });

      const service = new AuthentikServiceUtiles();
      const result = await service.provisionUser('+15551234567', 'user-uuid-1');

      expect(hoisted.mockLoginUserByPhone).toHaveBeenCalledWith(
        '15551234567',
        '15551234567@phone.autofik.dev',
        expect.any(String),
      );
      expect(hoisted.mockUserRepo.update).toHaveBeenCalledWith('user-uuid-1', { authentikUserId: '42' });
      expect(result).toEqual({ authentikSub: '42' });
    });

    it('strips the leading + from the phone number before calling loginUserByPhone', async () => {
      hoisted.mockLoginUserByPhone.mockResolvedValue({ success: true, user: { pk: 99 } });

      const service = new AuthentikServiceUtiles();
      await service.provisionUser('+62812345678', 'user-1');

      expect(hoisted.mockLoginUserByPhone).toHaveBeenCalledWith(
        '62812345678',
        '62812345678@phone.autofik.dev',
        expect.any(String),
      );
    });

    it('returns empty authentikSub and warns when loginUserByPhone reports failure', async () => {
      hoisted.mockLoginUserByPhone.mockResolvedValue({ success: false, error: 'service unavailable' });

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const service = new AuthentikServiceUtiles();
      const result = await service.provisionUser('+15551234567', 'user-uuid-2');

      expect(result).toEqual({ authentikSub: '' });
      expect(hoisted.mockUserRepo.update).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('user-uuid-2'));
      warnSpy.mockRestore();
    });

    it('returns empty authentikSub when loginUserByPhone throws unexpectedly', async () => {
      hoisted.mockLoginUserByPhone.mockRejectedValue(new Error('network timeout'));

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const service = new AuthentikServiceUtiles();
      const result = await service.provisionUser('+15551234567', 'user-uuid-3');

      expect(result).toEqual({ authentikSub: '' });
      expect(hoisted.mockUserRepo.update).not.toHaveBeenCalled();
      warnSpy.mockRestore();
    });

    it('returns empty authentikSub without calling Authentik when the phone strips down to empty', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const service = new AuthentikServiceUtiles();
      const result = await service.provisionUser('+', 'user-uuid-4');

      expect(result).toEqual({ authentikSub: '' });
      expect(hoisted.mockLoginUserByPhone).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('user-uuid-4'));
      warnSpy.mockRestore();
    });

    it('stringifies a thrown non-Error value into the warning message', async () => {
      hoisted.mockLoginUserByPhone.mockRejectedValue('plain string rejection');

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const service = new AuthentikServiceUtiles();
      const result = await service.provisionUser('+15551234567', 'user-uuid-5');

      expect(result).toEqual({ authentikSub: '' });
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('plain string rejection'));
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

      const service = new AuthentikServiceUtiles();
      const result = await service.getTokensForUser('pk-42', '+6281234567');

      expect(hoisted.mockSetUserPassword).toHaveBeenCalledWith('pk-42', expect.any(String));
      expect(hoisted.mockGetAuthCodeViaRecovery).toHaveBeenCalledWith('pk-42', expect.any(String), '6281234567', expect.any(String));
      expect(hoisted.mockExchangeAuthCode).toHaveBeenCalledWith('auth-code-xyz', 'verifier-abc');
      // Also captures the Authentik session this login created (for
      // per-device session deletion at logout)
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
      const service = new AuthentikServiceUtiles();
      const result = await service.getTokensForUser('pk-42', '+6281234567');

      expect(result.accessToken).toBe('access-tok');
      expect(result.sessionUuid).toBeUndefined();
      warnSpy.mockRestore();
    });

    it('propagates errors from getAuthCodeViaRecovery', async () => {
      hoisted.mockGetAuthCodeViaRecovery.mockRejectedValue(new Error('flow executor step limit exceeded'));

      const service = new AuthentikServiceUtiles();
      await expect(service.getTokensForUser('pk-42', '+6281234567')).rejects.toThrow(
        'flow executor step limit exceeded',
      );
    });
  });

  describe('setProfileVerified', () => {
    it('calls setUserAttributes with profile_verified: true', async () => {
      hoisted.mockSetUserAttributes.mockResolvedValue(undefined);

      const service = new AuthentikServiceUtiles();
      await service.setProfileVerified('pk-42');

      expect(hoisted.mockSetUserAttributes).toHaveBeenCalledWith('pk-42', { profile_verified: true });
    });

    it('throws when a required Authentik environment variable is missing', async () => {
      delete process.env.AUTHENTIK_API_TOKEN;

      const service = new AuthentikServiceUtiles();
      await expect(service.setProfileVerified('pk-42')).rejects.toThrow(
        'Missing required environment variable: AUTHENTIK_API_TOKEN',
      );
    });
  });

  describe('assignRoleGroup', () => {
    it('calls addUserToGroup with the given pk and group name', async () => {
      hoisted.mockAddUserToGroup.mockResolvedValue(undefined);

      const service = new AuthentikServiceUtiles();
      await service.assignRoleGroup('pk-42', 'mechanic');

      expect(hoisted.mockAddUserToGroup).toHaveBeenCalledWith('pk-42', 'mechanic');
    });
  });

  describe('refreshOAuthToken', () => {
    it('delegates to the client and returns new tokens', async () => {
      hoisted.mockRefreshOAuthToken.mockResolvedValue({
        accessToken: 'new-access',
        refreshToken: 'new-refresh',
        expiresIn: 1800,
      });

      const service = new AuthentikServiceUtiles();
      const result = await service.refreshOAuthToken('old-refresh-token');

      expect(hoisted.mockRefreshOAuthToken).toHaveBeenCalledWith('old-refresh-token');
      expect(result).toEqual({ accessToken: 'new-access', refreshToken: 'new-refresh', expiresIn: 1800 });
    });
  });

  describe('endSession', () => {
    it('revokes each access token, revokes the refresh token, and sweeps login sessions', async () => {
      const service = new AuthentikServiceUtiles();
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
      const service = new AuthentikServiceUtiles();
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
      const service = new AuthentikServiceUtiles();
      await service.endSession({ accessTokens: ['access-jwt'] });

      expect(hoisted.mockRevokeToken).toHaveBeenCalledTimes(1);
      expect(hoisted.mockRevokeToken).toHaveBeenCalledWith('access-jwt', 'access_token');
    });

    it('skips the refresh-token revoke when none is given', async () => {
      const service = new AuthentikServiceUtiles();
      await service.endSession({});

      expect(hoisted.mockRevokeToken).not.toHaveBeenCalled();
      expect(hoisted.mockDeleteUserSessions).not.toHaveBeenCalled();
    });

    it('skips the session sweep unless both username and authentikUserId are given', async () => {
      const service = new AuthentikServiceUtiles();
      await service.endSession({ username: '15551234567' });
      await service.endSession({ authentikUserId: 'pk-42' });

      expect(hoisted.mockDeleteUserSessions).not.toHaveBeenCalled();
    });

    it('does not let one failing step block the others', async () => {
      hoisted.mockRevokeToken.mockRejectedValueOnce(new Error('authentik down'));

      const service = new AuthentikServiceUtiles();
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

  describe('buildAuthUrl', () => {
    it('encodes deviceId and nonce into the state param and delegates to the client', () => {
      const service = new AuthentikServiceUtiles();
      const url = service.buildAuthUrl('device-1', 'nonce-1');

      expect(hoisted.mockBuildAuthUrl).toHaveBeenCalledWith(expect.any(String));
      const state = hoisted.mockBuildAuthUrl.mock.calls[0][0] as string;
      const decoded = JSON.parse(Buffer.from(state, 'base64url').toString());
      expect(decoded).toEqual({ deviceId: 'device-1', nonce: 'nonce-1' });
      expect(url).toBe('https://authentik.example.com/authorize?state=' + state);
    });
  });

  describe('exchangeCode', () => {
    beforeEach(() => {
      hoisted.mockExchangeAuthCode.mockResolvedValue({
        accessToken: 'access-tok',
        refreshToken: 'refresh-tok',
        expiresIn: 900,
      });
    });

    it('exchanges the code, resolves the user, and captures the session uuid', async () => {
      hoisted.mockGetUserInfo.mockResolvedValue({
        success: true,
        user: { preferred_username: '15551234567' },
      });
      hoisted.mockFindUserByUsername.mockResolvedValue({ success: true, user: { pk: 42 } });
      hoisted.mockFindNewestSessionUuid.mockResolvedValue({ success: true, uuid: 'sess-uuid-9' });

      const service = new AuthentikServiceUtiles();
      const result = await service.exchangeCode('auth-code', 'verifier');

      expect(hoisted.mockExchangeAuthCode).toHaveBeenCalledWith('auth-code', 'verifier');
      expect(hoisted.mockGetUserInfo).toHaveBeenCalledWith('access-tok');
      expect(hoisted.mockFindUserByUsername).toHaveBeenCalledWith('15551234567');
      expect(result).toEqual({
        accessToken: 'access-tok',
        refreshToken: 'refresh-tok',
        expiresIn: 900,
        preferredUsername: '15551234567',
        authentikPk: '42',
        sessionUuid: 'sess-uuid-9',
      });
    });

    it('throws when getUserInfo fails after code exchange', async () => {
      hoisted.mockGetUserInfo.mockResolvedValue({ success: false, error: 'bad token' });

      const service = new AuthentikServiceUtiles();
      await expect(service.exchangeCode('auth-code')).rejects.toThrow(
        'Failed to get user info from Authentik after code exchange',
      );
    });

    it('throws when no local Authentik user matches the preferred_username', async () => {
      hoisted.mockGetUserInfo.mockResolvedValue({
        success: true,
        user: { preferred_username: 'ghost-user' },
      });
      hoisted.mockFindUserByUsername.mockResolvedValue({ success: false, user: null });

      const service = new AuthentikServiceUtiles();
      await expect(service.exchangeCode('auth-code')).rejects.toThrow(
        'Authentik user not found for username: ghost-user',
      );
    });

    it('returns without a sessionUuid and warns when session capture fails', async () => {
      hoisted.mockGetUserInfo.mockResolvedValue({
        success: true,
        user: { preferred_username: '15551234567' },
      });
      hoisted.mockFindUserByUsername.mockResolvedValue({ success: true, user: { pk: 42 } });
      hoisted.mockFindNewestSessionUuid.mockResolvedValue({ success: false, error: 'api down' });

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const service = new AuthentikServiceUtiles();
      const result = await service.exchangeCode('auth-code');

      expect(result.sessionUuid).toBeUndefined();
      warnSpy.mockRestore();
    });

    it('defaults preferredUsername to an empty string when Authentik omits it', async () => {
      hoisted.mockGetUserInfo.mockResolvedValue({ success: true, user: {} });
      hoisted.mockFindUserByUsername.mockResolvedValue({ success: true, user: { pk: 1 } });
      hoisted.mockFindNewestSessionUuid.mockResolvedValue({ success: true, uuid: 'u' });

      const service = new AuthentikServiceUtiles();
      const result = await service.exchangeCode('auth-code');

      expect(result.preferredUsername).toBe('');
      expect(hoisted.mockFindUserByUsername).toHaveBeenCalledWith('');
    });
  });

  describe('revokeAccessToken', () => {
    it('warns when the client reports failure', async () => {
      hoisted.mockRevokeToken.mockResolvedValueOnce({ success: false, error: 'boom' });
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const service = new AuthentikServiceUtiles();
      await service.revokeAccessToken('access-jwt');

      expect(hoisted.mockRevokeToken).toHaveBeenCalledWith('access-jwt', 'access_token');
      expect(warnSpy).toHaveBeenCalledWith(
        '[AuthentikService] revokeAccessToken failed:',
        'boom',
      );
      warnSpy.mockRestore();
    });

    it('does not warn on success', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const service = new AuthentikServiceUtiles();
      await service.revokeAccessToken('access-jwt');
      expect(warnSpy).not.toHaveBeenCalled();
      warnSpy.mockRestore();
    });
  });

  describe('revokeRefreshToken', () => {
    it('warns when the client reports failure', async () => {
      hoisted.mockRevokeToken.mockResolvedValueOnce({ success: false, error: 'boom' });
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const service = new AuthentikServiceUtiles();
      await service.revokeRefreshToken('refresh-tok');

      expect(hoisted.mockRevokeToken).toHaveBeenCalledWith('refresh-tok', 'refresh_token');
      expect(warnSpy).toHaveBeenCalledWith(
        '[AuthentikService] revokeRefreshToken failed:',
        'boom',
      );
      warnSpy.mockRestore();
    });
  });

  describe('terminateUserSessions', () => {
    it('warns when the client reports failure', async () => {
      hoisted.mockDeleteUserSessions.mockResolvedValueOnce({ success: false, error: 'boom' });
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const service = new AuthentikServiceUtiles();
      await service.terminateUserSessions('15551234567', 'pk-42');

      expect(hoisted.mockDeleteUserSessions).toHaveBeenCalledWith('15551234567', 'pk-42');
      expect(warnSpy).toHaveBeenCalledWith(
        '[AuthentikService] terminateUserSessions failed:',
        'boom',
      );
      warnSpy.mockRestore();
    });

    it('does not warn on success', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const service = new AuthentikServiceUtiles();
      await service.terminateUserSessions('15551234567', 'pk-42');
      expect(warnSpy).not.toHaveBeenCalled();
      warnSpy.mockRestore();
    });
  });

  describe('terminateSession', () => {
    it('warns when the client reports failure', async () => {
      hoisted.mockDeleteSessionByUuid.mockResolvedValueOnce({ success: false, error: 'boom' });
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const service = new AuthentikServiceUtiles();
      await service.terminateSession('sess-uuid-1');

      expect(hoisted.mockDeleteSessionByUuid).toHaveBeenCalledWith('sess-uuid-1');
      expect(warnSpy).toHaveBeenCalledWith(
        '[AuthentikService] terminateSession failed:',
        'boom',
      );
      warnSpy.mockRestore();
    });

    it('does not warn on success', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const service = new AuthentikServiceUtiles();
      await service.terminateSession('sess-uuid-1');
      expect(warnSpy).not.toHaveBeenCalled();
      warnSpy.mockRestore();
    });
  });

  describe('getLatestAccessTokenPk', () => {
    it('returns the pk reported by the client', async () => {
      hoisted.mockGetLatestAccessTokenPk.mockResolvedValueOnce({ success: true, pk: 99 });

      const service = new AuthentikServiceUtiles();
      const pk = await service.getLatestAccessTokenPk('pk-42');

      expect(pk).toBe(99);
    });

    it('warns and returns null when the client reports failure', async () => {
      hoisted.mockGetLatestAccessTokenPk.mockResolvedValueOnce({
        success: false,
        pk: null,
        error: 'boom',
      });
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const service = new AuthentikServiceUtiles();
      const pk = await service.getLatestAccessTokenPk('pk-42');

      expect(pk).toBeNull();
      expect(warnSpy).toHaveBeenCalledWith(
        '[AuthentikService] getLatestAccessTokenPk failed:',
        'boom',
      );
      warnSpy.mockRestore();
    });
  });

  describe('deleteAccessTokenByPk', () => {
    it('warns when the client reports failure', async () => {
      hoisted.mockDeleteAccessTokenByPk.mockResolvedValueOnce({ success: false, error: 'boom' });
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const service = new AuthentikServiceUtiles();
      await service.deleteAccessTokenByPk(99);

      expect(hoisted.mockDeleteAccessTokenByPk).toHaveBeenCalledWith(99);
      expect(warnSpy).toHaveBeenCalledWith(
        '[AuthentikService] deleteAccessTokenByPk failed:',
        'boom',
      );
      warnSpy.mockRestore();
    });

    it('does not warn on success', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const service = new AuthentikServiceUtiles();
      await service.deleteAccessTokenByPk(99);
      expect(warnSpy).not.toHaveBeenCalled();
      warnSpy.mockRestore();
    });
  });

  describe('purgeUserOauthTokens', () => {
    it('warns when the client reports failure', async () => {
      hoisted.mockDeleteUserOauthTokens.mockResolvedValueOnce({
        success: false,
        deleted: 0,
        total: 0,
        error: 'boom',
      });
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const service = new AuthentikServiceUtiles();
      await service.purgeUserOauthTokens('pk-42');

      expect(hoisted.mockDeleteUserOauthTokens).toHaveBeenCalledWith('pk-42');
      expect(warnSpy).toHaveBeenCalledWith(
        '[AuthentikService] purgeUserOauthTokens failed:',
        'boom',
      );
      warnSpy.mockRestore();
    });

    it('does not warn on success', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const service = new AuthentikServiceUtiles();
      await service.purgeUserOauthTokens('pk-42');
      expect(warnSpy).not.toHaveBeenCalled();
      warnSpy.mockRestore();
    });
  });

  describe('withUserLock (via getTokensForUser)', () => {
    beforeEach(() => {
      hoisted.mockGetAuthCodeViaRecovery.mockResolvedValue({ code: 'c', codeVerifier: 'v' });
      hoisted.mockExchangeAuthCode.mockResolvedValue({
        accessToken: 'access-tok',
        refreshToken: 'refresh-tok',
        expiresIn: 900,
      });
    });

    it('acquires the Redis lock and releases it again when it still holds the token', async () => {
      hoisted.mockRedis.set.mockResolvedValueOnce('OK'); // lock acquire succeeds
      hoisted.mockRedis.get.mockImplementationOnce(async (key: string) => {
        // Return whatever token value was just written for this lock key,
        // so the "still ours" branch is taken.
        const call = hoisted.mockRedis.set.mock.calls[0] as unknown[];
        expect(key).toBe('lock:authentik:pk-42');
        return call[1] as string;
      });

      const service = new AuthentikServiceUtiles();
      await service.getTokensForUser('pk-42', '+6281234567');

      expect(hoisted.mockRedis.set).toHaveBeenCalledWith(
        'lock:authentik:pk-42',
        expect.any(String),
        'PX',
        30000,
        'NX',
      );
      expect(hoisted.mockRedis.del).toHaveBeenCalledWith('lock:authentik:pk-42');
    });

    it('does not release the lock when the stored token no longer matches (lock expired/stolen)', async () => {
      hoisted.mockRedis.set.mockResolvedValueOnce('OK');
      hoisted.mockRedis.get.mockResolvedValueOnce('someone-elses-token');

      const service = new AuthentikServiceUtiles();
      await service.getTokensForUser('pk-42', '+6281234567');

      expect(hoisted.mockRedis.del).not.toHaveBeenCalled();
    });

    it('proceeds without a lock when Redis is unavailable at acquire time', async () => {
      hoisted.mockRedis.set.mockRejectedValueOnce(new Error('redis down'));

      const service = new AuthentikServiceUtiles();
      const result = await service.getTokensForUser('pk-42', '+6281234567');

      expect(result.accessToken).toBe('access-tok');
      expect(hoisted.mockRedis.del).not.toHaveBeenCalled();
    });

    it('ignores a failure while releasing the lock (best-effort)', async () => {
      hoisted.mockRedis.set.mockResolvedValueOnce('OK');
      hoisted.mockRedis.get.mockRejectedValueOnce(new Error('redis down'));

      const service = new AuthentikServiceUtiles();
      await expect(service.getTokensForUser('pk-42', '+6281234567')).resolves.toBeDefined();
    });
  });
});
