import { beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({
  // MechanicService
  mockFindByPhone: vi.fn(async (): Promise<any> => null),
  mockCreateWithPhone: vi.fn(async (phone: string) => ({
    id: 'new-mechanic-id',
    phoneNumber: phone,
    loginType: 'telegram',
    role: 'mechanic',
    status: 'pending',
  })),
  mockUpdateLoginType: vi.fn(async () => undefined),
  mockUpdateLastLogin: vi.fn(async () => undefined),
  mockUpdateServiceCode: vi.fn(async () => undefined),
  mockFindMechanicById: vi.fn(async (): Promise<any> => null),
  mockCreateFreelanceProfile: vi.fn(async () => ({ id: 'profile-1' })),

  // MechanicOtpService
  mockRequestOtp: vi.fn(),
  mockSendSmsOtp: vi.fn(),
  mockVerifyOtp: vi.fn(),
  mockLinkToMechanic: vi.fn(async () => undefined),
  mockResendOtp: vi.fn(),

  // MechanicProfileService
  mockIsProfileCompleted: vi.fn(),
  mockIsSkillServiceCompleted: vi.fn(),
  mockGetKycReviewState: vi.fn(),

  // MechanicAuthentikServiceUtiles
  mockProvisionMechanic: vi.fn(async () => ({ authentikUserId: 'ak-mechanic-id' })),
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
  mockBuildAuthUrl: vi.fn(() => 'https://authentik.example.com/authorize'),
  mockExchangeCode: vi.fn(),

  // MechanicSessionServiceUtiles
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
  mockFindByMechanicAndDevice: vi.fn(async (): Promise<any> => null),
  mockUpdateRefreshToken: vi.fn(async () => undefined),
  mockSyncAuthentikSid: vi.fn(async () => undefined),
  mockSessionRevoke: vi.fn(async () => undefined),
  mockRevokeAllForMechanic: vi.fn(async () => undefined),
  mockExtendExpiry: vi.fn(async () => new Date('2026-08-17T06:00:00.000Z')),

  // utils barrel
  mockBindAccessTokenToSession: vi.fn(async () => undefined),
  mockMarkAccessTokenRevoked: vi.fn(async () => undefined),
  mockRevokeBoundAccessToken: vi.fn(async () => undefined),
  mockResolveAccessTokenSession: vi.fn(async (): Promise<string | null> => null),
  mockRememberAuthentikTokenPk: vi.fn(async () => undefined),
  mockTakeAuthentikTokenPk: vi.fn(async (): Promise<number | null> => null),

  // MechanicProfileService
  mockEnsureVerificationRecord: vi.fn(async () => true),

  // MechanicDeviceService
  mockFindOrCreateDevice: vi.fn(async () => ({ id: 'device-id', clientDeviceId: 'device-abc' })),

  // MechanicAuthRepository
  mockCreateOrUpdate: vi.fn(async () => undefined),

  // Redis (config barrel) — used directly by buildOAuthUrl/handleOAuthCallback and
  // the module-level suppress/isSuppressed helpers
  mockRedisSet: vi.fn(async () => 'OK'),
  mockRedisGet: vi.fn(async (): Promise<string | null> => null),
  mockRedisDel: vi.fn(async () => 1),
}));

vi.mock('../../src/services/mechanicService', () => ({
  MechanicService: vi.fn().mockImplementation(function () {
    return {
      findByPhone: hoisted.mockFindByPhone,
      findById: hoisted.mockFindMechanicById,
      createWithPhone: hoisted.mockCreateWithPhone,
      updateLoginType: hoisted.mockUpdateLoginType,
      updateLastLogin: hoisted.mockUpdateLastLogin,
      updateServiceCode: hoisted.mockUpdateServiceCode,
      createFreelanceProfile: hoisted.mockCreateFreelanceProfile,
    };
  }),
}));

vi.mock('../../src/services/mechanicOtpService', () => ({
  MechanicOtpService: vi.fn().mockImplementation(function () {
    return {
      requestOtp: hoisted.mockRequestOtp,
      sendSmsOtp: hoisted.mockSendSmsOtp,
      verifyOtp: hoisted.mockVerifyOtp,
      linkToMechanic: hoisted.mockLinkToMechanic,
      resendOtp: hoisted.mockResendOtp,
    };
  }),
}));

vi.mock('../../src/services/mechanicAuthentikService', () => ({
  MechanicAuthentikServiceUtiles: vi.fn().mockImplementation(function () {
    return {
      provisionMechanic: hoisted.mockProvisionMechanic,
      getTokensForUser: hoisted.mockGetTokensForUser,
      refreshOAuthToken: hoisted.mockRefreshOAuthToken,
      revokeAccessToken: hoisted.mockRevokeAccessToken,
      revokeRefreshToken: hoisted.mockRevokeRefreshToken,
      getLatestAccessTokenPk: hoisted.mockGetLatestAccessTokenPk,
      deleteAccessTokenByPk: hoisted.mockDeleteAccessTokenByPk,
      terminateUserSessions: hoisted.mockTerminateUserSessions,
      purgeUserOauthTokens: hoisted.mockPurgeUserOauthTokens,
      endSession: hoisted.mockEndSession,
      buildAuthUrl: hoisted.mockBuildAuthUrl,
      exchangeCode: hoisted.mockExchangeCode,
    };
  }),
}));

vi.mock('../../src/services/mechanicSessionService', () => ({
  MechanicSessionServiceUtiles: vi.fn().mockImplementation(function () {
    return {
      issueTokens: hoisted.mockIssueTokens,
      findById: hoisted.mockFindSessionById,
      findByAuthentikSid: hoisted.mockFindByAuthentikSid,
      findByMechanicAndDevice: hoisted.mockFindByMechanicAndDevice,
      updateRefreshToken: hoisted.mockUpdateRefreshToken,
      syncAuthentikSid: hoisted.mockSyncAuthentikSid,
      extendExpiry: hoisted.mockExtendExpiry,
      revoke: hoisted.mockSessionRevoke,
      revokeAllForMechanic: hoisted.mockRevokeAllForMechanic,
    };
  }),
  formatLocalTimestamp: vi.fn((d: Date) =>
    new Date(d.getTime() + 7 * 60 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19),
  ),
}));

vi.mock('../../src/services/mechanicProfileService', () => ({
  MechanicProfileService: vi.fn().mockImplementation(function () {
    return {
      ensureVerificationRecord: hoisted.mockEnsureVerificationRecord,
      isProfileCompleted: hoisted.mockIsProfileCompleted,
      isSkillServiceCompleted: hoisted.mockIsSkillServiceCompleted,
      getKycReviewState: hoisted.mockGetKycReviewState,
    };
  }),
}));

vi.mock('../../src/services/mechanicDeviceService', () => ({
  MechanicDeviceService: vi.fn().mockImplementation(function () {
    return { findOrCreate: hoisted.mockFindOrCreateDevice };
  }),
}));

vi.mock('../../src/repositories', () => ({
  MechanicAuthRepository: vi.fn().mockImplementation(function () {
    return { createOrUpdate: hoisted.mockCreateOrUpdate };
  }),
}));

