import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextFunction, Request, Response } from 'express';

const hoisted = vi.hoisted(() => ({
  mockSend: vi.fn(),
  mockPlasgateCtor: vi.fn(),
}));

vi.mock('../../src/config', () => ({
  PlasgateSmsClient: vi.fn().mockImplementation(function (config: unknown) {
    hoisted.mockPlasgateCtor(config);
    return { send: hoisted.mockSend };
  }),
}));

vi.mock('../../src/utils', () => ({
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
}));

import { handleAuthentikSms, requireWebhookToken } from '../../src/routers/webhooks';

const WEBHOOK_TOKEN = 'super-secret-webhook-token';

function makeRes() {
  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  return { res: { status } as unknown as Response, status, json };
}

function makeReq(overrides: Partial<Request> = {}) {
  return { headers: {}, body: {}, ...overrides } as unknown as Request;
}

describe('POST /webhook/authentik/sms', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.AUTHENTIK_SMS_WEBHOOK_TOKEN = WEBHOOK_TOKEN;
    process.env.PLASGATE_PRIVATE_KEY = 'pk';
    process.env.PLASGATE_SECRET_KEY = 'sk';
    delete process.env.PLASGATE_SENDER;
    delete process.env.PLASGATE_BASE_URL;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  describe('requireWebhookToken', () => {
    it('calls next() when the bearer token matches', () => {
      const req = makeReq({ headers: { authorization: `Bearer ${WEBHOOK_TOKEN}` } });
      const { res, status } = makeRes();
      const next = vi.fn() as unknown as NextFunction;

      requireWebhookToken(req, res, next);

      expect(next).toHaveBeenCalledOnce();
      expect(status).not.toHaveBeenCalled();
    });

    it('returns 401 when the Authorization header is missing', () => {
      const { res, status, json } = makeRes();
      const next = vi.fn() as unknown as NextFunction;

      requireWebhookToken(makeReq(), res, next);

      expect(next).not.toHaveBeenCalled();
      expect(status).toHaveBeenCalledWith(401);
      expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'UNAUTHORIZED' }));
    });

    it('returns 401 when the bearer token is wrong', () => {
      const req = makeReq({ headers: { authorization: 'Bearer not-the-token' } });
      const { res, status } = makeRes();
      const next = vi.fn() as unknown as NextFunction;

      requireWebhookToken(req, res, next);

      expect(next).not.toHaveBeenCalled();
      expect(status).toHaveBeenCalledWith(401);
    });

    it('returns 401 when the token is a prefix of the expected token', () => {
      const req = makeReq({ headers: { authorization: `Bearer ${WEBHOOK_TOKEN.slice(0, 5)}` } });
      const { res, status } = makeRes();
      const next = vi.fn() as unknown as NextFunction;

      requireWebhookToken(req, res, next);

      expect(next).not.toHaveBeenCalled();
      expect(status).toHaveBeenCalledWith(401);
    });

    it('returns 401 for a non-Bearer scheme', () => {
      const req = makeReq({ headers: { authorization: `Basic ${WEBHOOK_TOKEN}` } });
      const { res, status } = makeRes();
      const next = vi.fn() as unknown as NextFunction;

      requireWebhookToken(req, res, next);

      expect(next).not.toHaveBeenCalled();
      expect(status).toHaveBeenCalledWith(401);
    });

    it('returns 500 when AUTHENTIK_SMS_WEBHOOK_TOKEN is not configured', () => {
      delete process.env.AUTHENTIK_SMS_WEBHOOK_TOKEN;
      const req = makeReq({ headers: { authorization: `Bearer ${WEBHOOK_TOKEN}` } });
      const { res, status, json } = makeRes();
      const next = vi.fn() as unknown as NextFunction;

      requireWebhookToken(req, res, next);

      expect(next).not.toHaveBeenCalled();
      expect(status).toHaveBeenCalledWith(500);
      expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'CONFIG_ERROR' }));
    });
  });

  describe('handleAuthentikSms', () => {
    it('forwards To/Body to PlasGate and returns 200 on success', async () => {
      hoisted.mockSend.mockResolvedValue({ success: true, result: { to: '85512345678' } });
      const req = makeReq({
        body: { From: 'authentik', To: '+85512345678', Body: 'Your code is 123456' },
      });
      const { res, status, json } = makeRes();

      await handleAuthentikSms(req, res);

      expect(hoisted.mockSend).toHaveBeenCalledWith('+85512345678', 'Your code is 123456');
      expect(status).toHaveBeenCalledWith(200);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'WEBHOOK_SMS_SUCCESS', data: { sent: true } }),
      );
    });

    it('builds the PlasGate client from env, including optional sender and baseUrl', async () => {
      process.env.PLASGATE_SENDER = 'AUTOFIK';
      process.env.PLASGATE_BASE_URL = 'https://custom.example.com';
      hoisted.mockSend.mockResolvedValue({ success: true, result: {} });

      await handleAuthentikSms(makeReq({ body: { To: '85512345678', Body: 'hi' } }), makeRes().res);

      expect(hoisted.mockPlasgateCtor).toHaveBeenCalledWith({
        privateKey: 'pk',
        secretKey: 'sk',
        sender: 'AUTOFIK',
        baseUrl: 'https://custom.example.com',
      });
    });

    it('returns 400 when To is missing', async () => {
      const { res, status, json } = makeRes();

      await handleAuthentikSms(makeReq({ body: { Body: 'hi' } }), res);

      expect(hoisted.mockSend).not.toHaveBeenCalled();
      expect(status).toHaveBeenCalledWith(400);
      expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'VALIDATION_ERROR' }));
    });

    it('returns 400 when Body is missing', async () => {
      const { res, status } = makeRes();

      await handleAuthentikSms(makeReq({ body: { To: '85512345678' } }), res);

      expect(hoisted.mockSend).not.toHaveBeenCalled();
      expect(status).toHaveBeenCalledWith(400);
    });

    it('returns 500 when PlasGate credentials are not configured', async () => {
      delete process.env.PLASGATE_SECRET_KEY;
      const { res, status, json } = makeRes();

      await handleAuthentikSms(makeReq({ body: { To: '85512345678', Body: 'hi' } }), res);

      expect(hoisted.mockSend).not.toHaveBeenCalled();
      expect(status).toHaveBeenCalledWith(500);
      expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'CONFIG_ERROR' }));
    });

    it('returns 502 when PlasGate rejects the message', async () => {
      hoisted.mockSend.mockResolvedValue({ success: false, error: 'insufficient balance' });
      const { res, status, json } = makeRes();

      await handleAuthentikSms(makeReq({ body: { To: '85512345678', Body: 'hi' } }), res);

      expect(status).toHaveBeenCalledWith(502);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'SMS_GATEWAY_ERROR', message: 'insufficient balance' }),
      );
    });

    it('returns 400 when req.body is undefined entirely', async () => {
      const { res, status, json } = makeRes();

      await handleAuthentikSms(makeReq({ body: undefined }), res);

      expect(hoisted.mockSend).not.toHaveBeenCalled();
      expect(status).toHaveBeenCalledWith(400);
      expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'VALIDATION_ERROR' }));
    });

    it('falls back to a generic message when PlasGate fails without an error string', async () => {
      hoisted.mockSend.mockResolvedValue({ success: false });
      const { res, status, json } = makeRes();

      await handleAuthentikSms(makeReq({ body: { To: '85512345678', Body: 'hi' } }), res);

      expect(status).toHaveBeenCalledWith(502);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'SMS_GATEWAY_ERROR', message: 'SMS send failed' }),
      );
    });

    it('does not log PlasGate credentials when the send fails', async () => {
      hoisted.mockSend.mockResolvedValue({ success: false, error: 'upstream 401' });
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

      await handleAuthentikSms(makeReq({ body: { To: '85512345678', Body: 'hi' } }), makeRes().res);

      const logged = errorSpy.mock.calls.flat().join(' ');
      expect(logged).not.toContain('pk');
      expect(logged).not.toContain('sk');
      errorSpy.mockRestore();
    });
  });
});
