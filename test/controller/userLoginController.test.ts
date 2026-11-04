import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';

const hoisted = vi.hoisted(() => ({
  mockRequestOtp: vi.fn(async () => ({ requestId: 'req-1' })),
  mockRequestSmsOtp: vi.fn(async () => ({ requestId: 'req-1' })),
  mockVerifyOtp: vi.fn(async () => ({ status: 'success', state: 'verified' })),
  mockVerifySmsOtp: vi.fn(async () => ({ status: 'success', state: 'verified' })),
  mockResendOtp: vi.fn(async () => ({ requestId: 'req-1' })),
  mockRefreshSession: vi.fn(),
  mockLogout: vi.fn(async () => undefined),
  mockLogoutAllDevices: vi.fn(async () => undefined),
  mockHandleBackchannelLogout: vi.fn(async () => undefined),
  mockBuildOAuthUrl: vi.fn(async () => 'https://auth.example.com'),
  mockHandleOAuthCallback: vi.fn(async () => ({ accessToken: 'jwt', refreshToken: 'rt' })),
  mockVerifyLogoutToken: vi.fn(async (): Promise<Record<string, unknown>> => ({})),
}));

vi.mock('../../src/services/userAuthService', () => ({
  UserAuthService: vi.fn().mockImplementation(function () {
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
    };
  }),
}));

const TEST_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
    INVALID_TOKEN: { message: 'Invalid token', code: 'INVALID_TOKEN' },
  },
  ApiResponse: {
    success: vi.fn(
      (res: Response, data: unknown, _msg: string, code: string, status = 200, state?: string) =>
        res.status(status).json({ code, state, data }),
    ),
    failure: vi.fn((res: Response, message: string, code: string, status: number, state?: string) =>
      res.status(status).json({ status: 'failure', message, code, state }),
    ),
    error: vi.fn(
      (
        res: Response,
        message: string,
        code: string,
        status: number,
        _details?: unknown,
        state?: string,
      ) => res.status(status).json({ status: 'error', message, code, state }),
    ),
  },
  UUID_RE: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  extractNonUuidBearer: vi.fn((req: Request) => {
    const raw = (req.headers.authorization?.match(/^Bearer (.+)$/i) ?? [])[1] ?? '';
    return raw && !TEST_UUID_RE.test(raw) ? raw : undefined;
  }),
  verifyLogoutToken: hoisted.mockVerifyLogoutToken,
}));

import { UserLoginController } from '../../src/controller/userLoginController';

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

