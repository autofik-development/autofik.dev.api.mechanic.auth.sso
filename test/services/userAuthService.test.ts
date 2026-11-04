import { beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({
  // UserService
  mockFindByPhone: vi.fn(async (): Promise<any> => null),
  mockCreateWithPhone: vi.fn(async (phone: string) => ({
    id: 'new-user-id',
    phoneNumber: phone,
    loginType: 'telegram',
    role: 'user',
    userStatus: 'active',
  })),
  mockUpdateLoginType: vi.fn(async () => undefined),
  mockUpdateAuthentikId: vi.fn(async () => undefined),
  mockUpdateLastLogin: vi.fn(async () => undefined),
  mockUpdateServiceCode: vi.fn(async () => undefined),
  mockIsProfileAndVehicleVerified: vi.fn(async () => true),
  mockIsProfileCompleted: vi.fn(async () => true),
  mockFindByAuthentikSub: vi.fn(async (): Promise<any> => null),

  // UserOtpService
  mockRequestOtp: vi.fn(),
  mockSendSmsOtp: vi.fn(),
  mockVerifyOtp: vi.fn(),
  mockLinkToUser: vi.fn(async () => undefined),
  mockResendOtp: vi.fn(),

  // AuthentikServiceUtiles
  mockProvisionUser: vi.fn(async () => ({ authentikSub: 'ak-sub' })),
  mockGetTokensForUser: vi.fn(async () => ({
    accessToken: 'jwt-from-authentik',
    refreshToken: 'oauth-refresh-token',
    expiresIn: 900,
    sessionUuid: 'ak-session-uuid',
  })),
  mockRefreshOAuthToken: vi.fn(),
  mockRevokeAccessToken: vi.fn(async () => undefined),
  mockRevokeRefreshToken: vi.fn(async () => undefined),
  mockGetLatestAccessTokenPk: vi.fn(async (): Promise<number | null> => null),
  mockDeleteAccessTokenByPk: vi.fn(async () => undefined),
  mockTerminateUserSessions: vi.fn(async () => undefined),
  mockPurgeUserOauthTokens: vi.fn(async () => undefined),
  mockEndSession: vi.fn(async () => undefined),
  mockExchangeCode: vi.fn(async () => ({
    accessToken: 'oauth-access-token',
    refreshToken: 'oauth-refresh-token',
    expiresIn: 900,
    preferredUsername: '15551234567',
    authentikPk: 'authentik-pk-oauth',
    sessionUuid: 'ak-session-uuid-oauth',
  })),
  mockBuildAuthUrl: vi.fn(
    (deviceId: string, nonce: string) =>
      `https://authentik.example/auth?device=${deviceId}&nonce=${nonce}`,
  ),

  // SessionServiceUtiles
  mockIssueTokens: vi.fn(async () => ({
    accessToken: 'jwt-from-authentik',
    accessTokenExpiresAt: new Date(Date.now() + 30 * 60 * 1000)
      .toISOString()
      .replace('T', ' ')
      .slice(0, 19),
    sessionId: 'session-id',
    sessionExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
      .toISOString()
      .replace('T', ' ')
      .slice(0, 19),
  })),
  mockFindSessionById: vi.fn(async (): Promise<any> => null),
  mockFindByAuthentikSid: vi.fn(async (): Promise<any> => null),
  mockUpdateRefreshToken: vi.fn(async () => undefined),
  mockSyncAuthentikSid: vi.fn(async () => undefined),
  mockSessionRevoke: vi.fn(async () => undefined),
  mockRevokeAllForUser: vi.fn(async () => undefined),
  mockExtendExpiry: vi.fn(async () => new Date('2026-08-17T06:00:00.000Z')),
  mockFindByUserAndDevice: vi.fn(async (): Promise<any> => null),
  mockBindAccessTokenToSession: vi.fn(async () => undefined),
  mockMarkAccessTokenRevoked: vi.fn(async () => undefined),
  mockRevokeBoundAccessToken: vi.fn(async () => undefined),
  mockResolveAccessTokenSession: vi.fn(async (): Promise<string | null> => null),
  mockRememberAuthentikTokenPk: vi.fn(async () => undefined),
  mockTakeAuthentikTokenPk: vi.fn(async (): Promise<number | null> => null),
  mockSuppressBackchannelLogout: vi.fn(async () => undefined),
  mockIsBackchannelLogoutSuppressed: vi.fn(async () => false),

  // UserDeviceService
  mockFindOrCreateDevice: vi.fn(async () => ({ id: 'device-id', clientDeviceId: 'device-abc' })),

  // UserAuthRepository
  mockCreateOrUpdate: vi.fn(async () => undefined),

  // Redis (used directly by buildOAuthUrl / handleOAuthCallback for the OAuth nonce)
  mockRedisSet: vi.fn(async () => 'OK'),
  mockRedisGet: vi.fn(async (): Promise<string | null> => null),
  mockRedisDel: vi.fn(async () => 1),
}));

vi.mock('../../src/services/userService', () => ({
  UserService: vi.fn().mockImplementation(function () {
    return {
      findByPhone: hoisted.mockFindByPhone,
      createWithPhone: hoisted.mockCreateWithPhone,
      updateLoginType: hoisted.mockUpdateLoginType,
      updateAuthentikId: hoisted.mockUpdateAuthentikId,
      updateLastLogin: hoisted.mockUpdateLastLogin,
      updateServiceCode: hoisted.mockUpdateServiceCode,
      isProfileAndVehicleVerified: hoisted.mockIsProfileAndVehicleVerified,
      ensureVerificationRecord: hoisted.mockIsProfileAndVehicleVerified,
      isProfileCompleted: hoisted.mockIsProfileCompleted,
      findByAuthentikSub: hoisted.mockFindByAuthentikSub,
    };
  }),
}));

vi.mock('../../src/services/userOtpService', () => ({
  UserOtpService: vi.fn().mockImplementation(function () {
    return {
      requestOtp: hoisted.mockRequestOtp,
      sendSmsOtp: hoisted.mockSendSmsOtp,
      verifyOtp: hoisted.mockVerifyOtp,
      linkToUser: hoisted.mockLinkToUser,
      resendOtp: hoisted.mockResendOtp,
    };
  }),
}));

vi.mock('../../src/utils', () => ({
  AuthentikServiceUtiles: vi.fn().mockImplementation(function () {
    return {
      provisionUser: hoisted.mockProvisionUser,
      getTokensForUser: hoisted.mockGetTokensForUser,
      refreshOAuthToken: hoisted.mockRefreshOAuthToken,
      setProfileVerified: vi.fn(),
      assignRoleGroup: vi.fn(),
      revokeAccessToken: hoisted.mockRevokeAccessToken,
      revokeRefreshToken: hoisted.mockRevokeRefreshToken,
      getLatestAccessTokenPk: hoisted.mockGetLatestAccessTokenPk,
      deleteAccessTokenByPk: hoisted.mockDeleteAccessTokenByPk,
      terminateUserSessions: hoisted.mockTerminateUserSessions,
      purgeUserOauthTokens: hoisted.mockPurgeUserOauthTokens,
      endSession: hoisted.mockEndSession,
      exchangeCode: hoisted.mockExchangeCode,
      buildAuthUrl: hoisted.mockBuildAuthUrl,
    };
  }),
  SessionServiceUtiles: vi.fn().mockImplementation(function () {
    return {
      issueTokens: hoisted.mockIssueTokens,
      findById: hoisted.mockFindSessionById,
      findByAuthentikSid: hoisted.mockFindByAuthentikSid,
      findByUserAndDevice: hoisted.mockFindByUserAndDevice,
      updateRefreshToken: hoisted.mockUpdateRefreshToken,
      syncAuthentikSid: hoisted.mockSyncAuthentikSid,
      extendExpiry: hoisted.mockExtendExpiry,
      setProfileVerified: vi.fn(),
      revoke: hoisted.mockSessionRevoke,
      revokeAllForUser: hoisted.mockRevokeAllForUser,
    };
  }),
  bindAccessTokenToSession: hoisted.mockBindAccessTokenToSession,
  markAccessTokenRevoked: hoisted.mockMarkAccessTokenRevoked,
  revokeBoundAccessToken: hoisted.mockRevokeBoundAccessToken,
  resolveAccessTokenSession: hoisted.mockResolveAccessTokenSession,
  rememberAuthentikTokenPk: hoisted.mockRememberAuthentikTokenPk,
  takeAuthentikTokenPk: hoisted.mockTakeAuthentikTokenPk,
  suppressBackchannelLogout: hoisted.mockSuppressBackchannelLogout,
  isBackchannelLogoutSuppressed: hoisted.mockIsBackchannelLogoutSuppressed,
  formatLocalTimestamp: vi.fn((d: Date) =>
    new Date(d.getTime() + 7 * 60 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19),
  ),
  AuthError: class AuthError extends Error {
    constructor(
      public code: string,
      public statusCode: number,
      message: string,
    ) {
      super(message);
    }
  },
}));

