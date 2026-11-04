import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';

const hoisted = vi.hoisted(() => ({
  mockRequestOtp: vi.fn(async () => ({ requestId: 'req-1' })),
  mockRequestSmsOtp: vi.fn(async () => ({ requestId: 'req-1' })),
  mockVerifyOtp: vi.fn(async () => ({ status: 'success', state: 'verified' })),
  mockVerifySmsOtp: vi.fn(async () => ({ status: 'success', state: 'verified' })),
  mockResendOtp: vi.fn(async () => ({ requestId: 'req-1' })),
  mockRefreshSession: vi.fn(async () => ({
    status: 'success',
    state: 'refresh',
    accessToken: 'new-jwt',
    accessTokenExpiresAt: '2026-08-11 14:00:00',
    refreshToken: 'session-id',
    refreshTokenExpiresAt: '2026-09-11 14:00:00',
  })),
  mockLogout: vi.fn(async () => undefined),
  mockLogoutAllDevices: vi.fn(async () => undefined),
  mockHandleBackchannelLogout: vi.fn(async () => undefined),
  mockVerifyGarageCode: vi.fn(async () => ({ verified: true })),
  mockBuildOAuthUrl: vi.fn(async () => 'https://auth.example.com'),
  mockHandleOAuthCallback: vi.fn(async () => ({ accessToken: 'jwt', refreshToken: 'rt' })),
  mockVerifyLogoutToken: vi.fn(async (): Promise<Record<string, unknown>> => ({})),
}));

vi.mock('../../src/services/mechanicAuthService', () => ({
  MechanicAuthService: vi.fn().mockImplementation(function () {
    return {
      requestOtp: hoisted.mockRequestOtp,
      requestSmsOtp: hoisted.mockRequestSmsOtp,
      verifyOtp: hoisted.mockVerifyOtp,
      verifySmsOtp: hoisted.mockVerifySmsOtp,
      resendOtp: hoisted.mockResendOtp,
      refreshSession: hoisted.mockRefreshSession,
      logout: hoisted.mockLogout,
      logoutAllDevices: hoisted.mockLogoutAllDevices,
      handleBackchannelLogout: hoisted.mockHandleBackchannelLogout,
      buildOAuthUrl: hoisted.mockBuildOAuthUrl,
      handleOAuthCallback: hoisted.mockHandleOAuthCallback,
      verifyGarageCode: hoisted.mockVerifyGarageCode,
    };
  }),
}));

vi.mock('../../src/utils', () => ({
  AuthError: class AuthError extends Error {
    constructor(
      public code: string,
      public statusCode: number,
      message: string,
    ) {
      super(message);
    }
  },
  ErrorCodeUtiles: {
    INVALID_TOKEN: { message: 'Invalid or expired token', code: 'INVALID_TOKEN' },
    INVALID_GARAGE_CODE: { message: 'Invalid garage code', code: 'INVALID_GARAGE_CODE' },
  },
  ApiResponse: {
    success: vi.fn((res: Response, data: unknown, _msg: string, code: string) =>
      res.status(200).json({ status: 'success', code, data }),
    ),
    failure: vi.fn((res: Response, message: string, code: string, status: number) =>
      res.status(status).json({ status: 'failure', message, code }),
    ),
    error: vi.fn((res: Response, message: string, code: string, status: number) =>
      res.status(status).json({ status: 'error', message, code }),
    ),
  },
  verifyLogoutToken: hoisted.mockVerifyLogoutToken,
}));

import { MechanicLoginController } from '../../src/controller/mechanicLoginController';

function makeRes() {
  const json = vi.fn();
  const end = vi.fn();
  const status = vi.fn(() => ({ json, end }));
  const set = vi.fn();
  const cookie = vi.fn();
  const clearCookie = vi.fn();
  return {
    res: { status, set, cookie, clearCookie, json, end } as unknown as Response,
    status,
    json,
    end,
    set,
    cookie,
    clearCookie,
  };
}