describe('UserLoginController.requestTelegramOtp', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns 400 when phone is missing', async () => {
    const controller = new UserLoginController();
    const req = { body: {} } as unknown as Request;
    const { res, status } = makeRes();

    await controller.requestTelegramOtp(req, res);

    expect(status).toHaveBeenCalledWith(400);
    expect(hoisted.mockRequestOtp).not.toHaveBeenCalled();
  });

  it('treats a missing request body as an empty object', async () => {
    const controller = new UserLoginController();
    const req = {} as unknown as Request;
    const { res, status } = makeRes();

    await controller.requestTelegramOtp(req, res);

    expect(status).toHaveBeenCalledWith(400);
    expect(hoisted.mockRequestOtp).not.toHaveBeenCalled();
  });

  it('calls authService.requestOtp and returns success', async () => {
    hoisted.mockRequestOtp.mockResolvedValue({ requestId: 'req-1' });

    const controller = new UserLoginController();
    const req = { body: { phone: '+855123456789' } } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.requestTelegramOtp(req, res);

    expect(hoisted.mockRequestOtp).toHaveBeenCalledWith('+855123456789', undefined, undefined);
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'REQUEST_OTP_SUCCESS',
        state: 'user_otp_request_telegram',
      }),
    );
  });

  it('passes appHash through when provided', async () => {
    hoisted.mockRequestOtp.mockResolvedValue({ requestId: 'req-1' });

    const controller = new UserLoginController();
    const req = { body: { phone: '+855123456789', appHash: 'hash-abc' } } as unknown as Request;
    const { res, status } = makeRes();

    await controller.requestTelegramOtp(req, res);

    expect(hoisted.mockRequestOtp).toHaveBeenCalledWith('+855123456789', 'hash-abc', undefined);
    expect(status).toHaveBeenCalledWith(200);
  });

  it('returns the AuthError response when requestOtp throws an AuthError', async () => {
    const { AuthError } = await import('../../src/utils');
    hoisted.mockRequestOtp.mockRejectedValueOnce(
      new AuthError('RATE_LIMITED', 429, 'Too many requests'),
    );

    const controller = new UserLoginController();
    const req = { body: { phone: '+855123456789' } } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.requestTelegramOtp(req, res);

    expect(status).toHaveBeenCalledWith(429);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'failure',
        message: 'Too many requests',
        code: 'RATE_LIMITED',
        state: 'user_otp_request_telegram',
      }),
    );
  });

  it('returns 500 and logs when requestOtp throws a generic error', async () => {
    hoisted.mockRequestOtp.mockRejectedValueOnce(new Error('telegram down'));
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const controller = new UserLoginController();
    const req = { body: { phone: '+855123456789' } } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.requestTelegramOtp(req, res);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'error',
        message: 'telegram down',
        code: 'INTERNAL_SERVER_ERROR',
        state: 'user_otp_request_telegram',
      }),
    );

    consoleSpy.mockRestore();
  });
});

describe('UserLoginController.requestSmsOtp', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns 400 when phone is missing', async () => {
    const controller = new UserLoginController();
    const req = { body: {} } as unknown as Request;
    const { res, status } = makeRes();

    await controller.requestSmsOtp(req, res);

    expect(status).toHaveBeenCalledWith(400);
    expect(hoisted.mockRequestSmsOtp).not.toHaveBeenCalled();
  });

  it('treats a missing request body as an empty object', async () => {
    const controller = new UserLoginController();
    const req = {} as unknown as Request;
    const { res, status } = makeRes();

    await controller.requestSmsOtp(req, res);

    expect(status).toHaveBeenCalledWith(400);
    expect(hoisted.mockRequestSmsOtp).not.toHaveBeenCalled();
  });

  it('calls authService.requestSmsOtp and returns success', async () => {
    hoisted.mockRequestSmsOtp.mockResolvedValue({ requestId: 'req-1' });

    const controller = new UserLoginController();
    const req = { body: { phone: '+855123456789' } } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.requestSmsOtp(req, res);

    expect(hoisted.mockRequestSmsOtp).toHaveBeenCalledWith('+855123456789', undefined, undefined);
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'REQUEST_SMS_OTP_SUCCESS',
        state: 'user_otp_request_sms',
      }),
    );
  });

  it('passes appHash through when provided', async () => {
    hoisted.mockRequestSmsOtp.mockResolvedValue({ requestId: 'req-1' });

    const controller = new UserLoginController();
    const req = { body: { phone: '+855123456789', appHash: 'hash-abc' } } as unknown as Request;
    const { res, status } = makeRes();

    await controller.requestSmsOtp(req, res);

    expect(hoisted.mockRequestSmsOtp).toHaveBeenCalledWith('+855123456789', 'hash-abc', undefined);
    expect(status).toHaveBeenCalledWith(200);
  });

  it('returns 500 and logs when requestSmsOtp throws a generic error', async () => {
    hoisted.mockRequestSmsOtp.mockRejectedValueOnce(new Error('sms gateway down'));
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const controller = new UserLoginController();
    const req = { body: { phone: '+855123456789' } } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.requestSmsOtp(req, res);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'error',
        message: 'sms gateway down',
        code: 'INTERNAL_SERVER_ERROR',
        state: 'user_otp_request_sms',
      }),
    );

    consoleSpy.mockRestore();
  });
});