vi.mock('../../src/utils', () => ({
  bindAccessTokenToSession: hoisted.mockBindAccessTokenToSession,
  markAccessTokenRevoked: hoisted.mockMarkAccessTokenRevoked,
  revokeBoundAccessToken: hoisted.mockRevokeBoundAccessToken,
  resolveAccessTokenSession: hoisted.mockResolveAccessTokenSession,
  rememberAuthentikTokenPk: hoisted.mockRememberAuthentikTokenPk,
  takeAuthentikTokenPk: hoisted.mockTakeAuthentikTokenPk,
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

vi.mock('../../src/config', () => ({
  getRedisClient: vi.fn(() => ({
    set: hoisted.mockRedisSet,
    get: hoisted.mockRedisGet,
    del: hoisted.mockRedisDel,
  })),
}));

import { MechanicAuthService } from '../../src/services/mechanicAuthService';

describe('MechanicAuthService', () => {
  beforeEach(() => {
    vi.clearAllMocks();

    hoisted.mockFindByPhone.mockResolvedValue(null);
    hoisted.mockCreateWithPhone.mockResolvedValue({
      id: 'new-mechanic-id',
      phoneNumber: '+15551234567',
      loginType: 'telegram',
      role: 'mechanic',
      status: 'pending',
    });
    hoisted.mockVerifyOtp.mockResolvedValue({
      verified: true,
      otpToken: 'otp-token-uuid',
      channel: 'otp_telegram',
    });
    hoisted.mockProvisionMechanic.mockResolvedValue({ authentikUserId: 'ak-mechanic-id' });
    hoisted.mockGetTokensForUser.mockResolvedValue({
      accessToken: 'jwt-from-authentik',
      refreshToken: 'oauth-refresh-token',
      expiresIn: 900,
    });
    hoisted.mockFindOrCreateDevice.mockResolvedValue({ id: 'device-id' });
    hoisted.mockEnsureVerificationRecord.mockResolvedValue(true);
    hoisted.mockIsProfileCompleted.mockResolvedValue(true);
    hoisted.mockIsSkillServiceCompleted.mockResolvedValue(true);
    hoisted.mockGetKycReviewState.mockResolvedValue(null);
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
    hoisted.mockRedisSet.mockResolvedValue('OK');
    hoisted.mockRedisGet.mockResolvedValue(null);
    hoisted.mockRedisDel.mockResolvedValue(1);

    // Reset pk-chain / token-ownership mocks to their "nothing recorded yet"
    // defaults every test, so a `.mockResolvedValue(...)` override in one test
    // can never leak into a later test that relies on the default.
    hoisted.mockTakeAuthentikTokenPk.mockResolvedValue(null);
    hoisted.mockGetLatestAccessTokenPk.mockResolvedValue(null);
    hoisted.mockResolveAccessTokenSession.mockResolvedValue(null);
  });

  describe('requestOtp', () => {
    it('rejects phone numbers not in E.164 format', async () => {
      const service = new MechanicAuthService();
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

      const service = new MechanicAuthService();
      const result = await service.requestOtp('+15551234567');

      expect(result.requestId).toBe('req_1');
      expect(hoisted.mockRequestOtp).toHaveBeenCalledWith(
        '+15551234567',
        undefined,
        undefined,
        undefined,
      );
    });

    it('rejects an empty phone string', async () => {
      const service = new MechanicAuthService();
      await expect(service.requestOtp('')).rejects.toMatchObject({
        code: 'INVALID_PHONE',
        statusCode: 400,
      });
    });

    it('passes the existing mechanic id when one is found', async () => {
      hoisted.mockFindByPhone.mockResolvedValue({ id: 'existing-mechanic' });
      hoisted.mockRequestOtp.mockResolvedValue({
        requestId: 'req_2',
        expiresAt: new Date(),
        channel: 'telegram',
      });

      const service = new MechanicAuthService();
      await service.requestOtp('+15551234567', 'app-hash');

      expect(hoisted.mockRequestOtp).toHaveBeenCalledWith(
        '+15551234567',
        'existing-mechanic',
        'app-hash',
        undefined,
      );
    });
  });

  describe('requestSmsOtp', () => {
    it('rejects invalid phone numbers', async () => {
      const service = new MechanicAuthService();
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

      const service = new MechanicAuthService();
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
    it('rejects when neither requestId nor phone is provided', async () => {
      const service = new MechanicAuthService();
      await expect(service.verifyOtp({ code: '123456' } as any)).rejects.toMatchObject({
        code: 'INVALID_PHONE',
        statusCode: 400,
      });
    });

    it('rejects invalid phone numbers when verification provides no valid phone', async () => {
      const service = new MechanicAuthService();
      await expect(
        service.verifyOtp({ phone: 'not-a-phone', code: '123456', requestId: 'req_1' }),
      ).rejects.toMatchObject({ code: 'INVALID_PHONE', statusCode: 400 });
      expect(hoisted.mockCreateWithPhone).not.toHaveBeenCalled();
    });

    it('rejects an invalid OTP without creating a mechanic', async () => {
      hoisted.mockVerifyOtp.mockResolvedValue({
        verified: false,
        error: 'Invalid verification code',
      });

      const service = new MechanicAuthService();
      await expect(
        service.verifyOtp({ phone: '+15551234567', code: '000000', requestId: 'req_1' }),
      ).rejects.toMatchObject({ code: 'INVALID_OTP', statusCode: 400 });

      expect(hoisted.mockCreateWithPhone).not.toHaveBeenCalled();
    });

    it('falls back to a default INVALID_OTP message when the verification carries none', async () => {
      hoisted.mockVerifyOtp.mockResolvedValue({ verified: false });

      const service = new MechanicAuthService();
      await expect(
        service.verifyOtp({ phone: '+15551234567', code: '000000', requestId: 'req_1' }),
      ).rejects.toMatchObject({ code: 'INVALID_OTP', statusCode: 400, message: 'Invalid OTP' });
    });

    it('rejects with INVALID_PHONE when neither verification nor params carry a phone', async () => {
      hoisted.mockVerifyOtp.mockResolvedValue({
        verified: true,
        otpToken: 'otp-token-uuid',
        channel: 'otp_telegram',
      });

      const service = new MechanicAuthService();
      await expect(service.verifyOtp({ code: '123456', requestId: 'req_1' })).rejects.toMatchObject(
        { code: 'INVALID_PHONE', statusCode: 400 },
      );
    });

    it('verifies via the phone fallback when no requestId is supplied', async () => {
      const service = new MechanicAuthService();
      await service.verifyOtp({ phone: '+15551234567', code: '123456' });

      expect(hoisted.mockVerifyOtp).toHaveBeenCalledWith('+15551234567', '123456', {
        fromPhone: true,
      });
    });

    it('registers a new mechanic and returns state=register with isNewUser=true', async () => {
      const service = new MechanicAuthService();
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
      expect(hoisted.mockCreateFreelanceProfile).toHaveBeenCalledWith('new-mechanic-id');
      expect(hoisted.mockProvisionMechanic).toHaveBeenCalledWith('+15551234567', 'new-mechanic-id');
      expect(hoisted.mockGetTokensForUser).toHaveBeenCalledWith('ak-mechanic-id', '+15551234567');
    });

    it('uses TELEGRAM login/auth provider when the channel is not SMS', async () => {
      hoisted.mockVerifyOtp.mockResolvedValue({
        verified: true,
        otpToken: 'otp-token-uuid',
        channel: 'otp_telegram',
        phone: '+15551234567',
      });

      const service = new MechanicAuthService();
      await service.verifyOtp({ phone: '+15551234567', code: '123456', requestId: 'req_1' });

      expect(hoisted.mockCreateWithPhone).toHaveBeenCalledWith('+15551234567', 'telegram');
    });

    it('uses PHONE login/auth provider when the channel is SMS', async () => {
      hoisted.mockVerifyOtp.mockResolvedValue({
        verified: true,
        otpToken: 'otp-token-uuid',
        channel: 'otp_sms',
        phone: '+15551234567',
      });

      const service = new MechanicAuthService();
      await service.verifyOtp({ phone: '+15551234567', code: '123456', requestId: 'req_1' });

      expect(hoisted.mockCreateWithPhone).toHaveBeenCalledWith('+15551234567', 'phone');
    });

    it('updates the login type for an existing mechanic that logs in with a different provider', async () => {
      hoisted.mockFindByPhone.mockResolvedValue({
        id: 'mechanic-existing',
        phoneNumber: '+15551234567',
        loginType: 'phone',
        authentikUserId: 'authentik-1',
      });
      hoisted.mockVerifyOtp.mockResolvedValue({
        verified: true,
        otpToken: 'otp-token-uuid',
        channel: 'otp_telegram',
      });

      const service = new MechanicAuthService();
      await service.verifyOtp({ phone: '+15551234567', code: '123456', requestId: 'req_1' });

      expect(hoisted.mockUpdateLoginType).toHaveBeenCalledWith('mechanic-existing', 'telegram');
    });

    it('ends the previous Authentik session for the same mechanic+device before issuing new tokens', async () => {
      hoisted.mockFindByPhone.mockResolvedValue({
        id: 'mechanic-existing',
        phoneNumber: '+15551234567',
        loginType: 'telegram',
        authentikUserId: 'authentik-1',
      });
      hoisted.mockFindOrCreateDevice.mockResolvedValue({ id: 'device-1' });
      hoisted.mockFindByMechanicAndDevice.mockResolvedValue({
        refreshToken: 'previous-oauth-refresh',
        authentikSessionUuid: 'previous-ak-session',
      });

      const service = new MechanicAuthService();
      await service.verifyOtp({ phone: '+15551234567', code: '123456', requestId: 'req_1' });

      expect(hoisted.mockEndSession).toHaveBeenCalledWith({
        refreshToken: 'previous-oauth-refresh',
        sessionUuid: 'previous-ak-session',
      });
    });

    it('treats a previous session with no stored refreshToken/authentikSessionUuid as undefined when ending it', async () => {
      hoisted.mockFindByPhone.mockResolvedValue({
        id: 'mechanic-existing',
        phoneNumber: '+15551234567',
        loginType: 'telegram',
        authentikUserId: 'authentik-1',
      });
      hoisted.mockFindOrCreateDevice.mockResolvedValue({ id: 'device-1' });
      hoisted.mockFindByMechanicAndDevice.mockResolvedValue({});

      const service = new MechanicAuthService();
      await service.verifyOtp({ phone: '+15551234567', code: '123456', requestId: 'req_1' });

      expect(hoisted.mockEndSession).toHaveBeenCalledWith({
        refreshToken: undefined,
        sessionUuid: undefined,
      });
    });

    it('does not touch loginType when it already matches', async () => {
      hoisted.mockFindByPhone.mockResolvedValue({
        id: 'mechanic-existing',
        phoneNumber: '+15551234567',
        loginType: 'telegram',
        authentikUserId: 'authentik-1',
      });

      const service = new MechanicAuthService();
      await service.verifyOtp({ phone: '+15551234567', code: '123456', requestId: 'req_1' });

      expect(hoisted.mockUpdateLoginType).not.toHaveBeenCalled();
    });

    it('provisions an Authentik user for an existing local mechanic without authentikUserId', async () => {
      hoisted.mockFindByPhone.mockResolvedValue({
        id: 'mechanic-unprovisioned',
        phoneNumber: '+15551234567',
        loginType: 'telegram',
        authentikUserId: null,
      });

      const service = new MechanicAuthService();
      const result = await service.verifyOtp({
        phone: '+15551234567',
        code: '123456',
        requestId: 'req_1',
        clientDeviceId: 'device-abc',
      });

      expect(hoisted.mockProvisionMechanic).toHaveBeenCalledWith(
        '+15551234567',
        'mechanic-unprovisioned',
      );
      expect(hoisted.mockGetTokensForUser).toHaveBeenCalledWith('ak-mechanic-id', '+15551234567');
      expect(result.refreshToken).toBeDefined();
    });

    it('fails the login with PROVISIONING_FAILED when Authentik user creation fails', async () => {
      hoisted.mockProvisionMechanic.mockResolvedValue({ authentikUserId: '' });

      const service = new MechanicAuthService();
      await expect(
        service.verifyOtp({ phone: '+15551234567', code: '123456', requestId: 'req_1' }),
      ).rejects.toMatchObject({ code: 'PROVISIONING_FAILED', statusCode: 503 });

      expect(hoisted.mockProvisionMechanic).toHaveBeenCalled();
      expect(hoisted.mockGetTokensForUser).not.toHaveBeenCalled();
    });

    it('throws AUTHENTIK_ERROR with the underlying message when getTokensForUser fails', async () => {
      hoisted.mockGetTokensForUser.mockRejectedValue(new Error('getTokensByPassword failed'));

      const service = new MechanicAuthService();
      await expect(
        service.verifyOtp({ phone: '+15551234567', code: '123456', requestId: 'req_1' }),
      ).rejects.toMatchObject({ code: 'AUTHENTIK_ERROR', statusCode: 503 });
    });

    it('throws AUTHENTIK_ERROR with a default message when a non-Error is thrown', async () => {
      hoisted.mockGetTokensForUser.mockRejectedValue('plain string failure');

      const service = new MechanicAuthService();
      await expect(
        service.verifyOtp({ phone: '+15551234567', code: '123456', requestId: 'req_1' }),
      ).rejects.toMatchObject({
        code: 'AUTHENTIK_ERROR',
        statusCode: 503,
        message: 'Failed to obtain tokens from identity provider',
      });
    });

    it('logs in an existing mechanic and returns state=login', async () => {
      hoisted.mockFindByPhone.mockResolvedValue({
        id: 'mechanic-existing',
        phoneNumber: '+15551234567',
        loginType: 'telegram',
        authentikUserId: 'authentik-1',
      });

      const service = new MechanicAuthService();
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
      expect(hoisted.mockProvisionMechanic).not.toHaveBeenCalled();
      expect(hoisted.mockGetTokensForUser).toHaveBeenCalledWith('authentik-1', '+15551234567');
    });

    it('returns state=register for an existing mechanic who has not finished the profile step', async () => {
      hoisted.mockIsProfileCompleted.mockResolvedValue(false);
      hoisted.mockEnsureVerificationRecord.mockResolvedValue(false);
      hoisted.mockFindByPhone.mockResolvedValue({
        id: 'mechanic-existing',
        phoneNumber: '+15551234567',
        loginType: 'telegram',
        authentikUserId: 'authentik-1',
      });

      const service = new MechanicAuthService();
      const result = await service.verifyOtp({
        phone: '+15551234567',
        code: '123456',
        requestId: 'req_1',
      });

      expect(result.state).toBe('register');
      expect(result.isNewUser).toBe(false);
    });

    it('returns state=resume_onboarding for an existing mechanic with a finished profile but skill-service/verify-document not done yet', async () => {
      hoisted.mockIsProfileCompleted.mockResolvedValue(true);
      hoisted.mockIsSkillServiceCompleted.mockResolvedValue(false);
      hoisted.mockEnsureVerificationRecord.mockResolvedValue(false);
      hoisted.mockFindByPhone.mockResolvedValue({
        id: 'mechanic-existing',
        phoneNumber: '+15551234567',
        loginType: 'telegram',
        authentikUserId: 'authentik-1',
      });

      const service = new MechanicAuthService();
      const result = await service.verifyOtp({
        phone: '+15551234567',
        code: '123456',
        requestId: 'req_1',
      });

      expect(result.state).toBe('resume_onboarding');
      expect(result.isNewUser).toBe(false);
    });

    it('returns state=verify_doc for an existing mechanic with skill-service completed but documents not verified', async () => {
      hoisted.mockIsProfileCompleted.mockResolvedValue(true);
      hoisted.mockIsSkillServiceCompleted.mockResolvedValue(true);
      hoisted.mockEnsureVerificationRecord.mockResolvedValue(false);
      hoisted.mockFindByPhone.mockResolvedValue({
        id: 'mechanic-existing',
        phoneNumber: '+15551234567',
        loginType: 'telegram',
        authentikUserId: 'authentik-1',
      });

      const service = new MechanicAuthService();
      const result = await service.verifyOtp({
        phone: '+15551234567',
        code: '123456',
        requestId: 'req_1',
      });

      expect(result.state).toBe('verify_doc');
      expect(result.isNewUser).toBe(false);
    });

    it('returns state=in_review for an existing mechanic with uploaded pending documents', async () => {
      hoisted.mockIsProfileCompleted.mockResolvedValue(true);
      hoisted.mockEnsureVerificationRecord.mockResolvedValue(false);
      hoisted.mockGetKycReviewState.mockResolvedValue('pending');
      hoisted.mockFindByPhone.mockResolvedValue({
        id: 'mechanic-existing',
        phoneNumber: '+15551234567',
        loginType: 'telegram',
        authentikUserId: 'authentik-1',
      });

      const service = new MechanicAuthService();
      const result = await service.verifyOtp({
        phone: '+15551234567',
        code: '123456',
        requestId: 'req_1',
      });

      expect(result.state).toBe('in_review');
      expect(result.isNewUser).toBe(false);
    });

    it('generates a random clientDeviceId when none is supplied', async () => {
      const service = new MechanicAuthService();
      await service.verifyOtp({ phone: '+15551234567', code: '123456', requestId: 'req_1' });

      expect(hoisted.mockFindOrCreateDevice).toHaveBeenCalledWith(
        'new-mechanic-id',
        expect.any(String),
        expect.any(Object),
      );
    });

    it('drops the superseded Authentik token and remembers the new one', async () => {
      hoisted.mockFindByPhone.mockResolvedValue({
        id: 'mechanic-existing',
        phoneNumber: '+15551234567',
        loginType: 'telegram',
        authentikUserId: 'authentik-1',
      });
      hoisted.mockTakeAuthentikTokenPk.mockResolvedValue(11);
      hoisted.mockGetLatestAccessTokenPk.mockResolvedValue(12);

      const service = new MechanicAuthService();
      await service.verifyOtp({ phone: '+15551234567', code: '123456', requestId: 'req_1' });

      expect(hoisted.mockDeleteAccessTokenByPk).toHaveBeenCalledWith(11);
      expect(hoisted.mockGetLatestAccessTokenPk).toHaveBeenCalledWith('authentik-1');
      expect(hoisted.mockRememberAuthentikTokenPk).toHaveBeenCalledWith('session-id', 12, 900);
    });

    it('skips pk chain bookkeeping when there is no authentikUserId', async () => {
      // New mechanic — createWithPhone stub returns an object with no authentikUserId
      const service = new MechanicAuthService();
      await service.verifyOtp({ phone: '+15551234567', code: '123456', requestId: 'req_1' });

      expect(hoisted.mockGetLatestAccessTokenPk).not.toHaveBeenCalled();
      expect(hoisted.mockRememberAuthentikTokenPk).not.toHaveBeenCalled();
    });
  });

  describe('verifySmsOtp', () => {
    it('rejects when neither requestId nor phone is provided', async () => {
      const service = new MechanicAuthService();
      await expect(service.verifySmsOtp({ code: '123456' } as any)).rejects.toMatchObject({
        code: 'INVALID_PHONE',
        statusCode: 400,
      });
    });

    it('rejects invalid phone numbers', async () => {
      const service = new MechanicAuthService();
      await expect(
        service.verifySmsOtp({ phone: 'bad', code: '123456', requestId: 'req_1' }),
      ).rejects.toMatchObject({ code: 'INVALID_PHONE', statusCode: 400 });
    });

    it('rejects an invalid OTP', async () => {
      hoisted.mockVerifyOtp.mockResolvedValue({ verified: false, error: 'wrong code' });
      const service = new MechanicAuthService();
      await expect(
        service.verifySmsOtp({ phone: '+15551234567', code: '000000', requestId: 'sms-req-1' }),
      ).rejects.toMatchObject({ code: 'INVALID_OTP', statusCode: 400 });
    });

    it('falls back to a default INVALID_OTP message when the verification carries none', async () => {
      hoisted.mockVerifyOtp.mockResolvedValue({ verified: false });
      const service = new MechanicAuthService();
      await expect(
        service.verifySmsOtp({ phone: '+15551234567', code: '000000', requestId: 'sms-req-1' }),
      ).rejects.toMatchObject({ code: 'INVALID_OTP', statusCode: 400, message: 'Invalid OTP' });
    });

    it('rejects with INVALID_PHONE when neither verification nor params carry a phone', async () => {
      hoisted.mockVerifyOtp.mockResolvedValue({
        verified: true,
        otpToken: 'otp-token-uuid',
        channel: 'otp_sms',
      });
      const service = new MechanicAuthService();
      await expect(
        service.verifySmsOtp({ code: '123456', requestId: 'sms-req-1' }),
      ).rejects.toMatchObject({ code: 'INVALID_PHONE', statusCode: 400 });
    });

    it('verifies via the same finalizeLogin path using the SMS requestId', async () => {
      const service = new MechanicAuthService();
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

    it('falls back to fromPhone verification when requestId is absent', async () => {
      const service = new MechanicAuthService();
      await service.verifySmsOtp({ phone: '+15551234567', code: '123456' });

      expect(hoisted.mockVerifyOtp).toHaveBeenCalledWith('+15551234567', '123456', {
        fromPhone: true,
      });
    });
  });

  describe('resendOtp', () => {
    it('rejects invalid phone numbers', async () => {
      const service = new MechanicAuthService();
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

      const service = new MechanicAuthService();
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

      const service = new MechanicAuthService();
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

      const service = new MechanicAuthService();
      await expect(service.refreshSession('bad-session-id')).rejects.toMatchObject({
        code: 'INVALID_SESSION',
        statusCode: 401,
      });
    });

    it('throws INVALID_SESSION when the session record has no refreshToken', async () => {
      hoisted.mockFindSessionById.mockResolvedValue({ id: 'session-1', refreshToken: null });

      const service = new MechanicAuthService();
      await expect(service.refreshSession('session-1')).rejects.toMatchObject({
        code: 'INVALID_SESSION',
        statusCode: 401,
      });
    });

    it('succeeds even when the record has no mechanic relation loaded', async () => {
      hoisted.mockFindSessionById.mockResolvedValue({
        id: 'session-1',
        refreshToken: 'stored-oauth-refresh',
      });
      hoisted.mockRefreshOAuthToken.mockResolvedValue({
        accessToken: 'refreshed-jwt',
        refreshToken: 'new-oauth-refresh',
        expiresIn: 1800,
      });

      const service = new MechanicAuthService();
      const result = await service.refreshSession('session-1');

      expect(result.state).toBe('refresh');
      expect(hoisted.mockGetLatestAccessTokenPk).toHaveBeenCalledWith('');
    });

    it('exchanges the stored OAuth2 refresh token and rotates the stored token', async () => {
      hoisted.mockFindSessionById.mockResolvedValue({
        id: 'session-1',
        refreshToken: 'stored-oauth-refresh',
        mechanic: { authentikUserId: 'ak-pk-9' },
      });
      hoisted.mockRefreshOAuthToken.mockResolvedValue({
        accessToken: 'refreshed-jwt',
        refreshToken: 'new-oauth-refresh',
        expiresIn: 1800,
      });

      const service = new MechanicAuthService();
      const result = await service.refreshSession('session-1');

      expect(hoisted.mockRefreshOAuthToken).toHaveBeenCalledWith('stored-oauth-refresh');
      expect(hoisted.mockUpdateRefreshToken).toHaveBeenCalledWith('session-1', 'new-oauth-refresh');
      expect(hoisted.mockRevokeBoundAccessToken).toHaveBeenCalledWith('session-1');
      expect(hoisted.mockBindAccessTokenToSession).toHaveBeenCalledWith(
        'refreshed-jwt',
        'session-1',
        1800,
      );
      expect(hoisted.mockSyncAuthentikSid).toHaveBeenCalledWith('session-1', 'refreshed-jwt');
      expect(hoisted.mockExtendExpiry).toHaveBeenCalledWith('session-1');
      expect(result.state).toBe('refresh');
      expect(result.accessToken).toBe('refreshed-jwt');
      expect(result.refreshToken).toBe('session-1');
      expect(result.refreshTokenExpiresAt).toBe('2026-08-17 13:00:00');
    });

    it('throws AUTHENTIK_ERROR when the refresh call fails and does not slide the session', async () => {
      hoisted.mockFindSessionById.mockResolvedValue({
        id: 'session-1',
        refreshToken: 'stored-oauth-refresh',
      });
      hoisted.mockRefreshOAuthToken.mockRejectedValue(new Error('upstream error'));

      const service = new MechanicAuthService();
      await expect(service.refreshSession('session-1')).rejects.toMatchObject({
        code: 'AUTHENTIK_ERROR',
        statusCode: 503,
      });
      expect(hoisted.mockExtendExpiry).not.toHaveBeenCalled();
      expect(hoisted.mockRevokeBoundAccessToken).not.toHaveBeenCalled();
    });

    it('revokes the superseded access token when the caller supplies one it owns', async () => {
      hoisted.mockFindSessionById.mockResolvedValue({
        id: 'session-1',
        refreshToken: 'stored-oauth-refresh',
      });
      hoisted.mockRefreshOAuthToken.mockResolvedValue({
        accessToken: 'refreshed-jwt',
        refreshToken: 'new-oauth-refresh',
        expiresIn: 1800,
      });
      hoisted.mockResolveAccessTokenSession.mockResolvedValue('session-1');

      const service = new MechanicAuthService();
      await service.refreshSession('session-1', 'old-jwt');

      expect(hoisted.mockRevokeAccessToken).toHaveBeenCalledWith('old-jwt');
    });

    it('refuses to revoke an access token belonging to a different session', async () => {
      hoisted.mockFindSessionById.mockResolvedValue({
        id: 'session-1',
        refreshToken: 'stored-oauth-refresh',
      });
      hoisted.mockRefreshOAuthToken.mockResolvedValue({
        accessToken: 'refreshed-jwt',
        refreshToken: 'new-oauth-refresh',
        expiresIn: 1800,
      });
      hoisted.mockResolveAccessTokenSession.mockResolvedValue('someone-elses-session');

      const service = new MechanicAuthService();
      await service.refreshSession('session-1', 'victim-jwt');

      expect(hoisted.mockRevokeAccessToken).not.toHaveBeenCalled();
    });

    it('deletes the previously remembered Authentik row and records the new one', async () => {
      hoisted.mockFindSessionById.mockResolvedValue({
        id: 'session-1',
        refreshToken: 'stored-oauth-refresh',
        mechanic: { authentikUserId: 'ak-pk-9' },
      });
      hoisted.mockRefreshOAuthToken.mockResolvedValue({
        accessToken: 'refreshed-jwt',
        refreshToken: 'new-oauth-refresh',
        expiresIn: 1800,
      });
      hoisted.mockTakeAuthentikTokenPk.mockResolvedValue(41);
      hoisted.mockGetLatestAccessTokenPk.mockResolvedValue(42);

      const service = new MechanicAuthService();
      await service.refreshSession('session-1');

      expect(hoisted.mockDeleteAccessTokenByPk).toHaveBeenCalledWith(41);
      expect(hoisted.mockGetLatestAccessTokenPk).toHaveBeenCalledWith('ak-pk-9');
      expect(hoisted.mockRememberAuthentikTokenPk).toHaveBeenCalledWith('session-1', 42, 1800);
    });

    it('first refresh of a chain deletes nothing but still starts recording', async () => {
      hoisted.mockFindSessionById.mockResolvedValue({
        id: 'session-1',
        refreshToken: 'stored-oauth-refresh',
        mechanic: { authentikUserId: 'ak-pk-9' },
      });
      hoisted.mockRefreshOAuthToken.mockResolvedValue({
        accessToken: 'refreshed-jwt',
        refreshToken: 'new-oauth-refresh',
        expiresIn: 1800,
      });
      hoisted.mockTakeAuthentikTokenPk.mockResolvedValue(null);
      hoisted.mockGetLatestAccessTokenPk.mockResolvedValue(42);

      const service = new MechanicAuthService();
      await service.refreshSession('session-1');

      expect(hoisted.mockDeleteAccessTokenByPk).not.toHaveBeenCalled();
      expect(hoisted.mockRememberAuthentikTokenPk).toHaveBeenCalledWith('session-1', 42, 1800);
    });

    it('skips the Authentik revoke when the caller supplies no access token', async () => {
      hoisted.mockFindSessionById.mockResolvedValue({
        id: 'session-1',
        refreshToken: 'stored-oauth-refresh',
      });
      hoisted.mockRefreshOAuthToken.mockResolvedValue({
        accessToken: 'refreshed-jwt',
        refreshToken: 'new-oauth-refresh',
        expiresIn: 1800,
      });

      const service = new MechanicAuthService();
      await service.refreshSession('session-1');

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
        mechanicId: 'mechanic-1',
      });

      const service = new MechanicAuthService();
      await service.logout('session-1', 'presented-jwt');

      expect(hoisted.mockMarkAccessTokenRevoked).toHaveBeenCalledWith('presented-jwt');
      expect(hoisted.mockEndSession).toHaveBeenCalledWith({
        accessTokens: ['presented-jwt'],
        refreshToken: 'stored-oauth-refresh',
        sessionUuid: 'ak-session-uuid',
      });
      expect(hoisted.mockSessionRevoke).toHaveBeenCalledWith('session-1');
      expect(hoisted.mockPurgeUserOauthTokens).not.toHaveBeenCalled();
      expect(hoisted.mockRevokeAllForMechanic).not.toHaveBeenCalled();
    });

    it('also passes through the body accessToken', async () => {
      hoisted.mockFindSessionById.mockResolvedValue({
        id: 'session-1',
        refreshToken: 'stored-oauth-refresh',
        mechanicId: 'mechanic-1',
      });

      const service = new MechanicAuthService();
      await service.logout('session-1', undefined, 'body-jwt');

      expect(hoisted.mockMarkAccessTokenRevoked).toHaveBeenCalledWith('body-jwt');
      expect(hoisted.mockEndSession).toHaveBeenCalledWith(
        expect.objectContaining({ accessTokens: ['body-jwt'] }),
      );
    });

    it('still revokes the local session when the record cannot be loaded', async () => {
      hoisted.mockFindSessionById.mockResolvedValue(null);

      const service = new MechanicAuthService();
      await service.logout('session-1');

      expect(hoisted.mockEndSession).toHaveBeenCalledWith({
        accessTokens: [],
        refreshToken: undefined,
        sessionUuid: undefined,
      });
      expect(hoisted.mockSessionRevoke).toHaveBeenCalledWith('session-1');
    });

    it('swallows a synchronous redis failure while suppressing the backchannel echo', async () => {
      hoisted.mockFindSessionById.mockResolvedValue({
        id: 'session-1',
        refreshToken: 'stored-oauth-refresh',
        mechanicId: 'mechanic-1',
      });
      hoisted.mockRedisSet.mockImplementationOnce(() => {
        throw new Error('redis down');
      });

      const service = new MechanicAuthService();
      await expect(service.logout('session-1')).resolves.toBeUndefined();
      expect(hoisted.mockSessionRevoke).toHaveBeenCalledWith('session-1');
    });
  });

  describe('logoutAllDevices', () => {
    it('sweeps Authentik sessions/tokens, purges oauth tokens by pk, and revokes all local sessions', async () => {
      hoisted.mockFindSessionById.mockResolvedValue({
        id: 'session-1',
        refreshToken: 'stored-oauth-refresh',
        mechanicId: 'mechanic-1',
        mechanic: { authentikUserId: 'ak-pk-1', phoneNumber: '+15551234567' },
      });

      const service = new MechanicAuthService();
      await service.logoutAllDevices('session-1', 'presented-jwt');

      expect(hoisted.mockMarkAccessTokenRevoked).toHaveBeenCalledWith('presented-jwt');
      expect(hoisted.mockEndSession).toHaveBeenCalledWith({
        accessTokens: ['presented-jwt'],
        username: '15551234567',
        authentikUserId: 'ak-pk-1',
      });
      expect(hoisted.mockPurgeUserOauthTokens).toHaveBeenCalledWith('ak-pk-1');
      expect(hoisted.mockRevokeAllForMechanic).toHaveBeenCalledWith('mechanic-1');
      expect(hoisted.mockSessionRevoke).not.toHaveBeenCalled();
    });

    it('marks the body access token revoked too when both are supplied', async () => {
      hoisted.mockFindSessionById.mockResolvedValue({
        id: 'session-1',
        mechanicId: 'mechanic-1',
        mechanic: { authentikUserId: 'ak-pk-1', phoneNumber: '+15551234567' },
      });

      const service = new MechanicAuthService();
      await service.logoutAllDevices('session-1', 'presented-jwt', 'body-jwt');

      expect(hoisted.mockMarkAccessTokenRevoked).toHaveBeenCalledWith('presented-jwt');
      expect(hoisted.mockMarkAccessTokenRevoked).toHaveBeenCalledWith('body-jwt');
      expect(hoisted.mockEndSession).toHaveBeenCalledWith(
        expect.objectContaining({ accessTokens: ['presented-jwt', 'body-jwt'] }),
      );
    });

    it('does not propagate a rejection from purgeUserOauthTokens', async () => {
      hoisted.mockFindSessionById.mockResolvedValue({
        id: 'session-1',
        refreshToken: 'stored-oauth-refresh',
        mechanicId: 'mechanic-1',
        mechanic: { authentikUserId: 'ak-pk-1', phoneNumber: '+15551234567' },
      });
      hoisted.mockPurgeUserOauthTokens.mockRejectedValue(new Error('boom'));

      const service = new MechanicAuthService();
      await expect(service.logoutAllDevices('session-1')).resolves.toBeUndefined();
      expect(hoisted.mockRevokeAllForMechanic).toHaveBeenCalledWith('mechanic-1');
    });

    it('falls back to revoking the single session when the record cannot be loaded', async () => {
      hoisted.mockFindSessionById.mockResolvedValue(null);

      const service = new MechanicAuthService();
      await service.logoutAllDevices('session-1');

      expect(hoisted.mockPurgeUserOauthTokens).not.toHaveBeenCalled();
      expect(hoisted.mockRevokeAllForMechanic).not.toHaveBeenCalled();
      expect(hoisted.mockSessionRevoke).toHaveBeenCalledWith('session-1');
    });

    it('skips the oauth token purge when the mechanic has no authentikUserId', async () => {
      hoisted.mockFindSessionById.mockResolvedValue({
        id: 'session-1',
        mechanicId: 'mechanic-1',
        mechanic: { phoneNumber: '+15551234567' },
      });

      const service = new MechanicAuthService();
      await service.logoutAllDevices('session-1');

      expect(hoisted.mockPurgeUserOauthTokens).not.toHaveBeenCalled();
      expect(hoisted.mockRevokeAllForMechanic).toHaveBeenCalledWith('mechanic-1');
    });
  });

  describe('handleBackchannelLogout', () => {
    it('revokes exactly one session when the sid maps to an active local session', async () => {
      hoisted.mockFindByAuthentikSid.mockResolvedValue({
        id: 'session-b',
        mechanicId: 'mechanic-1',
        status: 'success',
      });
      hoisted.mockRedisGet.mockResolvedValue(null);

      const service = new MechanicAuthService();
      await service.handleBackchannelLogout({ sub: 'sub-abc', sid: 'sid-b' });

      expect(hoisted.mockFindByAuthentikSid).toHaveBeenCalledWith('sid-b');
      expect(hoisted.mockSessionRevoke).toHaveBeenCalledWith('session-b');
      expect(hoisted.mockRevokeAllForMechanic).not.toHaveBeenCalled();
      expect(hoisted.mockFindMechanicById).not.toHaveBeenCalled();
    });

    it('ignores a stale notification whose sid session is already revoked — no sub fallback', async () => {
      hoisted.mockFindByAuthentikSid.mockResolvedValue({
        id: 'session-b',
        mechanicId: 'mechanic-1',
        status: 'unauth',
      });

      const service = new MechanicAuthService();
      await service.handleBackchannelLogout({ sub: 'sub-abc', sid: 'sid-b' });

      expect(hoisted.mockSessionRevoke).not.toHaveBeenCalled();
      expect(hoisted.mockRevokeAllForMechanic).not.toHaveBeenCalled();
      expect(hoisted.mockFindMechanicById).not.toHaveBeenCalled();
    });

    it('ignores a sid notification during the self-inflicted suppress window', async () => {
      hoisted.mockFindByAuthentikSid.mockResolvedValue({
        id: 'session-b',
        mechanicId: 'mechanic-1',
        status: 'success',
      });
      hoisted.mockRedisGet.mockResolvedValue('1');

      const service = new MechanicAuthService();
      await service.handleBackchannelLogout({ sid: 'sid-b' });

      expect(hoisted.mockSessionRevoke).not.toHaveBeenCalled();
    });

    it('falls back to mechanic-wide revocation via sub when the sid was never seen', async () => {
      hoisted.mockFindByAuthentikSid.mockResolvedValue(null);
      hoisted.mockFindMechanicById.mockResolvedValue({ id: 'mechanic-1' });
      hoisted.mockRedisGet.mockResolvedValue(null);

      const service = new MechanicAuthService();
      await service.handleBackchannelLogout({ sub: 'mechanic-1', sid: 'unknown-sid' });

      expect(hoisted.mockFindMechanicById).toHaveBeenCalledWith('mechanic-1');
      expect(hoisted.mockRevokeAllForMechanic).toHaveBeenCalledWith('mechanic-1');
    });

    it('revokes all local sessions via sub when no sid is present', async () => {
      hoisted.mockFindMechanicById.mockResolvedValue({ id: 'mechanic-1' });
      hoisted.mockRedisGet.mockResolvedValue(null);

      const service = new MechanicAuthService();
      await service.handleBackchannelLogout({ sub: 'mechanic-1' });

      expect(hoisted.mockRevokeAllForMechanic).toHaveBeenCalledWith('mechanic-1');
    });

    it('ignores the sub-path echo of our own logout (suppressed)', async () => {
      hoisted.mockFindMechanicById.mockResolvedValue({ id: 'mechanic-1' });
      hoisted.mockRedisGet.mockResolvedValue('1');

      const service = new MechanicAuthService();
      await service.handleBackchannelLogout({ sub: 'mechanic-1' });

      expect(hoisted.mockRevokeAllForMechanic).not.toHaveBeenCalled();
    });

    it('does nothing when no local mechanic matches the sub', async () => {
      hoisted.mockFindMechanicById.mockResolvedValue(null);

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const service = new MechanicAuthService();
      await service.handleBackchannelLogout({ sub: 'unknown-sub' });

      expect(hoisted.mockRevokeAllForMechanic).not.toHaveBeenCalled();
      warnSpy.mockRestore();
    });

    it('warns and does nothing when neither sid nor sub is present', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const service = new MechanicAuthService();
      await service.handleBackchannelLogout({});

      expect(hoisted.mockRevokeAllForMechanic).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('no matching session'));
      warnSpy.mockRestore();
    });

    it('treats a synchronous redis failure during suppression-check as not suppressed', async () => {
      hoisted.mockFindByAuthentikSid.mockResolvedValue({
        id: 'session-b',
        mechanicId: 'mechanic-1',
        status: 'success',
      });
      hoisted.mockRedisGet.mockImplementationOnce(() => {
        throw new Error('redis down');
      });

      const service = new MechanicAuthService();
      await service.handleBackchannelLogout({ sid: 'sid-b' });

      expect(hoisted.mockSessionRevoke).toHaveBeenCalledWith('session-b');
    });
  });

  describe('buildOAuthUrl', () => {
    it('stores an oauth nonce in redis and builds the authorize URL', async () => {
      const service = new MechanicAuthService();
      const url = await service.buildOAuthUrl('device-1', 'cookie-token-1');

      expect(hoisted.mockRedisSet).toHaveBeenCalledWith(
        'oauth:nonce:cookie-token-1',
        expect.any(String),
        'EX',
        300,
      );
      expect(hoisted.mockBuildAuthUrl).toHaveBeenCalledWith('device-1', expect.any(String));
      expect(url).toBe('https://authentik.example.com/authorize');
    });
  });

  describe('handleOAuthCallback', () => {
    const buildState = (deviceId: string, nonce: string) =>
      Buffer.from(JSON.stringify({ deviceId, nonce })).toString('base64url');

    beforeEach(() => {
      hoisted.mockExchangeCode.mockResolvedValue({
        accessToken: 'access-1',
        refreshToken: 'refresh-1',
        expiresIn: 900,
        preferredUsername: '15551234567',
        authentikPk: 'authentik-pk-1',
        sessionUuid: 'sess-uuid-1',
      });
    });

    it('throws INVALID_STATE when the cookie token is missing', async () => {
      const state = buildState('device-1', 'nonce-1');
      const service = new MechanicAuthService();

      await expect(service.handleOAuthCallback('code-1', state, {})).rejects.toMatchObject({
        code: 'INVALID_STATE',
        statusCode: 400,
      });
    });

    it('throws INVALID_STATE when the stored nonce does not match', async () => {
      hoisted.mockRedisGet.mockResolvedValue('different-nonce');
      const state = buildState('device-1', 'nonce-1');

      const service = new MechanicAuthService();
      await expect(
        service.handleOAuthCallback('code-1', state, { cookieToken: 'cookie-1' }),
      ).rejects.toMatchObject({ code: 'INVALID_STATE', statusCode: 400 });
    });

    it('falls back to a random deviceId when the state cannot be parsed', async () => {
      hoisted.mockFindByPhone.mockResolvedValue(null);

      const service = new MechanicAuthService();
      const result = await service.handleOAuthCallback('code-1', 'not-valid-base64json!!', {
        cookieToken: 'cookie-1',
      });

      expect(result.isNewUser).toBe(true);
      expect(hoisted.mockFindOrCreateDevice).toHaveBeenCalledWith(
        'new-mechanic-id',
        expect.any(String),
        expect.any(Object),
      );
    });

    it('consumes the nonce and uses the decoded deviceId on success', async () => {
      hoisted.mockRedisGet.mockResolvedValue('nonce-1');
      const state = buildState('device-from-state', 'nonce-1');

      const service = new MechanicAuthService();
      await service.handleOAuthCallback('code-1', state, { cookieToken: 'cookie-1' });

      expect(hoisted.mockRedisDel).toHaveBeenCalledWith('oauth:nonce:cookie-1');
      expect(hoisted.mockFindOrCreateDevice).toHaveBeenCalledWith(
        'new-mechanic-id',
        'device-from-state',
        expect.any(Object),
      );
    });

    it('generates a random deviceId when the decoded state omits one', async () => {
      hoisted.mockRedisGet.mockResolvedValue('nonce-1');
      const state = Buffer.from(JSON.stringify({ nonce: 'nonce-1' })).toString('base64url');

      const service = new MechanicAuthService();
      await service.handleOAuthCallback('code-1', state, { cookieToken: 'cookie-1' });

      expect(hoisted.mockFindOrCreateDevice).toHaveBeenCalledWith(
        'new-mechanic-id',
        expect.any(String),
        expect.any(Object),
      );
    });

    it('throws OAUTH_ERROR when exchangeCode fails with an Error', async () => {
      hoisted.mockExchangeCode.mockRejectedValue(new Error('exchange failed'));
      hoisted.mockRedisGet.mockResolvedValue('nonce-1');
      const state = buildState('device-1', 'nonce-1');

      const service = new MechanicAuthService();
      await expect(
        service.handleOAuthCallback('code-1', state, { cookieToken: 'cookie-1' }),
      ).rejects.toMatchObject({ code: 'OAUTH_ERROR', statusCode: 502, message: 'exchange failed' });
    });

    it('throws OAUTH_ERROR with a default message when exchangeCode rejects a non-Error', async () => {
      hoisted.mockExchangeCode.mockRejectedValue('plain failure');
      hoisted.mockRedisGet.mockResolvedValue('nonce-1');
      const state = buildState('device-1', 'nonce-1');

      const service = new MechanicAuthService();
      await expect(
        service.handleOAuthCallback('code-1', state, { cookieToken: 'cookie-1' }),
      ).rejects.toMatchObject({ code: 'OAUTH_ERROR', statusCode: 502 });
    });

    it('throws OAUTH_ERROR 400 when the resolved phone is not valid E.164', async () => {
      hoisted.mockExchangeCode.mockResolvedValue({
        accessToken: 'access-1',
        refreshToken: 'refresh-1',
        expiresIn: 900,
        preferredUsername: 'not-a-phone-number!!!',
        authentikPk: 'authentik-pk-1',
      });
      hoisted.mockRedisGet.mockResolvedValue('nonce-1');
      const state = buildState('device-1', 'nonce-1');

      const service = new MechanicAuthService();
      await expect(
        service.handleOAuthCallback('code-1', state, { cookieToken: 'cookie-1' }),
      ).rejects.toMatchObject({ code: 'OAUTH_ERROR', statusCode: 400 });
    });

    it('registers a new mechanic via OAuth and returns state=register', async () => {
      hoisted.mockRedisGet.mockResolvedValue('nonce-1');
      const state = buildState('device-1', 'nonce-1');

      const service = new MechanicAuthService();
      const result = await service.handleOAuthCallback('code-1', state, {
        cookieToken: 'cookie-1',
        ipAddress: '1.2.3.4',
        userAgent: 'ua',
      });

      expect(result.isNewUser).toBe(true);
      expect(result.state).toBe('register');
      expect(hoisted.mockCreateWithPhone).toHaveBeenCalledWith('+15551234567', 'phone');
      expect(hoisted.mockCreateFreelanceProfile).toHaveBeenCalledWith('new-mechanic-id');
      expect(hoisted.mockCreateOrUpdate).toHaveBeenCalledWith('phone', '+15551234567', {
        mechanicId: 'new-mechanic-id',
      });
    });

    it('updates the login type for an existing mechanic on a different provider', async () => {
      hoisted.mockFindByPhone.mockResolvedValue({
        id: 'mechanic-existing',
        phoneNumber: '+15551234567',
        loginType: 'telegram',
        authentikUserId: 'authentik-1',
      });
      hoisted.mockRedisGet.mockResolvedValue('nonce-1');
      const state = buildState('device-1', 'nonce-1');

      const service = new MechanicAuthService();
      await service.handleOAuthCallback('code-1', state, { cookieToken: 'cookie-1' });

      expect(hoisted.mockUpdateLoginType).toHaveBeenCalledWith('mechanic-existing', 'phone');
    });

    it('ends the previous Authentik session for the same mechanic+device before issuing new tokens', async () => {
      hoisted.mockFindByPhone.mockResolvedValue({
        id: 'mechanic-existing',
        phoneNumber: '+15551234567',
        loginType: 'phone',
        authentikUserId: 'authentik-1',
      });
      hoisted.mockFindOrCreateDevice.mockResolvedValue({ id: 'device-1' });
      hoisted.mockFindByMechanicAndDevice.mockResolvedValue({
        refreshToken: 'previous-oauth-refresh',
        authentikSessionUuid: 'previous-ak-session',
      });
      hoisted.mockRedisGet.mockResolvedValue('nonce-1');
      const state = buildState('device-1', 'nonce-1');

      const service = new MechanicAuthService();
      await service.handleOAuthCallback('code-1', state, { cookieToken: 'cookie-1' });

      expect(hoisted.mockEndSession).toHaveBeenCalledWith({
        refreshToken: 'previous-oauth-refresh',
        sessionUuid: 'previous-ak-session',
      });
    });

    it('treats a previous session with no stored refreshToken/authentikSessionUuid as undefined when ending it', async () => {
      hoisted.mockFindOrCreateDevice.mockResolvedValue({ id: 'device-1' });
      hoisted.mockFindByMechanicAndDevice.mockResolvedValue({});
      hoisted.mockRedisGet.mockResolvedValue('nonce-1');
      const state = buildState('device-1', 'nonce-1');

      const service = new MechanicAuthService();
      await service.handleOAuthCallback('code-1', state, { cookieToken: 'cookie-1' });

      expect(hoisted.mockEndSession).toHaveBeenCalledWith({
        refreshToken: undefined,
        sessionUuid: undefined,
      });
    });

    it('does not update loginType when it is already phone', async () => {
      hoisted.mockFindByPhone.mockResolvedValue({
        id: 'mechanic-existing',
        phoneNumber: '+15551234567',
        loginType: 'phone',
        authentikUserId: 'authentik-1',
      });
      hoisted.mockRedisGet.mockResolvedValue('nonce-1');
      const state = buildState('device-1', 'nonce-1');

      const service = new MechanicAuthService();
      await service.handleOAuthCallback('code-1', state, { cookieToken: 'cookie-1' });

      expect(hoisted.mockUpdateLoginType).not.toHaveBeenCalled();
    });

    it('provisions the mechanic in Authentik when authentikUserId is missing', async () => {
      hoisted.mockFindByPhone.mockResolvedValue({
        id: 'mechanic-unprovisioned',
        phoneNumber: '+15551234567',
        loginType: 'phone',
        authentikUserId: null,
      });
      hoisted.mockRedisGet.mockResolvedValue('nonce-1');
      const state = buildState('device-1', 'nonce-1');

      const service = new MechanicAuthService();
      await service.handleOAuthCallback('code-1', state, { cookieToken: 'cookie-1' });

      expect(hoisted.mockProvisionMechanic).toHaveBeenCalledWith(
        '+15551234567',
        'mechanic-unprovisioned',
      );
    });

    it('throws PROVISIONING_FAILED when provisioning yields no authentikUserId', async () => {
      hoisted.mockFindByPhone.mockResolvedValue({
        id: 'mechanic-unprovisioned',
        phoneNumber: '+15551234567',
        loginType: 'phone',
        authentikUserId: null,
      });
      hoisted.mockProvisionMechanic.mockResolvedValue({ authentikUserId: '' });
      hoisted.mockRedisGet.mockResolvedValue('nonce-1');
      const state = buildState('device-1', 'nonce-1');

      const service = new MechanicAuthService();
      await expect(
        service.handleOAuthCallback('code-1', state, { cookieToken: 'cookie-1' }),
      ).rejects.toMatchObject({ code: 'PROVISIONING_FAILED', statusCode: 503 });
    });

    it('throws AUTHENTIK_ERROR when getTokensForUser fails during OAuth callback', async () => {
      hoisted.mockFindByPhone.mockResolvedValue({
        id: 'mechanic-existing',
        phoneNumber: '+15551234567',
        loginType: 'phone',
        authentikUserId: 'authentik-1',
      });
      hoisted.mockGetTokensForUser.mockRejectedValue(new Error('token mint failed'));
      hoisted.mockRedisGet.mockResolvedValue('nonce-1');
      const state = buildState('device-1', 'nonce-1');

      const service = new MechanicAuthService();
      await expect(
        service.handleOAuthCallback('code-1', state, { cookieToken: 'cookie-1' }),
      ).rejects.toMatchObject({ code: 'AUTHENTIK_ERROR', statusCode: 503 });
    });

    it('throws AUTHENTIK_ERROR with a default message when getTokensForUser rejects a non-Error', async () => {
      hoisted.mockFindByPhone.mockResolvedValue({
        id: 'mechanic-existing',
        phoneNumber: '+15551234567',
        loginType: 'phone',
        authentikUserId: 'authentik-1',
      });
      hoisted.mockGetTokensForUser.mockRejectedValue('plain failure');
      hoisted.mockRedisGet.mockResolvedValue('nonce-1');
      const state = buildState('device-1', 'nonce-1');

      const service = new MechanicAuthService();
      await expect(
        service.handleOAuthCallback('code-1', state, { cookieToken: 'cookie-1' }),
      ).rejects.toMatchObject({
        code: 'AUTHENTIK_ERROR',
        statusCode: 503,
        message: 'Failed to obtain tokens from identity provider',
      });
    });

    it('logs in an existing mechanic via OAuth and returns state=login', async () => {
      hoisted.mockFindByPhone.mockResolvedValue({
        id: 'mechanic-existing',
        phoneNumber: '+15551234567',
        loginType: 'phone',
        authentikUserId: 'authentik-1',
      });
      hoisted.mockRedisGet.mockResolvedValue('nonce-1');
      const state = buildState('device-1', 'nonce-1');

      const service = new MechanicAuthService();
      const result = await service.handleOAuthCallback('code-1', state, {
        cookieToken: 'cookie-1',
      });

      expect(result.isNewUser).toBe(false);
      expect(result.state).toBe('login');
      expect(hoisted.mockCreateWithPhone).not.toHaveBeenCalled();
    });

    it('returns state=register via OAuth for an existing mechanic who has not finished the profile step', async () => {
      hoisted.mockIsProfileCompleted.mockResolvedValue(false);
      hoisted.mockEnsureVerificationRecord.mockResolvedValue(false);
      hoisted.mockFindByPhone.mockResolvedValue({
        id: 'mechanic-existing',
        phoneNumber: '+15551234567',
        loginType: 'phone',
        authentikUserId: 'authentik-1',
      });
      hoisted.mockRedisGet.mockResolvedValue('nonce-1');
      const state = buildState('device-1', 'nonce-1');

      const service = new MechanicAuthService();
      const result = await service.handleOAuthCallback('code-1', state, {
        cookieToken: 'cookie-1',
      });

      expect(result.state).toBe('register');
      expect(result.isNewUser).toBe(false);
    });

    it('returns state=resume_onboarding via OAuth for an existing mechanic with a finished profile but skill-service/verify-document not done yet', async () => {
      hoisted.mockIsProfileCompleted.mockResolvedValue(true);
      hoisted.mockEnsureVerificationRecord.mockResolvedValue(false);
      hoisted.mockFindByPhone.mockResolvedValue({
        id: 'mechanic-existing',
        phoneNumber: '+15551234567',
        loginType: 'phone',
        authentikUserId: 'authentik-1',
      });
      hoisted.mockRedisGet.mockResolvedValue('nonce-1');
      const state = buildState('device-1', 'nonce-1');

      const service = new MechanicAuthService();
      const result = await service.handleOAuthCallback('code-1', state, {
        cookieToken: 'cookie-1',
      });

      expect(result.state).toBe('resume_onboarding');
      expect(result.isNewUser).toBe(false);
    });

    it('drops the superseded Authentik token and remembers the new one for OAuth logins', async () => {
      hoisted.mockFindByPhone.mockResolvedValue({
        id: 'mechanic-existing',
        phoneNumber: '+15551234567',
        loginType: 'phone',
        authentikUserId: 'authentik-1',
      });
      hoisted.mockTakeAuthentikTokenPk.mockResolvedValue(21);
      hoisted.mockGetLatestAccessTokenPk.mockResolvedValue(22);
      hoisted.mockRedisGet.mockResolvedValue('nonce-1');
      const state = buildState('device-1', 'nonce-1');

      const service = new MechanicAuthService();
      await service.handleOAuthCallback('code-1', state, { cookieToken: 'cookie-1' });

      expect(hoisted.mockDeleteAccessTokenByPk).toHaveBeenCalledWith(21);
      expect(hoisted.mockRememberAuthentikTokenPk).toHaveBeenCalledWith('session-id', 22, 900);
    });
  });
});