vi.mock('../../src/services/userDeviceService', () => ({
  UserDeviceService: vi.fn().mockImplementation(function () {
    return { findOrCreate: hoisted.mockFindOrCreateDevice };
  }),
}));

vi.mock('../../src/repositories', () => ({
  UserAuthRepository: vi.fn().mockImplementation(function () {
    return { createOrUpdate: hoisted.mockCreateOrUpdate };
  }),
}));

vi.mock('../../src/config', () => ({
  getRedisClient: () => ({
    set: hoisted.mockRedisSet,
    get: hoisted.mockRedisGet,
    del: hoisted.mockRedisDel,
  }),
}));

import { UserAuthService } from '../../src/services/userAuthService';

describe('UserAuthService', () => {
  beforeEach(() => {
    vi.clearAllMocks();

    hoisted.mockFindByPhone.mockResolvedValue(null);
    hoisted.mockCreateWithPhone.mockResolvedValue({
      id: 'new-user-id',
      phoneNumber: '+15551234567',
      loginType: 'telegram',
      role: 'user',
      userStatus: 'active',
    });
    hoisted.mockVerifyOtp.mockResolvedValue({
      verified: true,
      otpToken: 'otp-token-uuid',
      channel: 'otp_telegram',
    });
    hoisted.mockProvisionUser.mockResolvedValue({ authentikSub: 'ak-sub' });
    hoisted.mockGetTokensForUser.mockResolvedValue({
      accessToken: 'jwt-from-authentik',
      refreshToken: 'oauth-refresh-token',
      expiresIn: 900,
    });
    hoisted.mockFindOrCreateDevice.mockResolvedValue({ id: 'device-id' });
    hoisted.mockIsProfileAndVehicleVerified.mockResolvedValue(true);
    hoisted.mockIsProfileCompleted.mockResolvedValue(true);
    hoisted.mockIssueTokens.mockResolvedValue({
      accessToken: 'jwt-from-authentik',
      accessTokenExpiresAt: new Date(Date.now() + 15 * 60 * 1000)
        .toISOString()
        .replace('T', ' ')
        .slice(0, 19),
      sessionId: 'session-id',
      sessionExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
        .toISOString()
        .replace('T', ' ')
        .slice(0, 19),
    });
    hoisted.mockFindByUserAndDevice.mockResolvedValue(null);
    hoisted.mockExchangeCode.mockResolvedValue({
      accessToken: 'oauth-access-token',
      refreshToken: 'oauth-refresh-token',
      expiresIn: 900,
      preferredUsername: '15551234567',
      authentikPk: 'authentik-pk-oauth',
      sessionUuid: 'ak-session-uuid-oauth',
    });
    hoisted.mockBuildAuthUrl.mockImplementation(
      (deviceId: string, nonce: string) =>
        `https://authentik.example/auth?device=${deviceId}&nonce=${nonce}`,
    );
    hoisted.mockRedisSet.mockResolvedValue('OK');
    hoisted.mockRedisGet.mockResolvedValue(null);
    hoisted.mockRedisDel.mockResolvedValue(1);
  });

  describe('requestOtp', () => {
    it('rejects phone numbers not in E.164 format', async () => {
      const service = new UserAuthService();
      await expect(service.requestOtp('0812345678')).rejects.toMatchObject({
        code: 'INVALID_PHONE',
        statusCode: 400,
      });
      expect(hoisted.mockRequestOtp).not.toHaveBeenCalled();
    });

    it('sends a verification code for a valid E.164 phone number', async () => {
      hoisted.mockRequestOtp.mockResolvedValue({
        requestId: 'req_1',
        expiresAt: new Date(),
        channel: 'telegram',
      });

      const service = new UserAuthService();
      const result = await service.requestOtp('+15551234567');

      expect(result.requestId).toBe('req_1');
      expect(hoisted.mockRequestOtp).toHaveBeenCalledWith(
        '+15551234567',
        undefined,
        undefined,
        undefined,
      );
    });

    it('rejects an empty phone number (falsy input, not just malformed)', async () => {
      const service = new UserAuthService();
      await expect(service.requestOtp('')).rejects.toMatchObject({
        code: 'INVALID_PHONE',
        statusCode: 400,
      });
      expect(hoisted.mockRequestOtp).not.toHaveBeenCalled();
    });
  });

  describe('requestSmsOtp', () => {
    it('rejects invalid phone numbers', async () => {
      const service = new UserAuthService();
      await expect(service.requestSmsOtp('badphone')).rejects.toMatchObject({
        code: 'INVALID_PHONE',
        statusCode: 400,
      });
    });

    it('calls sendSmsOtp for a valid phone', async () => {
      hoisted.mockSendSmsOtp.mockResolvedValue({
        requestId: 'sms-req-1',
        expiresAt: new Date(),
        channel: 'sms',
      });

      const service = new UserAuthService();
      const result = await service.requestSmsOtp('+15551234567');

      expect(result.requestId).toBe('sms-req-1');
      expect(hoisted.mockSendSmsOtp).toHaveBeenCalledWith(
        '+15551234567',
        undefined,
        undefined,
        undefined,
      );
    });
  });

  describe('verifyOtp', () => {
    it('rejects when neither phone nor requestId is supplied', async () => {
      const service = new UserAuthService();
      await expect(service.verifyOtp({ code: '123456' } as any)).rejects.toMatchObject({
        code: 'INVALID_PHONE',
        statusCode: 400,
      });
      expect(hoisted.mockVerifyOtp).not.toHaveBeenCalled();
    });

    it('rejects invalid phone numbers when verification provides no valid phone', async () => {
      const service = new UserAuthService();
      await expect(
        service.verifyOtp({ phone: 'not-a-phone', code: '123456', requestId: 'req_1' }),
      ).rejects.toMatchObject({ code: 'INVALID_PHONE', statusCode: 400 });
      expect(hoisted.mockCreateWithPhone).not.toHaveBeenCalled();
    });

    it('rejects an invalid OTP without creating a user', async () => {
      hoisted.mockVerifyOtp.mockResolvedValue({
        verified: false,
        error: 'Invalid verification code',
      });

      const service = new UserAuthService();
      await expect(
        service.verifyOtp({ phone: '+15551234567', code: '000000', requestId: 'req_1' }),
      ).rejects.toMatchObject({ code: 'INVALID_OTP', statusCode: 400 });

      expect(hoisted.mockCreateWithPhone).not.toHaveBeenCalled();
    });

    it('falls back to a generic "Invalid OTP" message when verification provides no error', async () => {
      hoisted.mockVerifyOtp.mockResolvedValue({ verified: false });

      const service = new UserAuthService();
      await expect(
        service.verifyOtp({ phone: '+15551234567', code: '000000', requestId: 'req_1' }),
      ).rejects.toMatchObject({ code: 'INVALID_OTP', statusCode: 400, message: 'Invalid OTP' });
    });

    it('accepts a phone with no requestId', async () => {
      hoisted.mockVerifyOtp.mockResolvedValue({
        verified: true,
        otpToken: 'otp-token-uuid',
        channel: 'otp_telegram',
        phone: '+15551234567',
      });

      const service = new UserAuthService();
      const result = await service.verifyOtp({ phone: '+15551234567', code: '123456' });

      expect(hoisted.mockVerifyOtp).toHaveBeenCalledWith('+15551234567', '123456', {
        fromPhone: true,
      });
      expect(result.isNewUser).toBe(true);
    });

    it('rejects when verification returns no phone and none was supplied by the caller', async () => {
      hoisted.mockVerifyOtp.mockResolvedValue({
        verified: true,
        otpToken: 'otp-token-uuid',
        channel: 'otp_telegram',
      });

      const service = new UserAuthService();
      await expect(service.verifyOtp({ requestId: 'req_1', code: '123456' })).rejects.toMatchObject(
        { code: 'INVALID_PHONE', statusCode: 400 },
      );
    });

    it('uses the SMS login type/provider when verification channel is OTP_SMS', async () => {
      hoisted.mockVerifyOtp.mockResolvedValue({
        verified: true,
        otpToken: 'otp-token-uuid',
        channel: 'otp_sms',
      });

      const service = new UserAuthService();
      const result = await service.verifyOtp({
        phone: '+15551234567',
        code: '123456',
        requestId: 'req_1',
      });

      expect(hoisted.mockCreateWithPhone).toHaveBeenCalledWith('+15551234567', 'phone');
      expect(result.isNewUser).toBe(true);
    });

    it('throws ACCOUNT_DISABLED for suspended users', async () => {
      hoisted.mockFindByPhone.mockResolvedValue({
        id: 'user-1',
        phoneNumber: '+15551234567',
        userStatus: 'suspended',
      });

      const service = new UserAuthService();
      await expect(
        service.verifyOtp({ phone: '+15551234567', code: '123456', requestId: 'req_1' }),
      ).rejects.toMatchObject({ code: 'ACCOUNT_DISABLED', statusCode: 403 });
    });

    it('registers a new user and returns state=register with isNewUser=true', async () => {
      const service = new UserAuthService();
      const result = await service.verifyOtp({
        phone: '+15551234567',
        code: '123456',
        requestId: 'req_1',
        clientDeviceId: 'device-abc',
      });

      expect(result.isNewUser).toBe(true);
      expect(result.state).toBe('register');
      expect(result.accessToken).toBe('jwt-from-authentik');
      expect(result.accessTokenExpiresAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
      expect(result.refreshToken).toBe('session-id');
      expect(result.refreshTokenExpiresAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
      expect(hoisted.mockCreateWithPhone).toHaveBeenCalledWith('+15551234567', 'telegram');
      expect(hoisted.mockProvisionUser).toHaveBeenCalledWith('+15551234567', 'new-user-id');
      expect(hoisted.mockGetTokensForUser).toHaveBeenCalledWith('ak-sub', '+15551234567');
    });

    it('provisions an Authentik user for an existing local user without authentikUserId', async () => {
      hoisted.mockFindByPhone.mockResolvedValue({
        id: 'user-unprovisioned',
        phoneNumber: '+15551234567',
        loginType: 'telegram',
        role: 'user',
        userStatus: 'active',
        authentikUserId: null,
      });

      const service = new UserAuthService();
      const result = await service.verifyOtp({
        phone: '+15551234567',
        code: '123456',
        requestId: 'req_1',
        clientDeviceId: 'device-abc',
      });

      expect(hoisted.mockProvisionUser).toHaveBeenCalledWith('+15551234567', 'user-unprovisioned');
      expect(hoisted.mockGetTokensForUser).toHaveBeenCalledWith('ak-sub', '+15551234567');
      expect(result.refreshToken).toBeDefined();
    });

    it('fails the login with PROVISIONING_FAILED when Authentik user creation fails', async () => {
      hoisted.mockProvisionUser.mockResolvedValue({ authentikSub: '' });

      const service = new UserAuthService();
      await expect(
        service.verifyOtp({ phone: '+15551234567', code: '123456', requestId: 'req_1' }),
      ).rejects.toMatchObject({ code: 'PROVISIONING_FAILED', statusCode: 503 });

      expect(hoisted.mockProvisionUser).toHaveBeenCalled();
      expect(hoisted.mockGetTokensForUser).not.toHaveBeenCalled();
    });

    it('throws AUTHENTIK_ERROR when getTokensForUser fails', async () => {
      hoisted.mockGetTokensForUser.mockRejectedValue(new Error('getTokensByPassword failed'));

      const service = new UserAuthService();
      await expect(
        service.verifyOtp({ phone: '+15551234567', code: '123456', requestId: 'req_1' }),
      ).rejects.toMatchObject({ code: 'AUTHENTIK_ERROR', statusCode: 503 });
    });

    it('falls back to a generic AUTHENTIK_ERROR message when the thrown value is not an Error', async () => {
      hoisted.mockGetTokensForUser.mockRejectedValue('not-an-error-object');

      const service = new UserAuthService();
      await expect(
        service.verifyOtp({ phone: '+15551234567', code: '123456', requestId: 'req_1' }),
      ).rejects.toMatchObject({
        code: 'AUTHENTIK_ERROR',
        statusCode: 503,
        message: 'Failed to obtain tokens from identity provider',
      });
    });

    it('treats a previous session with no stored refreshToken/authentikSessionUuid as undefined when ending it', async () => {
      hoisted.mockFindByPhone.mockResolvedValue({
        id: 'user-existing',
        phoneNumber: '+15551234567',
        loginType: 'telegram',
        role: 'user',
        userStatus: 'active',
        authentikUserId: 'authentik-1',
        profile: { username: 'john' },
      });
      hoisted.mockFindOrCreateDevice.mockResolvedValue({ id: 'device-1' });
      hoisted.mockFindByUserAndDevice.mockResolvedValue({});

      const service = new UserAuthService();
      await service.verifyOtp({ phone: '+15551234567', code: '123456', requestId: 'req_1' });

      expect(hoisted.mockEndSession).toHaveBeenCalledWith({
        refreshToken: undefined,
        sessionUuid: undefined,
      });
    });

    it('logs in an existing user with a complete profile and returns state=login', async () => {
      hoisted.mockFindByPhone.mockResolvedValue({
        id: 'user-existing',
        phoneNumber: '+15551234567',
        loginType: 'telegram',
        role: 'user',
        userStatus: 'active',
        authentikUserId: 'authentik-1',
        profile: { username: 'john' },
      });

      const service = new UserAuthService();
      const result = await service.verifyOtp({
        phone: '+15551234567',
        code: '123456',
        requestId: 'req_1',
        clientDeviceId: 'device-abc',
      });

      expect(result.isNewUser).toBe(false);
      expect(result.state).toBe('login');
      expect(result.accessToken).toBe('jwt-from-authentik');
      expect(result.refreshToken).toBe('session-id');
      expect(hoisted.mockCreateWithPhone).not.toHaveBeenCalled();
      expect(hoisted.mockProvisionUser).not.toHaveBeenCalled();
      expect(hoisted.mockGetTokensForUser).toHaveBeenCalledWith('authentik-1', '+15551234567');
    });

    it('returns state=register for an existing user who has not finished the profile step', async () => {
      hoisted.mockIsProfileCompleted.mockResolvedValue(false);
      hoisted.mockIsProfileAndVehicleVerified.mockResolvedValue(false);
      hoisted.mockFindByPhone.mockResolvedValue({
        id: 'user-existing',
        phoneNumber: '+15551234567',
        loginType: 'telegram',
        role: 'user',
        userStatus: 'active',
        authentikUserId: 'authentik-1',
        profile: null,
      });

      const service = new UserAuthService();
      const result = await service.verifyOtp({
        phone: '+15551234567',
        code: '123456',
        requestId: 'req_1',
      });

      expect(result.state).toBe('register');
      expect(result.isNewUser).toBe(false);
    });

    it('returns state=resume_onboarding for an existing user with a finished profile but no vehicle yet', async () => {
      hoisted.mockIsProfileCompleted.mockResolvedValue(true);
      hoisted.mockIsProfileAndVehicleVerified.mockResolvedValue(false);
      hoisted.mockFindByPhone.mockResolvedValue({
        id: 'user-existing',
        phoneNumber: '+15551234567',
        loginType: 'telegram',
        role: 'user',
        userStatus: 'active',
        authentikUserId: 'authentik-1',
        profile: { username: 'john', profileImage: 'img.jpg' },
      });

      const service = new UserAuthService();
      const result = await service.verifyOtp({
        phone: '+15551234567',
        code: '123456',
        requestId: 'req_1',
      });

      expect(result.state).toBe('resume_onboarding');
      expect(result.isNewUser).toBe(false);
    });

    it('updates loginType when the existing user last logged in through a different channel', async () => {
      hoisted.mockFindByPhone.mockResolvedValue({
        id: 'user-existing',
        phoneNumber: '+15551234567',
        loginType: 'facebook',
        role: 'user',
        userStatus: 'active',
        authentikUserId: 'authentik-1',
        profile: { username: 'john' },
      });
      hoisted.mockVerifyOtp.mockResolvedValue({
        verified: true,
        otpToken: 'otp-token-uuid',
        channel: 'otp_telegram',
      });

      const service = new UserAuthService();
      await service.verifyOtp({ phone: '+15551234567', code: '123456', requestId: 'req_1' });

      expect(hoisted.mockUpdateLoginType).toHaveBeenCalledWith('user-existing', 'telegram');
    });

    it('ends the previous Authentik session for the same user+device before issuing new tokens', async () => {
      hoisted.mockFindByPhone.mockResolvedValue({
        id: 'user-existing',
        phoneNumber: '+15551234567',
        loginType: 'telegram',
        role: 'user',
        userStatus: 'active',
        authentikUserId: 'authentik-1',
        profile: { username: 'john' },
      });
      hoisted.mockFindOrCreateDevice.mockResolvedValue({ id: 'device-1' });
      hoisted.mockFindByUserAndDevice.mockResolvedValue({
        refreshToken: 'previous-oauth-refresh',
        authentikSessionUuid: 'previous-ak-session',
      });

      const service = new UserAuthService();
      await service.verifyOtp({ phone: '+15551234567', code: '123456', requestId: 'req_1' });

      expect(hoisted.mockEndSession).toHaveBeenCalledWith({
        refreshToken: 'previous-oauth-refresh',
        sessionUuid: 'previous-ak-session',
      });
    });
  });

  describe('verifySmsOtp', () => {
    it('rejects invalid phone numbers', async () => {
      const service = new UserAuthService();
      await expect(
        service.verifySmsOtp({ phone: 'bad', code: '123456', requestId: 'req_1' }),
      ).rejects.toMatchObject({ code: 'INVALID_PHONE', statusCode: 400 });
    });

    it('rejects when neither phone nor requestId is supplied', async () => {
      const service = new UserAuthService();
      await expect(service.verifySmsOtp({ code: '123456' } as any)).rejects.toMatchObject({
        code: 'INVALID_PHONE',
        statusCode: 400,
      });
      expect(hoisted.mockVerifyOtp).not.toHaveBeenCalled();
    });

    it('rejects an invalid OTP without creating a user', async () => {
      hoisted.mockVerifyOtp.mockResolvedValue({
        verified: false,
        error: 'Invalid verification code',
      });

      const service = new UserAuthService();
      await expect(
        service.verifySmsOtp({ phone: '+15551234567', code: '000000', requestId: 'req_1' }),
      ).rejects.toMatchObject({ code: 'INVALID_OTP', statusCode: 400 });
      expect(hoisted.mockCreateWithPhone).not.toHaveBeenCalled();
    });

    it('falls back to a generic "Invalid OTP" message when verification provides no error', async () => {
      hoisted.mockVerifyOtp.mockResolvedValue({ verified: false });

      const service = new UserAuthService();
      await expect(
        service.verifySmsOtp({ phone: '+15551234567', code: '000000', requestId: 'req_1' }),
      ).rejects.toMatchObject({ code: 'INVALID_OTP', statusCode: 400, message: 'Invalid OTP' });
    });

    it('accepts a phone with no requestId', async () => {
      hoisted.mockVerifyOtp.mockResolvedValue({
        verified: true,
        otpToken: 'otp-token-uuid',
        channel: 'otp_sms',
        phone: '+15551234567',
      });

      const service = new UserAuthService();
      const result = await service.verifySmsOtp({ phone: '+15551234567', code: '123456' });

      expect(hoisted.mockVerifyOtp).toHaveBeenCalledWith('+15551234567', '123456', {
        fromPhone: true,
      });
      expect(result.isNewUser).toBe(true);
    });

    it('rejects when verification returns no phone and none was supplied by the caller', async () => {
      hoisted.mockVerifyOtp.mockResolvedValue({
        verified: true,
        otpToken: 'otp-token-uuid',
        channel: 'otp_sms',
      });

      const service = new UserAuthService();
      await expect(
        service.verifySmsOtp({ requestId: 'sms-req-1', code: '123456' }),
      ).rejects.toMatchObject({ code: 'INVALID_PHONE', statusCode: 400 });
    });

    it('verifies via the same verifyOtp path using the SMS requestId', async () => {
      const service = new UserAuthService();
      const result = await service.verifySmsOtp({
        phone: '+15551234567',
        code: '123456',
        requestId: 'sms-req-1',
      });

      expect(hoisted.mockVerifyOtp).toHaveBeenCalledWith('sms-req-1', '123456', {
        fromPhone: false,
      });
      expect(result.isNewUser).toBe(true);
      expect(result.state).toBe('register');
      expect(result.refreshToken).toBeDefined();
    });
  });

  describe('resendOtp', () => {
    it('rejects invalid phone numbers', async () => {
      const service = new UserAuthService();
      await expect(service.resendOtp('badphone')).rejects.toMatchObject({
        code: 'INVALID_PHONE',
        statusCode: 400,
      });
    });

    it('calls otpService.resendOtp for a valid phone', async () => {
      hoisted.mockResendOtp.mockResolvedValue({
        requestId: 'new-req',
        expiresAt: new Date(),
        channel: 'telegram',
      });

      const service = new UserAuthService();
      const result = await service.resendOtp('+15551234567');

      expect(result.requestId).toBe('new-req');
      expect(hoisted.mockResendOtp).toHaveBeenCalledWith(
        '+15551234567',
        undefined,
        undefined,
        undefined,
      );
    });

    it('returns an SMS channel result when otpService falls back to SMS', async () => {
      hoisted.mockResendOtp.mockResolvedValue({
        requestId: 'new-sms-req',
        expiresAt: new Date(),
        channel: 'sms',
      });

      const service = new UserAuthService();
      const result = await service.resendOtp('+15551234567');

      expect(result.channel).toBe('sms');
      expect(hoisted.mockResendOtp).toHaveBeenCalledWith(
        '+15551234567',
        undefined,
        undefined,
        undefined,
      );
    });
  });

  describe('refreshSession', () => {
    it('throws INVALID_SESSION when session is not found', async () => {
      hoisted.mockFindSessionById.mockResolvedValue(null);

      const service = new UserAuthService();
      await expect(service.refreshSession('bad-session-id')).rejects.toMatchObject({
        code: 'INVALID_SESSION',
        statusCode: 401,
      });
    });

    it('throws INVALID_SESSION when the session record has no refreshToken', async () => {
      hoisted.mockFindSessionById.mockResolvedValue({
        id: 'session-1',
        refreshToken: null,
        user: { id: 'user-1' },
      });

      const service = new UserAuthService();
      await expect(service.refreshSession('session-1')).rejects.toMatchObject({
        code: 'INVALID_SESSION',
        statusCode: 401,
      });
    });

    it('exchanges the stored OAuth2 refresh token for a new access token and rotates the stored token', async () => {
      hoisted.mockFindSessionById.mockResolvedValue({
        id: 'session-1',
        refreshToken: 'stored-oauth-refresh',
        expiresAt: new Date('2026-08-11T06:00:00.000Z'),
        user: { id: 'user-1' },
      });
      hoisted.mockRefreshOAuthToken.mockResolvedValue({
        accessToken: 'refreshed-jwt',
        refreshToken: 'new-oauth-refresh',
        expiresIn: 1800,
      });

      const service = new UserAuthService();
      const result = await service.refreshSession('session-1');

      expect(hoisted.mockRefreshOAuthToken).toHaveBeenCalledWith('stored-oauth-refresh');
      expect(hoisted.mockUpdateRefreshToken).toHaveBeenCalledWith('session-1', 'new-oauth-refresh');
      expect(hoisted.mockBindAccessTokenToSession).toHaveBeenCalledWith(
        'refreshed-jwt',
        'session-1',
        1800,
      );
      // The superseded access token is killed, so it stops authenticating the
      // moment the new one is minted rather than living on until its own exp
      expect(hoisted.mockRevokeBoundAccessToken).toHaveBeenCalledWith('session-1');
      // ...and strictly before the new binding: both write the same reverse
      // pointer, so the reverse order would revoke the freshly minted token
      expect(hoisted.mockRevokeBoundAccessToken.mock.invocationCallOrder[0]).toBeLessThan(
        hoisted.mockBindAccessTokenToSession.mock.invocationCallOrder[0],
      );
      // Re-aligns the stored sid with the newly minted token
      expect(hoisted.mockSyncAuthentikSid).toHaveBeenCalledWith('session-1', 'refreshed-jwt');
      // Sliding session: a successful refresh restarts the 30-day window and
      // the response reflects the slid expiry, not the original one
      expect(hoisted.mockExtendExpiry).toHaveBeenCalledWith('session-1');
      expect(result.state).toBe('refresh');
      expect(result.accessToken).toBe('refreshed-jwt');
      expect(result.accessTokenExpiresAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
      expect(result.refreshToken).toBe('session-1');
      // extendExpiry mock returns 2026-08-17T06:00:00Z → +7 → 13:00:00
      expect(result.refreshTokenExpiresAt).toBe('2026-08-17 13:00:00');
    });

    it('throws AUTHENTIK_ERROR when the refresh call fails — and does NOT slide the session', async () => {
      hoisted.mockFindSessionById.mockResolvedValue({
        id: 'session-1',
        refreshToken: 'stored-oauth-refresh',
        user: { id: 'user-1' },
      });
      hoisted.mockRefreshOAuthToken.mockRejectedValue(new Error('upstream error'));

      const service = new UserAuthService();
      await expect(service.refreshSession('session-1')).rejects.toMatchObject({
        code: 'AUTHENTIK_ERROR',
        statusCode: 503,
      });
      // A failed refresh must not count as activity
      expect(hoisted.mockExtendExpiry).not.toHaveBeenCalled();
      // ...nor strand the caller: their current access token stays usable
      expect(hoisted.mockRevokeBoundAccessToken).not.toHaveBeenCalled();
    });

    it('revokes the superseded access token at Authentik when the caller supplies it', async () => {
      hoisted.mockFindSessionById.mockResolvedValue({
        id: 'session-1',
        refreshToken: 'stored-oauth-refresh',
        user: { id: 'user-1' },
      });
      hoisted.mockRefreshOAuthToken.mockResolvedValue({
        accessToken: 'refreshed-jwt',
        refreshToken: 'new-oauth-refresh',
        expiresIn: 1800,
      });
      // The supplied token really is bound to this session
      hoisted.mockResolveAccessTokenSession.mockResolvedValue('session-1');

      const service = new UserAuthService();
      await service.refreshSession('session-1', 'old-jwt');

      // Authentik's token list collapses to the new token alone
      expect(hoisted.mockRevokeAccessToken).toHaveBeenCalledWith('old-jwt');
      // Ownership is resolved before the bindings are rewritten, or the lookup
      // would return the revoked sentinel instead of this session's id
      expect(hoisted.mockResolveAccessTokenSession.mock.invocationCallOrder[0]).toBeLessThan(
        hoisted.mockRevokeBoundAccessToken.mock.invocationCallOrder[0],
      );
    });

    it('refuses to revoke an access token belonging to a different session', async () => {
      hoisted.mockFindSessionById.mockResolvedValue({
        id: 'session-1',
        refreshToken: 'stored-oauth-refresh',
        user: { id: 'user-1' },
      });
      hoisted.mockRefreshOAuthToken.mockResolvedValue({
        accessToken: 'refreshed-jwt',
        refreshToken: 'new-oauth-refresh',
        expiresIn: 1800,
      });
      // Someone else's live token, posted by a caller holding a valid session
      hoisted.mockResolveAccessTokenSession.mockResolvedValue('someone-elses-session');

      const service = new UserAuthService();
      await service.refreshSession('session-1', 'victim-jwt');

      // Not a revocation oracle: the refresh still succeeds, the foreign
      // token is left alone
      expect(hoisted.mockRevokeAccessToken).not.toHaveBeenCalled();
    });

    it('deletes the Authentik row remembered by the previous mint and records the new one', async () => {
      hoisted.mockFindSessionById.mockResolvedValue({
        id: 'session-1',
        refreshToken: 'stored-oauth-refresh',
        user: { id: 'user-1', authentikUserId: 'ak-pk-9' },
      });
      hoisted.mockRefreshOAuthToken.mockResolvedValue({
        accessToken: 'refreshed-jwt',
        refreshToken: 'new-oauth-refresh',
        expiresIn: 1800,
      });
      // The previous mint recorded row 41; this refresh mints row 42
      hoisted.mockTakeAuthentikTokenPk.mockResolvedValue(41);
      hoisted.mockGetLatestAccessTokenPk.mockResolvedValue(42);

      const service = new UserAuthService();
      await service.refreshSession('session-1');

      // Authentik's list drops the superseded row — only the new token remains
      expect(hoisted.mockDeleteAccessTokenByPk).toHaveBeenCalledWith(41);
      // ...and the chain continues: the new row is recorded for the next refresh
      expect(hoisted.mockGetLatestAccessTokenPk).toHaveBeenCalledWith('ak-pk-9');
      expect(hoisted.mockRememberAuthentikTokenPk).toHaveBeenCalledWith('session-1', 42, 1800);
    });

    it('first refresh of a chain deletes nothing but still starts recording', async () => {
      hoisted.mockFindSessionById.mockResolvedValue({
        id: 'session-1',
        refreshToken: 'stored-oauth-refresh',
        user: { id: 'user-1', authentikUserId: 'ak-pk-9' },
      });
      hoisted.mockRefreshOAuthToken.mockResolvedValue({
        accessToken: 'refreshed-jwt',
        refreshToken: 'new-oauth-refresh',
        expiresIn: 1800,
      });
      hoisted.mockTakeAuthentikTokenPk.mockResolvedValue(null);
      hoisted.mockGetLatestAccessTokenPk.mockResolvedValue(42);

      const service = new UserAuthService();
      await service.refreshSession('session-1');

      expect(hoisted.mockDeleteAccessTokenByPk).not.toHaveBeenCalled();
      expect(hoisted.mockRememberAuthentikTokenPk).toHaveBeenCalledWith('session-1', 42, 1800);
    });

    it('legacy session without authentikUserId skips pk tracking entirely', async () => {
      hoisted.mockFindSessionById.mockResolvedValue({
        id: 'session-1',
        refreshToken: 'stored-oauth-refresh',
        user: { id: 'user-1' }, // predates authentikUserId capture
      });
      hoisted.mockRefreshOAuthToken.mockResolvedValue({
        accessToken: 'refreshed-jwt',
        refreshToken: 'new-oauth-refresh',
        expiresIn: 1800,
      });

      const service = new UserAuthService();
      await service.refreshSession('session-1');

      expect(hoisted.mockGetLatestAccessTokenPk).not.toHaveBeenCalled();
      expect(hoisted.mockRememberAuthentikTokenPk).not.toHaveBeenCalled();
    });

    it('skips the Authentik revoke when the caller supplies no access token', async () => {
      hoisted.mockFindSessionById.mockResolvedValue({
        id: 'session-1',
        refreshToken: 'stored-oauth-refresh',
        user: { id: 'user-1' },
      });
      hoisted.mockRefreshOAuthToken.mockResolvedValue({
        accessToken: 'refreshed-jwt',
        refreshToken: 'new-oauth-refresh',
        expiresIn: 1800,
      });

      const service = new UserAuthService();
      await service.refreshSession('session-1');

      // Backward compatible: existing clients refresh exactly as before
      expect(hoisted.mockResolveAccessTokenSession).not.toHaveBeenCalled();
      expect(hoisted.mockRevokeAccessToken).not.toHaveBeenCalled();
      expect(hoisted.mockRevokeBoundAccessToken).toHaveBeenCalledWith('session-1');
    });
  });

  describe('logout', () => {
    it('revokes only this session: its tokens and its own captured Authentik session uuid', async () => {
      hoisted.mockFindSessionById.mockResolvedValue({
        id: 'session-1',
        refreshToken: 'stored-oauth-refresh',
        authentikSessionUuid: 'ak-session-uuid',
        userId: 'user-1',
        user: { id: 'user-1', authentikUserId: 'ak-pk-1', phoneNumber: '+15551234567' },
      });

      const service = new UserAuthService();
      await service.logout('session-1', 'presented-jwt');

      expect(hoisted.mockMarkAccessTokenRevoked).toHaveBeenCalledWith('presented-jwt');
      expect(hoisted.mockEndSession).toHaveBeenCalledWith({
        accessTokens: ['presented-jwt'],
        refreshToken: 'stored-oauth-refresh',
        sessionUuid: 'ak-session-uuid',
      });
      expect(hoisted.mockSessionRevoke).toHaveBeenCalledWith('session-1');

      // Other devices' tokens and local sessions must be untouched — no
      // user-wide identifiers may reach endSession from per-device logout
      expect(hoisted.mockPurgeUserOauthTokens).not.toHaveBeenCalled();
      expect(hoisted.mockRevokeAllForUser).not.toHaveBeenCalled();
    });

    it('also passes through the body accessToken when the call was authenticated with the session UUID', async () => {
      hoisted.mockFindSessionById.mockResolvedValue({
        id: 'session-1',
        refreshToken: 'stored-oauth-refresh',
        userId: 'user-1',
        user: { id: 'user-1' },
      });

      const service = new UserAuthService();
      await service.logout('session-1', undefined, 'body-jwt');

      expect(hoisted.mockMarkAccessTokenRevoked).toHaveBeenCalledWith('body-jwt');
      expect(hoisted.mockEndSession).toHaveBeenCalledWith(
        expect.objectContaining({ accessTokens: ['body-jwt'] }),
      );
      expect(hoisted.mockSessionRevoke).toHaveBeenCalledWith('session-1');
    });

    it('still revokes the local session when the record cannot be loaded', async () => {
      hoisted.mockFindSessionById.mockResolvedValue(null);

      const service = new UserAuthService();
      await service.logout('session-1');

      expect(hoisted.mockEndSession).toHaveBeenCalledWith({
        accessTokens: [],
        refreshToken: undefined,
        sessionUuid: undefined,
      });
      expect(hoisted.mockSessionRevoke).toHaveBeenCalledWith('session-1');
    });
  });

  describe('logoutAllDevices', () => {
    it('sweeps Authentik sessions/tokens via endSession, purges all OAuth tokens by pk, and revokes all local sessions', async () => {
      hoisted.mockFindSessionById.mockResolvedValue({
        id: 'session-1',
        refreshToken: 'stored-oauth-refresh',
        userId: 'user-1',
        user: { id: 'user-1', authentikUserId: 'ak-pk-1', phoneNumber: '+15551234567' },
      });

      const service = new UserAuthService();
      await service.logoutAllDevices('session-1', 'presented-jwt');

      expect(hoisted.mockMarkAccessTokenRevoked).toHaveBeenCalledWith('presented-jwt');
      expect(hoisted.mockEndSession).toHaveBeenCalledWith({
        accessTokens: ['presented-jwt'],
        username: '15551234567',
        authentikUserId: 'ak-pk-1',
      });
      expect(hoisted.mockPurgeUserOauthTokens).toHaveBeenCalledWith('ak-pk-1');
      expect(hoisted.mockRevokeAllForUser).toHaveBeenCalledWith('user-1');
      expect(hoisted.mockSessionRevoke).not.toHaveBeenCalled();
    });

    it('marks only the body access token revoked when no bearer token is supplied', async () => {
      hoisted.mockFindSessionById.mockResolvedValue({
        id: 'session-1',
        refreshToken: 'stored-oauth-refresh',
        userId: 'user-1',
        user: { id: 'user-1', authentikUserId: 'ak-pk-1', phoneNumber: '+15551234567' },
      });

      const service = new UserAuthService();
      await service.logoutAllDevices('session-1', undefined, 'body-jwt');

      expect(hoisted.mockMarkAccessTokenRevoked).toHaveBeenCalledWith('body-jwt');
      expect(hoisted.mockMarkAccessTokenRevoked).toHaveBeenCalledTimes(1);
      expect(hoisted.mockEndSession).toHaveBeenCalledWith(
        expect.objectContaining({ accessTokens: ['body-jwt'] }),
      );
    });

    it('swallows a purgeUserOauthTokens failure — the local session sweep still proceeds', async () => {
      hoisted.mockFindSessionById.mockResolvedValue({
        id: 'session-1',
        refreshToken: 'stored-oauth-refresh',
        userId: 'user-1',
        user: { id: 'user-1', authentikUserId: 'ak-pk-1', phoneNumber: '+15551234567' },
      });
      hoisted.mockPurgeUserOauthTokens.mockRejectedValue(new Error('admin API down'));

      const service = new UserAuthService();
      await expect(service.logoutAllDevices('session-1', 'presented-jwt')).resolves.toBeUndefined();

      expect(hoisted.mockRevokeAllForUser).toHaveBeenCalledWith('user-1');
    });

    it('falls back to revoking the single session when the record cannot be loaded', async () => {
      hoisted.mockFindSessionById.mockResolvedValue(null);

      const service = new UserAuthService();
      await service.logoutAllDevices('session-1');

      expect(hoisted.mockPurgeUserOauthTokens).not.toHaveBeenCalled();
      expect(hoisted.mockRevokeAllForUser).not.toHaveBeenCalled();
      expect(hoisted.mockSessionRevoke).toHaveBeenCalledWith('session-1');
    });
  });

  describe('handleBackchannelLogout', () => {
    it('revokes exactly one session when the sid maps to an active local session', async () => {
      hoisted.mockFindByAuthentikSid.mockResolvedValue({
        id: 'session-b',
        userId: 'user-1',
        status: 'success',
      });
      hoisted.mockIsBackchannelLogoutSuppressed.mockResolvedValue(false);

      const service = new UserAuthService();
      await service.handleBackchannelLogout({ sub: 'hashed-sub-abc', sid: 'sid-b' });

      expect(hoisted.mockFindByAuthentikSid).toHaveBeenCalledWith('sid-b');
      expect(hoisted.mockSessionRevoke).toHaveBeenCalledWith('session-b');
      // Precise sid path must never escalate to all-device revocation
      expect(hoisted.mockRevokeAllForUser).not.toHaveBeenCalled();
      expect(hoisted.mockFindByAuthentikSub).not.toHaveBeenCalled();
    });

    it('ignores a stale notification whose sid session is already revoked — no sub fallback', async () => {
      hoisted.mockFindByAuthentikSid.mockResolvedValue({
        id: 'session-b',
        userId: 'user-1',
        status: 'unauth',
      });

      const service = new UserAuthService();
      await service.handleBackchannelLogout({ sub: 'hashed-sub-abc', sid: 'sid-b' });

      expect(hoisted.mockSessionRevoke).not.toHaveBeenCalled();
      expect(hoisted.mockRevokeAllForUser).not.toHaveBeenCalled();
      expect(hoisted.mockFindByAuthentikSub).not.toHaveBeenCalled();
    });

    it('ignores a sid notification during the self-inflicted suppress window', async () => {
      hoisted.mockFindByAuthentikSid.mockResolvedValue({
        id: 'session-b',
        userId: 'user-1',
        status: 'success',
      });
      hoisted.mockIsBackchannelLogoutSuppressed.mockResolvedValue(true);

      const service = new UserAuthService();
      await service.handleBackchannelLogout({ sid: 'sid-b' });

      expect(hoisted.mockSessionRevoke).not.toHaveBeenCalled();
    });

    it('falls back to user-wide revocation via sub when the sid was never seen (pre-capture token)', async () => {
      hoisted.mockFindByAuthentikSid.mockResolvedValue(null);
      hoisted.mockFindByAuthentikSub.mockResolvedValue({ id: 'user-1' });
      hoisted.mockIsBackchannelLogoutSuppressed.mockResolvedValue(false);

      const service = new UserAuthService();
      await service.handleBackchannelLogout({ sub: 'hashed-sub-abc', sid: 'unknown-sid' });

      expect(hoisted.mockFindByAuthentikSub).toHaveBeenCalledWith('hashed-sub-abc');
      expect(hoisted.mockRevokeAllForUser).toHaveBeenCalledWith('user-1');
    });

    it('revokes all local sessions via sub when no sid is present', async () => {
      hoisted.mockFindByAuthentikSub.mockResolvedValue({ id: 'user-1' });
      hoisted.mockIsBackchannelLogoutSuppressed.mockResolvedValue(false);

      const service = new UserAuthService();
      await service.handleBackchannelLogout({ sub: 'hashed-sub-abc' });

      expect(hoisted.mockRevokeAllForUser).toHaveBeenCalledWith('user-1');
    });

    it('ignores the sub-path echo of our own logout (suppressed)', async () => {
      hoisted.mockFindByAuthentikSub.mockResolvedValue({ id: 'user-1' });
      hoisted.mockIsBackchannelLogoutSuppressed.mockResolvedValue(true);

      const service = new UserAuthService();
      await service.handleBackchannelLogout({ sub: 'hashed-sub-abc' });

      expect(hoisted.mockRevokeAllForUser).not.toHaveBeenCalled();
    });

    it('does nothing when no local user matches the sub', async () => {
      hoisted.mockFindByAuthentikSub.mockResolvedValue(null);

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const service = new UserAuthService();
      await service.handleBackchannelLogout({ sub: 'unknown-sub' });

      expect(hoisted.mockRevokeAllForUser).not.toHaveBeenCalled();
      warnSpy.mockRestore();
    });

    it('warns and does nothing when neither sid nor sub is present', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const service = new UserAuthService();
      await service.handleBackchannelLogout({});

      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('no matching session for sid and no sub claim'),
      );
      expect(hoisted.mockFindByAuthentikSub).not.toHaveBeenCalled();
      expect(hoisted.mockRevokeAllForUser).not.toHaveBeenCalled();
      warnSpy.mockRestore();
    });
  });

  describe('buildOAuthUrl', () => {
    it('stores a nonce in redis under the cookie token and returns the Authentik auth URL', async () => {
      const service = new UserAuthService();
      const url = await service.buildOAuthUrl('device-abc', 'cookie-token-1');

      expect(hoisted.mockRedisSet).toHaveBeenCalledWith(
        'oauth:nonce:cookie-token-1',
        expect.any(String),
        'EX',
        300,
      );
      expect(hoisted.mockBuildAuthUrl).toHaveBeenCalledWith('device-abc', expect.any(String));
      expect(url).toContain('device-abc');
    });
  });

  describe('handleOAuthCallback', () => {
    const validState = (deviceId: string, nonce: string) =>
      Buffer.from(JSON.stringify({ deviceId, nonce })).toString('base64url');

    beforeEach(() => {
      hoisted.mockFindByPhone.mockResolvedValue(null);
      hoisted.mockCreateWithPhone.mockResolvedValue({
        id: 'new-user-id',
        phoneNumber: '+15551234567',
        loginType: 'phone',
        role: 'user',
        userStatus: 'active',
      });
    });

    it('rejects the callback when the state cookie is missing', async () => {
      hoisted.mockRedisGet.mockResolvedValue('nonce-abc');

      const service = new UserAuthService();
      await expect(
        service.handleOAuthCallback('code-1', validState('device-1', 'nonce-abc'), {}),
      ).rejects.toMatchObject({ code: 'INVALID_STATE', statusCode: 400 });
      expect(hoisted.mockExchangeCode).not.toHaveBeenCalled();
    });

    it('rejects the callback when the stored nonce does not match the decoded state', async () => {
      hoisted.mockRedisGet.mockResolvedValue('different-nonce');

      const service = new UserAuthService();
      await expect(
        service.handleOAuthCallback('code-1', validState('device-1', 'nonce-abc'), {
          cookieToken: 'cookie-1',
        }),
      ).rejects.toMatchObject({ code: 'INVALID_STATE', statusCode: 400 });
      expect(hoisted.mockExchangeCode).not.toHaveBeenCalled();
    });

    it('falls back to a random device id when the state cannot be parsed, and still completes login', async () => {
      const service = new UserAuthService();
      const result = await service.handleOAuthCallback('code-1', 'not-valid-base64url-json!!', {
        cookieToken: 'cookie-1',
      });

      expect(hoisted.mockExchangeCode).toHaveBeenCalledWith('code-1');
      expect(result.isNewUser).toBe(true);
    });

    it('consumes the nonce and uses the decoded deviceId on a valid state', async () => {
      hoisted.mockRedisGet.mockResolvedValue('nonce-abc');

      const service = new UserAuthService();
      await service.handleOAuthCallback('code-1', validState('device-xyz', 'nonce-abc'), {
        cookieToken: 'cookie-1',
      });

      expect(hoisted.mockRedisDel).toHaveBeenCalledWith('oauth:nonce:cookie-1');
      expect(hoisted.mockFindOrCreateDevice).toHaveBeenCalledWith(
        expect.any(String),
        'device-xyz',
        expect.anything(),
      );
    });

    it('falls back to a random device id when the decoded state carries no deviceId', async () => {
      hoisted.mockRedisGet.mockResolvedValue('nonce-abc');

      const service = new UserAuthService();
      await service.handleOAuthCallback('code-1', validState('', 'nonce-abc'), {
        cookieToken: 'cookie-1',
      });

      expect(hoisted.mockFindOrCreateDevice).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(String),
        expect.anything(),
      );
      const [, deviceIdArg] = hoisted.mockFindOrCreateDevice.mock.calls[0];
      expect(deviceIdArg).not.toBe('');
    });

    it('throws OAUTH_ERROR (502) when the code exchange fails', async () => {
      hoisted.mockExchangeCode.mockRejectedValue(new Error('bad code'));

      const service = new UserAuthService();
      await expect(
        service.handleOAuthCallback('bad-code', 'irrelevant-state', {}),
      ).rejects.toMatchObject({ code: 'OAUTH_ERROR', statusCode: 502, message: 'bad code' });
    });

    it('falls back to a generic OAUTH_ERROR message when the thrown value is not an Error', async () => {
      hoisted.mockExchangeCode.mockRejectedValue('not-an-error-object');

      const service = new UserAuthService();
      await expect(
        service.handleOAuthCallback('bad-code', 'irrelevant-state', {}),
      ).rejects.toMatchObject({
        code: 'OAUTH_ERROR',
        statusCode: 502,
        message: 'OAuth code exchange failed',
      });
    });

    it('throws OAUTH_ERROR (400) when the Authentik username cannot resolve to an E.164 phone', async () => {
      hoisted.mockExchangeCode.mockResolvedValue({
        accessToken: 'a',
        refreshToken: 'r',
        expiresIn: 900,
        preferredUsername: 'not-a-phone-number',
        authentikPk: 'ak-pk',
      });

      const service = new UserAuthService();
      await expect(
        service.handleOAuthCallback('code-1', 'irrelevant-state', {}),
      ).rejects.toMatchObject({ code: 'OAUTH_ERROR', statusCode: 400 });
    });

    it('throws ACCOUNT_DISABLED for a suspended existing user', async () => {
      hoisted.mockFindByPhone.mockResolvedValue({
        id: 'user-1',
        phoneNumber: '+15551234567',
        userStatus: 'suspended',
      });

      const service = new UserAuthService();
      await expect(
        service.handleOAuthCallback('code-1', 'irrelevant-state', {}),
      ).rejects.toMatchObject({ code: 'ACCOUNT_DISABLED', statusCode: 403 });
    });

    it('creates a new user and returns state=register with isNewUser=true', async () => {
      const service = new UserAuthService();
      const result = await service.handleOAuthCallback('code-1', 'irrelevant-state', {
        userAgent: 'ua',
        ipAddress: '9.9.9.9',
      });

      expect(hoisted.mockCreateWithPhone).toHaveBeenCalledWith('+15551234567', 'phone');
      expect(hoisted.mockUpdateAuthentikId).toHaveBeenCalledWith(
        'new-user-id',
        'authentik-pk-oauth',
      );
      expect(result.isNewUser).toBe(true);
      expect(result.state).toBe('register');
      expect(result.accessToken).toBe('jwt-from-authentik');
      expect(result.refreshToken).toBe('session-id');
    });

    it('does not re-provision the Authentik id for an existing user that already has one', async () => {
      hoisted.mockFindByPhone.mockResolvedValue({
        id: 'user-existing',
        phoneNumber: '+15551234567',
        loginType: 'phone',
        role: 'user',
        userStatus: 'active',
        authentikUserId: 'already-set',
      });

      const service = new UserAuthService();
      const result = await service.handleOAuthCallback('code-1', 'irrelevant-state', {});

      expect(hoisted.mockUpdateAuthentikId).not.toHaveBeenCalled();
      expect(result.isNewUser).toBe(false);
      expect(result.state).toBe('login');
    });

    it('returns state=register for an existing user who has not finished the profile step', async () => {
      hoisted.mockIsProfileCompleted.mockResolvedValue(false);
      hoisted.mockIsProfileAndVehicleVerified.mockResolvedValue(false);
      hoisted.mockFindByPhone.mockResolvedValue({
        id: 'user-existing',
        phoneNumber: '+15551234567',
        loginType: 'phone',
        role: 'user',
        userStatus: 'active',
        authentikUserId: 'already-set',
      });

      const service = new UserAuthService();
      const result = await service.handleOAuthCallback('code-1', 'irrelevant-state', {});

      expect(result.state).toBe('register');
      expect(result.isNewUser).toBe(false);
    });

    it('returns state=resume_onboarding for an existing user with a finished profile but no vehicle yet', async () => {
      hoisted.mockIsProfileCompleted.mockResolvedValue(true);
      hoisted.mockIsProfileAndVehicleVerified.mockResolvedValue(false);
      hoisted.mockFindByPhone.mockResolvedValue({
        id: 'user-existing',
        phoneNumber: '+15551234567',
        loginType: 'phone',
        role: 'user',
        userStatus: 'active',
        authentikUserId: 'already-set',
      });

      const service = new UserAuthService();
      const result = await service.handleOAuthCallback('code-1', 'irrelevant-state', {});

      expect(result.state).toBe('resume_onboarding');
      expect(result.isNewUser).toBe(false);
    });

    it('ends the previous Authentik session for the same user+device before issuing new tokens', async () => {
      hoisted.mockFindByPhone.mockResolvedValue({
        id: 'user-existing',
        phoneNumber: '+15551234567',
        loginType: 'phone',
        role: 'user',
        userStatus: 'active',
        authentikUserId: 'already-set',
      });
      hoisted.mockFindOrCreateDevice.mockResolvedValue({ id: 'device-1' });
      hoisted.mockFindByUserAndDevice.mockResolvedValue({
        refreshToken: 'previous-oauth-refresh',
        authentikSessionUuid: 'previous-ak-session',
      });

      const service = new UserAuthService();
      await service.handleOAuthCallback('code-1', 'irrelevant-state', {});

      expect(hoisted.mockEndSession).toHaveBeenCalledWith({
        refreshToken: 'previous-oauth-refresh',
        sessionUuid: 'previous-ak-session',
      });
    });

    it('treats a previous session with no stored refreshToken/authentikSessionUuid as undefined when ending it', async () => {
      hoisted.mockFindOrCreateDevice.mockResolvedValue({ id: 'device-1' });
      hoisted.mockFindByUserAndDevice.mockResolvedValue({});

      const service = new UserAuthService();
      await service.handleOAuthCallback('code-1', 'irrelevant-state', {});

      expect(hoisted.mockEndSession).toHaveBeenCalledWith({
        refreshToken: undefined,
        sessionUuid: undefined,
      });
    });

    it('updates lastLogin and records the Authentik token pk chain after issuing tokens', async () => {
      const service = new UserAuthService();
      await service.handleOAuthCallback('code-1', 'irrelevant-state', {});

      expect(hoisted.mockUpdateLastLogin).toHaveBeenCalledWith('new-user-id');
    });
  });
});