describe('UserLoginController.verifyTelegramOtp / verifySmsOtp (handleOtpVerify)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns 400 when code is missing', async () => {
    const controller = new UserLoginController();
    const req = { body: { phone: '+855123456789' } } as unknown as Request;
    const { res, status } = makeRes();

    await controller.verifyTelegramOtp(req, res);

    expect(status).toHaveBeenCalledWith(400);
    expect(hoisted.mockVerifyOtp).not.toHaveBeenCalled();
  });

  it('returns 400 when neither phone nor requestId is provided', async () => {
    const controller = new UserLoginController();
    const req = { body: { code: '123456' } } as unknown as Request;
    const { res, status } = makeRes();

    await controller.verifyTelegramOtp(req, res);

    expect(status).toHaveBeenCalledWith(400);
    expect(hoisted.mockVerifyOtp).not.toHaveBeenCalled();
  });

  it('treats a missing request body as an empty object (400)', async () => {
    const controller = new UserLoginController();
    const req = {} as unknown as Request;
    const { res, status } = makeRes();

    await controller.verifyTelegramOtp(req, res);

    expect(status).toHaveBeenCalledWith(400);
    expect(hoisted.mockVerifyOtp).not.toHaveBeenCalled();
  });

  it('returns 400 VALIDATION_ERROR when the service-code header is missing', async () => {
    const controller = new UserLoginController();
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

  it('returns 400 VALIDATION_ERROR when the service-code header is blank', async () => {
    const controller = new UserLoginController();
    const req = {
      body: { phone: '+855123456789', code: '123456' },
      ip: '127.0.0.1',
      get: vi.fn(() => undefined),
      headers: { 'service-code': '   ' },
    } as unknown as Request;
    const { res, status } = makeRes();

    await controller.verifyTelegramOtp(req, res);

    expect(status).toHaveBeenCalledWith(400);
    expect(hoisted.mockVerifyOtp).not.toHaveBeenCalled();
  });

  it('verifies via Telegram using phone and code', async () => {
    hoisted.mockVerifyOtp.mockResolvedValue({ status: 'success', state: 'verified' });

    const controller = new UserLoginController();
    const req = {
      body: { phone: '+855123456789', code: '123456' },
      ip: '127.0.0.1',
      get: vi.fn(() => undefined),
      headers: { 'service-code': 'booking' },
    } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.verifyTelegramOtp(req, res);

    expect(hoisted.mockVerifyOtp).toHaveBeenCalledWith(
      expect.objectContaining({ phone: '+855123456789', code: '123456' }),
    );
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'OTP_VERIFY_SUCCESS', state: 'user_otp_verify_telegram' }),
    );
  });

  it('verifies using requestId alone (no phone) and forwards deviceId', async () => {
    hoisted.mockVerifyOtp.mockResolvedValue({ status: 'success', state: 'verified' });

    const controller = new UserLoginController();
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

  it('falls back to x-forwarded-for when req.ip is absent', async () => {
    hoisted.mockVerifyOtp.mockResolvedValue({ status: 'success', state: 'verified' });

    const controller = new UserLoginController();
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

  it('falls back to undefined ipAddress/userAgent when nothing is available', async () => {
    hoisted.mockVerifyOtp.mockResolvedValue({ status: 'success', state: 'verified' });

    const controller = new UserLoginController();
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

  it('returns the AuthError response when verifyOtp throws an AuthError', async () => {
    const { AuthError } = await import('../../src/utils');
    hoisted.mockVerifyOtp.mockRejectedValueOnce(
      new AuthError('OTP_INVALID', 400, 'Invalid or expired code'),
    );

    const controller = new UserLoginController();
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
        state: 'user_otp_verify_telegram',
      }),
    );
  });

  it('returns 400 VALIDATION_ERROR when verifySmsOtp is called without the service-code header', async () => {
    const controller = new UserLoginController();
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

  it('calls verifySmsOtp with phone and code and returns success', async () => {
    hoisted.mockVerifySmsOtp.mockResolvedValue({ status: 'success', state: 'verified' });

    const controller = new UserLoginController();
    const req = {
      body: { phone: '+855123456789', code: '123456' },
      ip: '127.0.0.1',
      get: vi.fn(() => undefined),
      headers: { 'service-code': 'booking' },
    } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.verifySmsOtp(req, res);

    expect(hoisted.mockVerifySmsOtp).toHaveBeenCalledWith(
      expect.objectContaining({ phone: '+855123456789', code: '123456' }),
    );
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'SMS_OTP_VERIFY_SUCCESS', state: 'user_otp_verify_sms' }),
    );
  });

  it('returns 400 when verifySmsOtp is called without code', async () => {
    const controller = new UserLoginController();
    const req = { body: { phone: '+855123456789' } } as unknown as Request;
    const { res, status } = makeRes();

    await controller.verifySmsOtp(req, res);

    expect(status).toHaveBeenCalledWith(400);
    expect(hoisted.mockVerifySmsOtp).not.toHaveBeenCalled();
  });

  it('returns 500 and logs when verifySmsOtp throws a generic error', async () => {
    hoisted.mockVerifySmsOtp.mockRejectedValueOnce(new Error('service unavailable'));
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const controller = new UserLoginController();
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

describe('UserLoginController.resendOtp', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns 400 when phone is missing', async () => {
    const controller = new UserLoginController();
    const req = { body: {} } as unknown as Request;
    const { res, status } = makeRes();

    await controller.resendOtp(req, res);

    expect(status).toHaveBeenCalledWith(400);
    expect(hoisted.mockResendOtp).not.toHaveBeenCalled();
  });

  it('treats a missing request body as an empty object', async () => {
    const controller = new UserLoginController();
    const req = {} as unknown as Request;
    const { res, status } = makeRes();

    await controller.resendOtp(req, res);

    expect(status).toHaveBeenCalledWith(400);
    expect(hoisted.mockResendOtp).not.toHaveBeenCalled();
  });

  it('calls authService.resendOtp and returns success', async () => {
    hoisted.mockResendOtp.mockResolvedValue({ requestId: 'req-1' });

    const controller = new UserLoginController();
    const req = { body: { phone: '+855123456789' } } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.resendOtp(req, res);

    expect(hoisted.mockResendOtp).toHaveBeenCalledWith('+855123456789', undefined, undefined);
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'RESEND_OTP_SUCCESS', state: 'user_otp_resend' }),
    );
  });

  it('passes appHash through when provided', async () => {
    hoisted.mockResendOtp.mockResolvedValue({ requestId: 'req-1' });

    const controller = new UserLoginController();
    const req = {
      body: { phone: '+855123456789', appHash: 'hash-abc' },
    } as unknown as Request;
    const { res, status } = makeRes();

    await controller.resendOtp(req, res);

    expect(hoisted.mockResendOtp).toHaveBeenCalledWith('+855123456789', 'hash-abc', undefined);
    expect(status).toHaveBeenCalledWith(200);
  });

  it('returns the AuthError response when resendOtp throws an AuthError', async () => {
    const { AuthError } = await import('../../src/utils');
    hoisted.mockResendOtp.mockRejectedValueOnce(
      new AuthError('RATE_LIMITED', 429, 'Too many requests'),
    );

    const controller = new UserLoginController();
    const req = { body: { phone: '+855123456789' } } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.resendOtp(req, res);

    expect(status).toHaveBeenCalledWith(429);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'failure',
        message: 'Too many requests',
        code: 'RATE_LIMITED',
      }),
    );
  });

  it('returns 500 and logs when resendOtp throws a generic error', async () => {
    hoisted.mockResendOtp.mockRejectedValueOnce(new Error('telegram down'));
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const controller = new UserLoginController();
    const req = { body: { phone: '+855123456789' } } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.resendOtp(req, res);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'error',
        message: 'telegram down',
        code: 'INTERNAL_SERVER_ERROR',
        state: 'user_otp_resend',
      }),
    );

    consoleSpy.mockRestore();
  });

  it('returns 500 with a generic message when a non-Error value is thrown', async () => {
    hoisted.mockResendOtp.mockRejectedValueOnce('boom');
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const controller = new UserLoginController();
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

describe('UserLoginController.authStart', () => {
  beforeEach(() => vi.clearAllMocks());

  it('generates auth URL and sets cookie', async () => {
    hoisted.mockBuildOAuthUrl.mockResolvedValue('https://auth.example.com');

    const controller = new UserLoginController();
    const req = { query: {} } as unknown as Request;
    const { res, status, json, cookie } = makeRes();

    await controller.authStart(req, res);

    expect(hoisted.mockBuildOAuthUrl).toHaveBeenCalledWith(expect.any(String), expect.any(String));
    expect(cookie).toHaveBeenCalledWith(
      'oauth_session',
      expect.any(String),
      expect.objectContaining({ httpOnly: true, sameSite: 'lax', maxAge: 5 * 60 * 1000 }),
    );
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'OAUTH_START', state: 'user_oauth_start' }),
    );
  });

  it('uses the deviceId from the query string when provided', async () => {
    hoisted.mockBuildOAuthUrl.mockResolvedValue('https://auth.example.com');

    const controller = new UserLoginController();
    const req = { query: { deviceId: 'device-xyz' } } as unknown as Request;
    const { res } = makeRes();

    await controller.authStart(req, res);

    expect(hoisted.mockBuildOAuthUrl).toHaveBeenCalledWith('device-xyz', expect.any(String));
  });

  it('returns 500 and logs when buildOAuthUrl throws a generic error', async () => {
    hoisted.mockBuildOAuthUrl.mockRejectedValueOnce(new Error('oauth provider down'));
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const controller = new UserLoginController();
    const req = { query: {} } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.authStart(req, res);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'error',
        message: 'oauth provider down',
        code: 'INTERNAL_SERVER_ERROR',
        state: 'user_oauth_start',
      }),
    );

    consoleSpy.mockRestore();
  });
});