describe('MechanicLoginController', () => {
  beforeEach(() => vi.clearAllMocks());

  describe('requestTelegramOtp', () => {
    it('returns 400 when phone is missing', async () => {
      const controller = new MechanicLoginController();
      const req = { body: {} } as unknown as Request;
      const { res, status } = makeRes();

      await controller.requestTelegramOtp(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(hoisted.mockRequestOtp).not.toHaveBeenCalled();
    });

    it('calls authService.requestOtp and returns success', async () => {
      hoisted.mockRequestOtp.mockResolvedValue({ requestId: 'req-1' });

      const controller = new MechanicLoginController();
      const req = { body: { phone: '+855123456789' } } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.requestTelegramOtp(req, res);

      expect(hoisted.mockRequestOtp).toHaveBeenCalledWith('+855123456789', undefined, undefined);
      expect(status).toHaveBeenCalledWith(200);
      expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'REQUEST_OTP_SUCCESS' }));
    });

    it('passes appHash through when provided', async () => {
      hoisted.mockRequestOtp.mockResolvedValue({ requestId: 'req-1' });

      const controller = new MechanicLoginController();
      const req = { body: { phone: '+855123456789', appHash: 'hash-abc' } } as unknown as Request;
      const { res, status } = makeRes();

      await controller.requestTelegramOtp(req, res);

      expect(hoisted.mockRequestOtp).toHaveBeenCalledWith('+855123456789', 'hash-abc', undefined);
      expect(status).toHaveBeenCalledWith(200);
    });

    it('treats a missing request body as an empty object', async () => {
      const controller = new MechanicLoginController();
      const req = {} as unknown as Request;
      const { res, status } = makeRes();

      await controller.requestTelegramOtp(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(hoisted.mockRequestOtp).not.toHaveBeenCalled();
    });

    it('returns the AuthError response when requestOtp throws an AuthError', async () => {
      const { AuthError } = await import('../../src/utils');
      hoisted.mockRequestOtp.mockRejectedValueOnce(
        new AuthError('RATE_LIMITED', 429, 'Too many requests'),
      );

      const controller = new MechanicLoginController();
      const req = { body: { phone: '+855123456789' } } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.requestTelegramOtp(req, res);

      expect(status).toHaveBeenCalledWith(429);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'failure',
          message: 'Too many requests',
          code: 'RATE_LIMITED',
        }),
      );
    });
  });

  describe('requestSmsOtp', () => {
    it('returns 400 when phone is missing', async () => {
      const controller = new MechanicLoginController();
      const req = { body: {} } as unknown as Request;
      const { res, status } = makeRes();

      await controller.requestSmsOtp(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(hoisted.mockRequestSmsOtp).not.toHaveBeenCalled();
    });

    it('calls authService.requestSmsOtp and returns success', async () => {
      hoisted.mockRequestSmsOtp.mockResolvedValue({ requestId: 'req-1' });

      const controller = new MechanicLoginController();
      const req = { body: { phone: '+855123456789' } } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.requestSmsOtp(req, res);

      expect(hoisted.mockRequestSmsOtp).toHaveBeenCalledWith('+855123456789', undefined, undefined);
      expect(status).toHaveBeenCalledWith(200);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'REQUEST_SMS_OTP_SUCCESS' }),
      );
    });

    it('passes appHash through when provided', async () => {
      hoisted.mockRequestSmsOtp.mockResolvedValue({ requestId: 'req-1' });

      const controller = new MechanicLoginController();
      const req = { body: { phone: '+855123456789', appHash: 'hash-abc' } } as unknown as Request;
      const { res, status } = makeRes();

      await controller.requestSmsOtp(req, res);

      expect(hoisted.mockRequestSmsOtp).toHaveBeenCalledWith(
        '+855123456789',
        'hash-abc',
        undefined,
      );
      expect(status).toHaveBeenCalledWith(200);
    });

    it('treats a missing request body as an empty object', async () => {
      const controller = new MechanicLoginController();
      const req = {} as unknown as Request;
      const { res, status } = makeRes();

      await controller.requestSmsOtp(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(hoisted.mockRequestSmsOtp).not.toHaveBeenCalled();
    });

    it('returns 500 and logs when requestSmsOtp throws a generic error', async () => {
      hoisted.mockRequestSmsOtp.mockRejectedValueOnce(new Error('upstream down'));
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      const controller = new MechanicLoginController();
      const req = { body: { phone: '+855123456789' } } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.requestSmsOtp(req, res);

      expect(status).toHaveBeenCalledWith(500);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'error',
          message: 'upstream down',
          code: 'INTERNAL_SERVER_ERROR',
        }),
      );
      expect(consoleSpy).toHaveBeenCalledWith(expect.any(Error));

      consoleSpy.mockRestore();
    });
  });

  describe('verifyTelegramOtp', () => {
    it('returns 400 when code is missing', async () => {
      const controller = new MechanicLoginController();
      const req = { body: { phone: '+855123456789' } } as unknown as Request;
      const { res, status } = makeRes();

      await controller.verifyTelegramOtp(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(hoisted.mockVerifyOtp).not.toHaveBeenCalled();
    });

    it('returns 400 when neither phone nor requestId is provided', async () => {
      const controller = new MechanicLoginController();
      const req = { body: { code: '123456' } } as unknown as Request;
      const { res, status } = makeRes();

      await controller.verifyTelegramOtp(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(hoisted.mockVerifyOtp).not.toHaveBeenCalled();
    });

    it('returns 400 VALIDATION_ERROR when the service-code header is missing', async () => {
      const controller = new MechanicLoginController();
      const req = {
        body: { phone: '+855123456789', code: '123456' },
        ip: '127.0.0.1',
        get: vi.fn(() => undefined),
        headers: {},
      } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.verifyTelegramOtp(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          code: 'VALIDATION_ERROR',
          message: 'service-code header is required',
        }),
      );
      expect(hoisted.mockVerifyOtp).not.toHaveBeenCalled();
    });

    it('calls verifyOtp with phone and code', async () => {
      hoisted.mockVerifyOtp.mockResolvedValue({ status: 'success', state: 'verified' });

      const controller = new MechanicLoginController();
      const req = {
        body: { phone: '+855123456789', code: '123456' },
        ip: '127.0.0.1',
        get: vi.fn(() => undefined),
        headers: { 'service-code': 'booking' },
      } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.verifyTelegramOtp(req, res);

      expect(hoisted.mockVerifyOtp).toHaveBeenCalledWith(
        expect.objectContaining({
          phone: '+855123456789',
          code: '123456',
        }),
      );
      expect(status).toHaveBeenCalledWith(200);
      expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'OTP_VERIFY_SUCCESS' }));
    });

    it('treats a missing request body as an empty object (400)', async () => {
      const controller = new MechanicLoginController();
      const req = {} as unknown as Request;
      const { res, status } = makeRes();

      await controller.verifyTelegramOtp(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(hoisted.mockVerifyOtp).not.toHaveBeenCalled();
    });

    it('verifies using requestId alone (no phone) and forwards deviceId', async () => {
      hoisted.mockVerifyOtp.mockResolvedValue({ status: 'success', state: 'verified' });

      const controller = new MechanicLoginController();
      const req = {
        body: { requestId: 'req-9', code: '123456', deviceId: 'device-1' },
        ip: '127.0.0.1',
        get: vi.fn(() => undefined),
        headers: { 'service-code': 'booking' },
      } as unknown as Request;
      const { res, status } = makeRes();

      await controller.verifyTelegramOtp(req, res);

      expect(hoisted.mockVerifyOtp).toHaveBeenCalledWith(
        expect.objectContaining({
          phone: undefined,
          requestId: 'req-9',
          code: '123456',
          clientDeviceId: 'device-1',
        }),
      );
      expect(status).toHaveBeenCalledWith(200);
    });

    it('returns the AuthError response when verifyOtp throws an AuthError', async () => {
      const { AuthError } = await import('../../src/utils');
      hoisted.mockVerifyOtp.mockRejectedValueOnce(
        new AuthError('OTP_INVALID', 400, 'Invalid or expired code'),
      );

      const controller = new MechanicLoginController();
      const req = {
        body: { phone: '+855123456789', code: 'wrong' },
        ip: '127.0.0.1',
        get: vi.fn(() => undefined),
        headers: { 'service-code': 'booking' },
      } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.verifyTelegramOtp(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'failure',
          message: 'Invalid or expired code',
          code: 'OTP_INVALID',
        }),
      );
    });

    it('falls back to x-forwarded-for when req.ip is absent', async () => {
      hoisted.mockVerifyOtp.mockResolvedValue({ status: 'success', state: 'verified' });

      const controller = new MechanicLoginController();
      const req = {
        body: { phone: '+855123456789', code: '123456' },
        ip: undefined,
        get: vi.fn(() => 'some-agent'),
        headers: { 'x-forwarded-for': '10.0.0.5', 'service-code': 'booking' },
      } as unknown as Request;
      const { res } = makeRes();

      await controller.verifyTelegramOtp(req, res);

      expect(hoisted.mockVerifyOtp).toHaveBeenCalledWith(
        expect.objectContaining({ ipAddress: '10.0.0.5', userAgent: 'some-agent' }),
      );
    });

    it('falls back to undefined ipAddress when neither req.ip nor x-forwarded-for is present', async () => {
      hoisted.mockVerifyOtp.mockResolvedValue({ status: 'success', state: 'verified' });

      const controller = new MechanicLoginController();
      const req = {
        body: { phone: '+855123456789', code: '123456' },
        ip: undefined,
        get: vi.fn(() => undefined),
        headers: { 'service-code': 'booking' },
      } as unknown as Request;
      const { res } = makeRes();

      await controller.verifyTelegramOtp(req, res);

      expect(hoisted.mockVerifyOtp).toHaveBeenCalledWith(
        expect.objectContaining({ ipAddress: undefined, userAgent: undefined }),
      );
    });
  });

  describe('verifySmsOtp', () => {
    it('returns 400 when code is missing', async () => {
      const controller = new MechanicLoginController();
      const req = { body: { phone: '+855123456789' } } as unknown as Request;
      const { res, status } = makeRes();

      await controller.verifySmsOtp(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(hoisted.mockVerifySmsOtp).not.toHaveBeenCalled();
    });

    it('returns 400 VALIDATION_ERROR when the service-code header is missing', async () => {
      const controller = new MechanicLoginController();
      const req = {
        body: { phone: '+855123456789', code: '123456' },
        ip: '127.0.0.1',
        get: vi.fn(() => undefined),
        headers: {},
      } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.verifySmsOtp(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          code: 'VALIDATION_ERROR',
          message: 'service-code header is required',
        }),
      );
      expect(hoisted.mockVerifySmsOtp).not.toHaveBeenCalled();
    });

    it('calls verifySmsOtp with phone and code', async () => {
      hoisted.mockVerifySmsOtp.mockResolvedValue({ status: 'success', state: 'verified' });

      const controller = new MechanicLoginController();
      const req = {
        body: { phone: '+855123456789', code: '123456' },
        ip: '127.0.0.1',
        get: vi.fn(() => undefined),
        headers: { 'service-code': 'booking' },
      } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.verifySmsOtp(req, res);

      expect(hoisted.mockVerifySmsOtp).toHaveBeenCalledWith(
        expect.objectContaining({
          phone: '+855123456789',
          code: '123456',
        }),
      );
      expect(status).toHaveBeenCalledWith(200);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'SMS_OTP_VERIFY_SUCCESS' }),
      );
    });

    it('returns 500 and logs when verifySmsOtp throws a generic error', async () => {
      hoisted.mockVerifySmsOtp.mockRejectedValueOnce(new Error('service unavailable'));
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      const controller = new MechanicLoginController();
      const req = {
        body: { phone: '+855123456789', code: '123456' },
        ip: '127.0.0.1',
        get: vi.fn(() => undefined),
        headers: { 'service-code': 'booking' },
      } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.verifySmsOtp(req, res);

      expect(status).toHaveBeenCalledWith(500);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'error',
          message: 'service unavailable',
          code: 'INTERNAL_SERVER_ERROR',
        }),
      );

      consoleSpy.mockRestore();
    });
  });

  describe('resendOtp', () => {
    it('returns 400 when phone is missing', async () => {
      const controller = new MechanicLoginController();
      const req = { body: {} } as unknown as Request;
      const { res, status } = makeRes();

      await controller.resendOtp(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(hoisted.mockResendOtp).not.toHaveBeenCalled();
    });

    it('treats a missing request body as an empty object', async () => {
      const controller = new MechanicLoginController();
      const req = {} as unknown as Request;
      const { res, status } = makeRes();

      await controller.resendOtp(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(hoisted.mockResendOtp).not.toHaveBeenCalled();
    });

    it('calls authService.resendOtp and returns success', async () => {
      hoisted.mockResendOtp.mockResolvedValue({ requestId: 'req-1' });

      const controller = new MechanicLoginController();
      const req = { body: { phone: '+855123456789' } } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.resendOtp(req, res);

      expect(hoisted.mockResendOtp).toHaveBeenCalledWith('+855123456789', undefined, undefined);
      expect(status).toHaveBeenCalledWith(200);
      expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'RESEND_OTP_SUCCESS' }));
    });

    it('passes appHash through when provided', async () => {
      hoisted.mockResendOtp.mockResolvedValue({ requestId: 'req-1' });

      const controller = new MechanicLoginController();
      const req = {
        body: { phone: '+855123456789', appHash: 'hash-abc' },
      } as unknown as Request;
      const { res, status } = makeRes();

      await controller.resendOtp(req, res);

      expect(hoisted.mockResendOtp).toHaveBeenCalledWith('+855123456789', 'hash-abc', undefined);
      expect(status).toHaveBeenCalledWith(200);
    });

    it('returns 500 and logs when resendOtp throws a generic error', async () => {
      hoisted.mockResendOtp.mockRejectedValueOnce(new Error('telegram down'));
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      const controller = new MechanicLoginController();
      const req = { body: { phone: '+855123456789' } } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.resendOtp(req, res);

      expect(status).toHaveBeenCalledWith(500);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'error',
          message: 'telegram down',
          code: 'INTERNAL_SERVER_ERROR',
        }),
      );

      consoleSpy.mockRestore();
    });

    it('returns 500 with a generic message when a non-Error value is thrown', async () => {
      hoisted.mockResendOtp.mockRejectedValueOnce('boom');
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      const controller = new MechanicLoginController();
      const req = { body: { phone: '+855123456789' } } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.resendOtp(req, res);

      expect(status).toHaveBeenCalledWith(500);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'error',
          message: 'Internal server error',
          code: 'INTERNAL_SERVER_ERROR',
        }),
      );

      consoleSpy.mockRestore();
    });
  });

  describe('verifyGarageCode', () => {
    it('returns 400 when garageCode is missing', async () => {
      const controller = new MechanicLoginController();
      const req = { body: {} } as unknown as Request;
      const { res, status } = makeRes();

      await controller.verifyGarageCode(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(hoisted.mockVerifyGarageCode).not.toHaveBeenCalled();
    });

    it('calls verifyGarageCode and returns success', async () => {
      hoisted.mockVerifyGarageCode.mockResolvedValue({ verified: true });

      const controller = new MechanicLoginController();
      const req = { body: { garageCode: 'GARAGE-123' } } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.verifyGarageCode(req, res);

      expect(hoisted.mockVerifyGarageCode).toHaveBeenCalledWith('GARAGE-123');
      expect(status).toHaveBeenCalledWith(200);
      expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'GARAGE_VERIFY_SUCCESS' }));
    });

    it('treats a missing request body as an empty object', async () => {
      const controller = new MechanicLoginController();
      const req = {} as unknown as Request;
      const { res, status } = makeRes();

      await controller.verifyGarageCode(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(hoisted.mockVerifyGarageCode).not.toHaveBeenCalled();
    });

    it('returns the AuthError response when verifyGarageCode throws an AuthError', async () => {
      const { AuthError } = await import('../../src/utils');
      hoisted.mockVerifyGarageCode.mockRejectedValueOnce(
        new AuthError('INVALID_GARAGE_CODE', 400, 'Invalid garage code'),
      );

      const controller = new MechanicLoginController();
      const req = { body: { garageCode: 'BAD-CODE' } } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.verifyGarageCode(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'failure',
          message: 'Invalid garage code',
          code: 'INVALID_GARAGE_CODE',
        }),
      );
    });
  });

  describe('authStart', () => {
    it('generates auth URL and sets cookie', async () => {
      hoisted.mockBuildOAuthUrl.mockResolvedValue('https://auth.example.com');

      const controller = new MechanicLoginController();
      const req = { query: {} } as unknown as Request;
      const { res, status, json, cookie } = makeRes();

      await controller.authStart(req, res);

      expect(hoisted.mockBuildOAuthUrl).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(String),
      );
      expect(cookie).toHaveBeenCalledWith(
        'oauth_session',
        expect.any(String),
        expect.objectContaining({
          httpOnly: true,
          sameSite: 'lax',
          maxAge: 5 * 60 * 1000,
        }),
      );
      expect(status).toHaveBeenCalledWith(200);
      expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'OAUTH_START' }));
    });

    it('uses the deviceId from the query string when provided', async () => {
      hoisted.mockBuildOAuthUrl.mockResolvedValue('https://auth.example.com');

      const controller = new MechanicLoginController();
      const req = { query: { deviceId: 'device-xyz' } } as unknown as Request;
      const { res } = makeRes();

      await controller.authStart(req, res);

      expect(hoisted.mockBuildOAuthUrl).toHaveBeenCalledWith('device-xyz', expect.any(String));
    });

    it('returns 500 and logs when buildOAuthUrl throws a generic error', async () => {
      hoisted.mockBuildOAuthUrl.mockRejectedValueOnce(new Error('oauth provider down'));
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      const controller = new MechanicLoginController();
      const req = { query: {} } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.authStart(req, res);

      expect(status).toHaveBeenCalledWith(500);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'error',
          message: 'oauth provider down',
          code: 'INTERNAL_SERVER_ERROR',
        }),
      );

      consoleSpy.mockRestore();
    });
  });

  describe('authCallback', () => {
    it('returns 400 when error is present in query', async () => {
      const controller = new MechanicLoginController();
      const req = {
        query: { error: 'access_denied', error_description: 'User denied' },
        cookies: {},
      } as unknown as Request;
      const { res, status } = makeRes();

      await controller.authCallback(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(hoisted.mockHandleOAuthCallback).not.toHaveBeenCalled();
    });

    it('returns 400 when code or state is missing', async () => {
      const controller = new MechanicLoginController();
      const req = {
        query: {},
        cookies: { oauth_session: 'cookie-token' },
      } as unknown as Request;
      const { res, status } = makeRes();

      await controller.authCallback(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(hoisted.mockHandleOAuthCallback).not.toHaveBeenCalled();
    });

    it('clears cookie and calls handleOAuthCallback', async () => {
      hoisted.mockHandleOAuthCallback.mockResolvedValue({
        accessToken: 'jwt',
        refreshToken: 'rt',
      });

      const controller = new MechanicLoginController();
      const req = {
        query: { code: 'auth-code', state: 'state-123' },
        cookies: { oauth_session: 'cookie-token' },
        ip: '127.0.0.1',
        get: vi.fn(() => undefined),
        headers: {},
      } as unknown as Request;
      const { res, status, json, clearCookie } = makeRes();

      await controller.authCallback(req, res);

      expect(clearCookie).toHaveBeenCalledWith('oauth_session');
      expect(hoisted.mockHandleOAuthCallback).toHaveBeenCalledWith(
        'auth-code',
        'state-123',
        expect.objectContaining({
          cookieToken: 'cookie-token',
        }),
      );
      expect(status).toHaveBeenCalledWith(200);
      expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'OAUTH_LOGIN_SUCCESS' }));
    });

    it('falls back to the raw error code when error_description is absent', async () => {
      const controller = new MechanicLoginController();
      const req = {
        query: { error: 'access_denied' },
        cookies: {},
      } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.authCallback(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'failure',
          message: 'access_denied',
          code: 'OAUTH_DENIED',
        }),
      );
    });

    it('returns the AuthError response when handleOAuthCallback throws an AuthError', async () => {
      const { AuthError } = await import('../../src/utils');
      hoisted.mockHandleOAuthCallback.mockRejectedValueOnce(
        new AuthError('OAUTH_STATE_MISMATCH', 400, 'State mismatch'),
      );

      const controller = new MechanicLoginController();
      const req = {
        query: { code: 'auth-code', state: 'state-123' },
        cookies: {},
        ip: '127.0.0.1',
        get: vi.fn(() => undefined),
        headers: {},
      } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.authCallback(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'failure',
          message: 'State mismatch',
          code: 'OAUTH_STATE_MISMATCH',
        }),
      );
    });
  });

  describe('refreshSession', () => {
    it('returns 401 when req.auth is missing', async () => {
      const controller = new MechanicLoginController();
      const req = { body: {} } as unknown as Request;
      const { res, status } = makeRes();

      await controller.refreshSession(req, res);

      expect(status).toHaveBeenCalledWith(401);
      expect(hoisted.mockRefreshSession).not.toHaveBeenCalled();
    });

    it('uses req.auth.sessionId and ignores body refresh token', async () => {
      const controller = new MechanicLoginController();
      const req = {
        auth: { sessionId: 'session-1', sub: 'mech-1' },
        body: { accessToken: 'body-jwt' },
      } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.refreshSession(req, res);

      expect(hoisted.mockRefreshSession).toHaveBeenCalledWith('session-1', 'body-jwt');
      expect(status).toHaveBeenCalledWith(200);
      expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'TOKEN_REFRESH_SUCCESS' }));
    });

    it('passes undefined accessToken when body value is not a string', async () => {
      const controller = new MechanicLoginController();
      const req = {
        auth: { sessionId: 'session-1', sub: 'mech-1' },
        body: { accessToken: { $ne: null } },
      } as unknown as Request;
      const { res } = makeRes();

      await controller.refreshSession(req, res);

      expect(hoisted.mockRefreshSession).toHaveBeenCalledWith('session-1', undefined);
    });

    it('treats a missing request body as an empty object', async () => {
      const controller = new MechanicLoginController();
      const req = {
        auth: { sessionId: 'session-1', sub: 'mech-1' },
      } as unknown as Request;
      const { res, status } = makeRes();

      await controller.refreshSession(req, res);

      expect(hoisted.mockRefreshSession).toHaveBeenCalledWith('session-1', undefined);
      expect(status).toHaveBeenCalledWith(200);
    });

    it('returns 500 and logs when refreshSession throws a generic error', async () => {
      hoisted.mockRefreshSession.mockRejectedValueOnce(new Error('session store down'));
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      const controller = new MechanicLoginController();
      const req = {
        auth: { sessionId: 'session-1', sub: 'mech-1' },
        body: {},
      } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.refreshSession(req, res);

      expect(status).toHaveBeenCalledWith(500);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'error',
          message: 'session store down',
          code: 'INTERNAL_SERVER_ERROR',
        }),
      );

      consoleSpy.mockRestore();
    });
  });

  describe('logout', () => {
    it('returns 401 when req.auth is missing', async () => {
      const controller = new MechanicLoginController();
      const req = { body: {}, headers: {} } as unknown as Request;
      const { res, status } = makeRes();

      await controller.logout(req, res);

      expect(status).toHaveBeenCalledWith(401);
      expect(hoisted.mockLogout).not.toHaveBeenCalled();
    });

    it('passes sessionId, bearer token, and body accessToken', async () => {
      const controller = new MechanicLoginController();
      const req = {
        auth: { sessionId: 'session-1', sub: 'mech-1' },
        headers: { authorization: 'Bearer some.jwt.token' },
        body: { accessToken: 'body-jwt' },
      } as unknown as Request;
      const { res, status } = makeRes();

      await controller.logout(req, res);

      expect(hoisted.mockLogout).toHaveBeenCalledWith('session-1', 'some.jwt.token', 'body-jwt');
      expect(status).toHaveBeenCalledWith(200);
    });

    it('treats a missing request body as an empty object', async () => {
      const controller = new MechanicLoginController();
      const req = {
        auth: { sessionId: 'session-1', sub: 'mech-1' },
        headers: {},
      } as unknown as Request;
      const { res, status } = makeRes();

      await controller.logout(req, res);

      expect(hoisted.mockLogout).toHaveBeenCalledWith('session-1', undefined, undefined);
      expect(status).toHaveBeenCalledWith(200);
    });

    it('returns the AuthError response when logout throws an AuthError', async () => {
      const { AuthError } = await import('../../src/utils');
      hoisted.mockLogout.mockRejectedValueOnce(
        new AuthError('SESSION_NOT_FOUND', 404, 'Session not found'),
      );

      const controller = new MechanicLoginController();
      const req = {
        auth: { sessionId: 'session-1', sub: 'mech-1' },
        headers: {},
        body: {},
      } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.logout(req, res);

      expect(status).toHaveBeenCalledWith(404);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'failure',
          message: 'Session not found',
          code: 'SESSION_NOT_FOUND',
        }),
      );
    });
  });

  describe('logoutAll', () => {
    it('delegates to logoutAllDevices with same argument shape', async () => {
      const controller = new MechanicLoginController();
      const req = {
        auth: { sessionId: 'session-1', sub: 'mech-1' },
        headers: { authorization: 'Bearer some.jwt.token' },
        body: {},
      } as unknown as Request;
      const { res, json } = makeRes();

      await controller.logoutAll(req, res);

      expect(hoisted.mockLogoutAllDevices).toHaveBeenCalledWith(
        'session-1',
        'some.jwt.token',
        undefined,
      );
      expect(hoisted.mockLogout).not.toHaveBeenCalled();
      expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'LOGOUT_ALL_SUCCESS' }));
    });
  });

  describe('backchannelLogout', () => {
    it('returns 400 when logout_token is missing', async () => {
      const controller = new MechanicLoginController();
      const req = { body: {}, headers: {} } as unknown as Request;
      const { res, status } = makeRes();

      await controller.backchannelLogout(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(hoisted.mockVerifyLogoutToken).not.toHaveBeenCalled();
      expect(hoisted.mockHandleBackchannelLogout).not.toHaveBeenCalled();
    });

    it('returns 400 when logout_token verification fails', async () => {
      hoisted.mockVerifyLogoutToken.mockRejectedValue(new Error('bad signature'));
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const controller = new MechanicLoginController();
      const req = { body: { logout_token: 'tampered.jwt' }, headers: {} } as unknown as Request;
      const { res, status } = makeRes();

      await controller.backchannelLogout(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(hoisted.mockHandleBackchannelLogout).not.toHaveBeenCalled();

      warnSpy.mockRestore();
    });

    it('calls handleBackchannelLogout with sub and returns 200', async () => {
      hoisted.mockVerifyLogoutToken.mockResolvedValue({ sub: 'hashed-sub-abc' });

      const controller = new MechanicLoginController();
      const req = { body: { logout_token: 'valid.jwt' }, headers: {} } as unknown as Request;
      const { res, status, end } = makeRes();

      await controller.backchannelLogout(req, res);

      expect(hoisted.mockVerifyLogoutToken).toHaveBeenCalledWith(
        'valid.jwt',
        process.env.AUTHENTIK_MECHANIC_FREELAND_CLIENT_ID,
        expect.stringContaining('/application/o/'),
      );
      expect(hoisted.mockHandleBackchannelLogout).toHaveBeenCalledWith({
        sub: 'hashed-sub-abc',
        sid: undefined,
      });
      expect(status).toHaveBeenCalledWith(200);
      expect(end).toHaveBeenCalled();
    });

    it('passes sid through for sid-only token', async () => {
      hoisted.mockVerifyLogoutToken.mockResolvedValue({ sid: 'some-sid' });

      const controller = new MechanicLoginController();
      const req = { body: { logout_token: 'valid.jwt' }, headers: {} } as unknown as Request;
      const { res, status, end } = makeRes();

      await controller.backchannelLogout(req, res);

      expect(hoisted.mockHandleBackchannelLogout).toHaveBeenCalledWith({
        sub: undefined,
        sid: 'some-sid',
      });
      expect(status).toHaveBeenCalledWith(200);
      expect(end).toHaveBeenCalled();
    });

    it('builds the issuer URL from AUTHENTIK_URL when it is set', async () => {
      hoisted.mockVerifyLogoutToken.mockResolvedValue({ sub: 'hashed-sub-abc' });
      const originalUrl = process.env.AUTHENTIK_URL;
      process.env.AUTHENTIK_URL = 'https://auth.example.com/';

      const controller = new MechanicLoginController();
      const req = { body: { logout_token: 'valid.jwt' }, headers: {} } as unknown as Request;
      const { res, status } = makeRes();

      try {
        await controller.backchannelLogout(req, res);

        expect(hoisted.mockVerifyLogoutToken).toHaveBeenCalledWith(
          'valid.jwt',
          process.env.AUTHENTIK_MECHANIC_FREELAND_CLIENT_ID,
          expect.stringMatching(/^https:\/\/auth\.example\.com\/application\/o\//),
        );
        expect(status).toHaveBeenCalledWith(200);
      } finally {
        if (originalUrl === undefined) delete process.env.AUTHENTIK_URL;
        else process.env.AUTHENTIK_URL = originalUrl;
      }
    });

    it('falls back to an empty issuer prefix when AUTHENTIK_URL is unset', async () => {
      hoisted.mockVerifyLogoutToken.mockResolvedValue({ sub: 'hashed-sub-abc' });
      const originalUrl = process.env.AUTHENTIK_URL;
      delete process.env.AUTHENTIK_URL;

      const controller = new MechanicLoginController();
      const req = { body: { logout_token: 'valid.jwt' }, headers: {} } as unknown as Request;
      const { res, status } = makeRes();

      try {
        await controller.backchannelLogout(req, res);

        expect(hoisted.mockVerifyLogoutToken).toHaveBeenCalledWith(
          'valid.jwt',
          process.env.AUTHENTIK_MECHANIC_FREELAND_CLIENT_ID,
          expect.stringMatching(/^\/application\/o\//),
        );
        expect(status).toHaveBeenCalledWith(200);
      } finally {
        if (originalUrl === undefined) delete process.env.AUTHENTIK_URL;
        else process.env.AUTHENTIK_URL = originalUrl;
      }
    });

    it('rejects with a non-Error verification failure and still returns 400', async () => {
      hoisted.mockVerifyLogoutToken.mockRejectedValue('malformed token');
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const controller = new MechanicLoginController();
      const req = { body: { logout_token: 'tampered.jwt' }, headers: {} } as unknown as Request;
      const { res, status } = makeRes();

      await controller.backchannelLogout(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('rejected logout_token:'),
        'malformed token',
      );

      warnSpy.mockRestore();
    });
  });
});
