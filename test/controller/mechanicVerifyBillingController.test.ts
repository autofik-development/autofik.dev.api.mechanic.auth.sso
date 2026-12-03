import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';

const hoisted = vi.hoisted(() => ({
  findMechanic: vi.fn(),
  findToken: vi.fn(),
  setEndUserAttributes: vi.fn(),
}));

vi.mock('../../src/services/mechanicService', () => ({
  MechanicService: vi.fn().mockImplementation(function () {
    return { findById: hoisted.findMechanic };
  }),
}));

vi.mock('../../src/services/mechanicVerifyTokenService', () => ({
  MechanicVerifyTokenService: vi.fn().mockImplementation(function () {
    return { findById: hoisted.findToken };
  }),
}));

vi.mock('../../src/utils', () => ({
  setEndUserAttributes: hoisted.setEndUserAttributes,
  ErrorCodeUtiles: {
    INVALID_SERVICE_CODE: {
      message: 'Invalid service code',
      code: 'INVALID_SERVICE_CODE',
      statusCode: 400,
    },
  },
  ApiResponse: {
    success: vi.fn(
      (
        res: Response,
        data: unknown,
        _message: string,
        code: string,
        status: number,
        state: string,
      ) => res.status(status).json({ status: 'success', code, state, data }),
    ),
    failure: vi.fn(
      (res: Response, message: string, code: string, status: number, state: string) =>
        res.status(status).json({ status: 'failure', message, code, state }),
    ),
    error: vi.fn(
      (
        res: Response,
        message: string,
        code: string,
        status: number,
        _details: unknown,
        state: string,
      ) => res.status(status).json({ status: 'error', message, code, state }),
    ),
  },
}));

import { MechanicVerifyBillingController } from '../../src/controller/mechanicVerifyBillingController';

function makeRes() {
  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  return { res: { status, locals: {} } as unknown as Response, status, json };
}

const mechanic = {
  id: 'uuid-1',
  mechanicId: 'mechanic-1',
  role: 'mechanic',
  mechanicType: 'freelance',
  status: 'active',
  serviceCode: 'booking',
};

const token = {
  mechanicId: 'mechanic-1',
  deviceId: 'device-1',
  otpVerified: true,
  isLogout: false,
  status: 'success',
  profileVerified: true,
};

describe('MechanicVerifyBillingController', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.findMechanic.mockResolvedValue(mechanic);
    hoisted.findToken.mockResolvedValue(token);
  });

  describe('verifyToken', () => {
    it('rejects a mismatched service-code header before token lookup', async () => {
      const { res, status } = makeRes();
      await new MechanicVerifyBillingController().verifyToken(
        {
          auth: { sub: 'mechanic-1', sessionId: 'session-1' },
          authMechanic: mechanic,
          headers: { 'service-code': 'other-service' },
        } as unknown as Request,
        res,
      );

      expect(status).toHaveBeenCalledWith(400);
      expect(hoisted.findToken).not.toHaveBeenCalled();
    });

    it('rejects requests without an authenticated mechanic', async () => {
      const { res, status } = makeRes();
      await new MechanicVerifyBillingController().verifyToken({} as Request, res);

      expect(status).toHaveBeenCalledWith(401);
      expect(hoisted.findMechanic).not.toHaveBeenCalled();
    });

    it('rejects missing or unverified session data', async () => {
      hoisted.findToken.mockResolvedValue({ ...token, otpVerified: false });
      const { res, status } = makeRes();

      await new MechanicVerifyBillingController().verifyToken(
        { auth: { sub: 'mechanic-1', sessionId: 'session-1' } } as Request,
        res,
      );

      expect(status).toHaveBeenCalledWith(401);
    });

    it('returns the billing token details using an authenticated mechanic', async () => {
      const { res, status, json } = makeRes();

      await new MechanicVerifyBillingController().verifyToken(
        {
          auth: { sub: 'mechanic-1', sessionId: 'session-1' },
          authMechanic: mechanic,
        } as Request,
        res,
      );

      expect(status).toHaveBeenCalledWith(200);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          code: 'VERIFY_TOKEN_LIST_SUCCESS',
          data: [
            expect.objectContaining({
              uuid: 'uuid-1',
              deviceId: 'device-1',
              mechanicId: 'mechanic-1',
              role: 'mechanic',
            }),
          ],
        }),
      );
      expect(hoisted.findMechanic).not.toHaveBeenCalled();
      expect(hoisted.setEndUserAttributes).toHaveBeenCalledWith('mechanic', 'mechanic-1');
    });

    it('returns an internal error when token lookup fails', async () => {
      hoisted.findToken.mockRejectedValue(new Error('database unavailable'));
      const { res, status, json } = makeRes();

      await new MechanicVerifyBillingController().verifyToken(
        { auth: { sub: 'mechanic-1', sessionId: 'session-1' } } as Request,
        res,
      );

      expect(status).toHaveBeenCalledWith(500);
      expect(json).toHaveBeenCalledWith(expect.objectContaining({ message: 'database unavailable' }));
    });
  });

  describe('profile', () => {
    it('rejects a mismatched service-code header before token lookup', async () => {
      const { res, status } = makeRes();
      await new MechanicVerifyBillingController().profile(
        {
          auth: { sub: 'mechanic-1', sessionId: 'session-1' },
          authMechanic: mechanic,
          headers: { 'service-code': 'other-service' },
        } as unknown as Request,
        res,
      );

      expect(status).toHaveBeenCalledWith(400);
      expect(hoisted.findToken).not.toHaveBeenCalled();
    });

    it('rejects requests without a mechanic or session id', async () => {
      const { res, status } = makeRes();
      await new MechanicVerifyBillingController().profile({ auth: { sub: 'mechanic-1' } } as Request, res);

      expect(status).toHaveBeenCalledWith(401);
      expect(hoisted.findToken).not.toHaveBeenCalled();
    });

    it('rejects sessions that are not fully verified', async () => {
      hoisted.findToken.mockResolvedValue({ ...token, profileVerified: false });
      const { res, status } = makeRes();

      await new MechanicVerifyBillingController().profile(
        { auth: { sub: 'mechanic-1', sessionId: 'session-1' } } as Request,
        res,
      );

      expect(status).toHaveBeenCalledWith(401);
    });

    it('returns the verified mechanic profile', async () => {
      const { res, status, json } = makeRes();

      await new MechanicVerifyBillingController().profile(
        {
          auth: { sub: 'mechanic-1', sessionId: 'session-1' },
          authMechanic: mechanic,
        } as Request,
        res,
      );

      expect(status).toHaveBeenCalledWith(200);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          code: 'PROFILE_GET_SUCCESS',
          data: { mechanic: expect.objectContaining({ mechanicId: 'mechanic-1', kyc: 'approve' }) },
        }),
      );
    });

    it('returns a generic internal error for non-Error failures', async () => {
      hoisted.findToken.mockRejectedValue('database unavailable');
      const { res, json } = makeRes();

      await new MechanicVerifyBillingController().profile(
        { auth: { sub: 'mechanic-1', sessionId: 'session-1' } } as Request,
        res,
      );

      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'Internal server error' }),
      );
    });
  });
});