describe('UserLoginController.authCallback', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns 400 when error is present in query (with error_description)', async () => {
    const controller = new UserLoginController();
    const req = {
      query: { error: 'access_denied', error_description: 'User denied' },
      cookies: {},
    } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.authCallback(req, res);

    expect(status).toHaveBeenCalledWith(400);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'failure',
        message: 'User denied',
        code: 'OAUTH_DENIED',
        state: 'user_oauth_callback',
      }),
    );
    expect(hoisted.mockHandleOAuthCallback).not.toHaveBeenCalled();
  });

  it('falls back to the raw error code when error_description is absent', async () => {
    const controller = new UserLoginController();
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

  it('returns 400 when code is missing', async () => {
    const controller = new UserLoginController();
    const req = { query: { state: 'state-123' }, cookies: {} } as unknown as Request;
    const { res, status } = makeRes();

    await controller.authCallback(req, res);

    expect(status).toHaveBeenCalledWith(400);
    expect(hoisted.mockHandleOAuthCallback).not.toHaveBeenCalled();
  });

  it('returns 400 when state is missing', async () => {
    const controller = new UserLoginController();
    const req = { query: { code: 'auth-code' }, cookies: {} } as unknown as Request;
    const { res, status } = makeRes();

    await controller.authCallback(req, res);

    expect(status).toHaveBeenCalledWith(400);
    expect(hoisted.mockHandleOAuthCallback).not.toHaveBeenCalled();
  });

  it('clears cookie and calls handleOAuthCallback on success', async () => {
    hoisted.mockHandleOAuthCallback.mockResolvedValue({ accessToken: 'jwt', refreshToken: 'rt' });

    const controller = new UserLoginController();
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
      expect.objectContaining({ cookieToken: 'cookie-token' }),
    );
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'OAUTH_LOGIN_SUCCESS', state: 'user_oauth_callback' }),
    );
  });

  it('returns the AuthError response when handleOAuthCallback throws an AuthError', async () => {
    const { AuthError } = await import('../../src/utils');
    hoisted.mockHandleOAuthCallback.mockRejectedValueOnce(
      new AuthError('OAUTH_STATE_MISMATCH', 400, 'State mismatch'),
    );

    const controller = new UserLoginController();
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
        state: 'user_oauth_callback',
      }),
    );
  });
});

describe('UserLoginController.refreshSession — Vuln 1 fix', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns 401 when req.auth is missing (endpoint now requires requireAuth)', async () => {
    const controller = new UserLoginController();
    const req = { body: {}, auth: undefined } as unknown as Request;
    const { res, status } = makeRes();

    await controller.refreshSession(req, res);

    expect(status).toHaveBeenCalledWith(401);
    expect(hoisted.mockRefreshSession).not.toHaveBeenCalled();
  });

  it('uses req.auth.sessionId — ignores any body field (Vuln 1 fix)', async () => {
    hoisted.mockRefreshSession.mockResolvedValue({
      status: 'success',
      state: 'refresh',
      accessToken: 'new-jwt',
      accessTokenExpiresAt: '2026-07-11 14:00:00',
      refreshToken: 'owner-session-id',
      refreshTokenExpiresAt: '2026-08-11 14:00:00',
    });

    const controller = new UserLoginController();
    const req = {
      body: { refreshToken: 'attacker-uuid' }, // body is now ignored
      auth: { sessionId: 'owner-session-id', sub: 'user-1', role: 'user', deviceId: 'dev-1' },
    } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.refreshSession(req, res);

    // Must call with sessionId from the authenticated caller, not the body value.
    // The second argument is the optional access token to revoke upstream —
    // absent here, and it can never influence *which* session gets refreshed.
    expect(hoisted.mockRefreshSession).toHaveBeenCalledWith('owner-session-id', undefined);
    expect(hoisted.mockRefreshSession).not.toHaveBeenCalledWith('attacker-uuid');
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'TOKEN_REFRESH_SUCCESS', state: 'user_token_refresh' }),
    );
  });

  it('forwards body.accessToken for upstream revocation without letting it pick the session', async () => {
    hoisted.mockRefreshSession.mockResolvedValue({
      status: 'success',
      state: 'refresh',
      accessToken: 'new-jwt',
      accessTokenExpiresAt: '2026-07-11 14:00:00',
      refreshToken: 'owner-session-id',
      refreshTokenExpiresAt: '2026-08-11 14:00:00',
    });

    const controller = new UserLoginController();
    const req = {
      body: { accessToken: 'outgoing-jwt', refreshToken: 'attacker-uuid' },
      auth: { sessionId: 'owner-session-id', sub: 'user-1', role: 'user', deviceId: 'dev-1' },
    } as unknown as Request;
    const { res } = makeRes();

    await controller.refreshSession(req, res);

    // Session still comes from req.auth; the body only supplies the token value
    expect(hoisted.mockRefreshSession).toHaveBeenCalledWith('owner-session-id', 'outgoing-jwt');
  });

  it('ignores a non-string body.accessToken', async () => {
    hoisted.mockRefreshSession.mockResolvedValue({
      status: 'success',
      state: 'refresh',
      accessToken: 'new-jwt',
      accessTokenExpiresAt: '2026-07-11 14:00:00',
      refreshToken: 'owner-session-id',
      refreshTokenExpiresAt: '2026-08-11 14:00:00',
    });

    const controller = new UserLoginController();
    const req = {
      body: { accessToken: { $ne: null } },
      auth: { sessionId: 'owner-session-id', sub: 'user-1', role: 'user', deviceId: 'dev-1' },
    } as unknown as Request;
    const { res } = makeRes();

    await controller.refreshSession(req, res);

    expect(hoisted.mockRefreshSession).toHaveBeenCalledWith('owner-session-id', undefined);
  });

  it('treats a missing request body as an empty object', async () => {
    hoisted.mockRefreshSession.mockResolvedValue({
      status: 'success',
      state: 'refresh',
      accessToken: 'new-jwt',
      accessTokenExpiresAt: '2026-07-11 14:00:00',
      refreshToken: 'owner-session-id',
      refreshTokenExpiresAt: '2026-08-11 14:00:00',
    });

    const controller = new UserLoginController();
    const req = {
      auth: { sessionId: 'owner-session-id', sub: 'user-1', role: 'user', deviceId: 'dev-1' },
    } as unknown as Request;
    const { res, status } = makeRes();

    await controller.refreshSession(req, res);

    expect(hoisted.mockRefreshSession).toHaveBeenCalledWith('owner-session-id', undefined);
    expect(status).toHaveBeenCalledWith(200);
  });

  it('returns 500 and logs when refreshSession throws a generic error', async () => {
    hoisted.mockRefreshSession.mockRejectedValueOnce(new Error('session store down'));
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const controller = new UserLoginController();
    const req = {
      auth: { sessionId: 'owner-session-id', sub: 'user-1', role: 'user', deviceId: 'dev-1' },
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
        state: 'user_token_refresh',
      }),
    );

    consoleSpy.mockRestore();
  });
});

describe('UserLoginController.logout / logoutAll', () => {
  beforeEach(() => vi.clearAllMocks());

  const AUTH = { sessionId: 'session-1', sub: 'user-1', role: 'user', deviceId: 'dev-1' };

  it('logout returns 401 without req.auth and never calls the service', async () => {
    const controller = new UserLoginController();
    const req = { body: {}, headers: {} } as unknown as Request;
    const { res, status } = makeRes();

    await controller.logout(req, res);

    expect(status).toHaveBeenCalledWith(401);
    expect(hoisted.mockLogout).not.toHaveBeenCalled();
  });

  it('logout passes sessionId, the JWT bearer, and the body accessToken to the service', async () => {
    const controller = new UserLoginController();
    const req = {
      auth: AUTH,
      headers: { authorization: 'Bearer some.jwt.token' },
      body: { accessToken: 'body-jwt' },
    } as unknown as Request;
    const { res, status } = makeRes();

    await controller.logout(req, res);

    expect(hoisted.mockLogout).toHaveBeenCalledWith('session-1', 'some.jwt.token', 'body-jwt');
    expect(status).toHaveBeenCalledWith(200);
  });

  it('logout passes undefined bearer when authenticated with the session UUID', async () => {
    const controller = new UserLoginController();
    const req = {
      auth: AUTH,
      headers: { authorization: 'Bearer 11111111-1111-1111-1111-111111111111' },
      body: {},
    } as unknown as Request;
    const { res } = makeRes();

    await controller.logout(req, res);

    expect(hoisted.mockLogout).toHaveBeenCalledWith('session-1', undefined, undefined);
  });

  it('logoutAll delegates to logoutAllDevices with the same argument shape', async () => {
    const controller = new UserLoginController();
    const req = {
      auth: AUTH,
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
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'LOGOUT_ALL_SUCCESS', state: 'user_logout_all' }),
    );
  });

  it('logout treats a missing request body as an empty object', async () => {
    const controller = new UserLoginController();
    const req = {
      auth: AUTH,
      headers: {},
    } as unknown as Request;
    const { res, status } = makeRes();

    await controller.logout(req, res);

    expect(hoisted.mockLogout).toHaveBeenCalledWith('session-1', undefined, undefined);
    expect(status).toHaveBeenCalledWith(200);
  });

  it('logout returns the AuthError response when the service throws an AuthError', async () => {
    const { AuthError } = await import('../../src/utils');
    hoisted.mockLogout.mockRejectedValueOnce(
      new AuthError('SESSION_NOT_FOUND', 404, 'Session not found'),
    );

    const controller = new UserLoginController();
    const req = {
      auth: AUTH,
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
        state: 'user_logout',
      }),
    );
  });

  it('logoutAll returns 500 and logs when the service throws a generic error', async () => {
    hoisted.mockLogoutAllDevices.mockRejectedValueOnce(new Error('revocation failed'));
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const controller = new UserLoginController();
    const req = {
      auth: AUTH,
      headers: {},
      body: {},
    } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.logoutAll(req, res);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'error',
        message: 'revocation failed',
        code: 'INTERNAL_SERVER_ERROR',
        state: 'user_logout_all',
      }),
    );

    consoleSpy.mockRestore();
  });
});

describe('UserLoginController.backchannelLogout', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns 400 when logout_token is missing', async () => {
    const controller = new UserLoginController();
    const req = { body: {}, headers: {} } as unknown as Request;
    const { res, status, set } = makeRes();

    await controller.backchannelLogout(req, res);

    expect(status).toHaveBeenCalledWith(400);
    expect(set).toHaveBeenCalledWith('Cache-Control', 'no-store');
    expect(hoisted.mockVerifyLogoutToken).not.toHaveBeenCalled();
    expect(hoisted.mockHandleBackchannelLogout).not.toHaveBeenCalled();
  });

  it('returns 400 when the logout_token fails verification', async () => {
    hoisted.mockVerifyLogoutToken.mockRejectedValue(new Error('bad signature'));
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const controller = new UserLoginController();
    const req = { body: { logout_token: 'tampered.jwt' }, headers: {} } as unknown as Request;
    const { res, status } = makeRes();

    await controller.backchannelLogout(req, res);

    expect(status).toHaveBeenCalledWith(400);
    expect(hoisted.mockHandleBackchannelLogout).not.toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it('revokes the user resolved from sub and returns 200 for a valid token', async () => {
    hoisted.mockVerifyLogoutToken.mockResolvedValue({ sub: 'hashed-sub-abc' });

    const controller = new UserLoginController();
    const req = { body: { logout_token: 'valid.jwt' }, headers: {} } as unknown as Request;
    const { res, status, end } = makeRes();

    await controller.backchannelLogout(req, res);

    expect(hoisted.mockVerifyLogoutToken).toHaveBeenCalledWith('valid.jwt');
    expect(hoisted.mockHandleBackchannelLogout).toHaveBeenCalledWith({
      sub: 'hashed-sub-abc',
      sid: undefined,
    });
    expect(status).toHaveBeenCalledWith(200);
    expect(end).toHaveBeenCalled();
  });

  it('passes the sid through for a sid-only token and returns 200', async () => {
    hoisted.mockVerifyLogoutToken.mockResolvedValue({ sid: 'some-sid' });

    const controller = new UserLoginController();
    const req = { body: { logout_token: 'valid.jwt' }, headers: {} } as unknown as Request;
    const { res, status } = makeRes();

    await controller.backchannelLogout(req, res);

    expect(hoisted.mockHandleBackchannelLogout).toHaveBeenCalledWith({
      sub: undefined,
      sid: 'some-sid',
    });
    expect(status).toHaveBeenCalledWith(200);
  });

  it('rejects with a non-Error verification failure and still returns 400', async () => {
    hoisted.mockVerifyLogoutToken.mockRejectedValue('malformed token');
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const controller = new UserLoginController();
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

  it('handleBackchannelLogout receiving an Error still results in a 400 (defensive)', async () => {
    hoisted.mockVerifyLogoutToken.mockResolvedValue({ sub: 'hashed-sub-abc' });
    hoisted.mockHandleBackchannelLogout.mockRejectedValueOnce(new Error('revocation store down'));
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const controller = new UserLoginController();
    const req = { body: { logout_token: 'valid.jwt' }, headers: {} } as unknown as Request;
    const { res, status } = makeRes();

    await controller.backchannelLogout(req, res);

    expect(status).toHaveBeenCalledWith(400);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('rejected logout_token:'),
      'revocation store down',
    );

    warnSpy.mockRestore();
  });
});
