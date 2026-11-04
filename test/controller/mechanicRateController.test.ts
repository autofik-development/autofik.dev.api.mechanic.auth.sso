import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';

const mockRateMechanic = vi.fn(async () => ({
  mechanicId: 'mechanic-1',
  ratingAvg: 5,
  ratingCount: 1,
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
  },
  ApiResponse: {
    success: vi.fn((res: Response, data: unknown, _msg: string, code: string, statusCode: number) =>
      res.status(statusCode).json({ status: 'success', code, data }),
    ),
    failure: vi.fn((res: Response, message: string, code: string, status: number) =>
      res.status(status).json({ status: 'failure', message, code }),
    ),
    error: vi.fn((res: Response, message: string, code: string, status: number) =>
      res.status(status).json({ status: 'error', message, code }),
    ),
  },
}));

vi.mock('../../src/services/mechanicRateService', () => ({
  MechanicRateService: vi.fn().mockImplementation(function () {
    return {
      rateMechanic: mockRateMechanic,
    };
  }),
}));

import { MechanicRateController } from '../../src/controller/mechanicRateController';
import { AuthError } from '../../src/utils';

function makeRes() {
  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  return { res: { status } as unknown as Response, status, json };
}

describe('MechanicRateController', () => {
  beforeEach(() => vi.clearAllMocks());

  describe('rateMechanic', () => {
    it('returns 401 when req.auth is missing', async () => {
      const controller = new MechanicRateController();
      const req = { body: {} } as unknown as Request;
      const { res, status } = makeRes();

      await controller.rateMechanic(req, res);

      expect(status).toHaveBeenCalledWith(401);
      expect(mockRateMechanic).not.toHaveBeenCalled();
    });

    it('returns 400 when mechanic_id is missing', async () => {
      const controller = new MechanicRateController();
      const req = {
        auth: { sub: 'user-1' },
        body: { sos_id: 'sos-1', score: 5 },
      } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.rateMechanic(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'VALIDATION_ERROR' }));
      expect(mockRateMechanic).not.toHaveBeenCalled();
    });

    it('returns 400 when sos_id is missing', async () => {
      const controller = new MechanicRateController();
      const req = {
        auth: { sub: 'user-1' },
        body: { mechanic_id: 'mechanic-1', score: 5 },
      } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.rateMechanic(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'VALIDATION_ERROR' }));
      expect(mockRateMechanic).not.toHaveBeenCalled();
    });

    it.each([0, 6, 2.5, undefined, 'five'])(
      'returns 400 when score is invalid (%s)',
      async (score) => {
        const controller = new MechanicRateController();
        const req = {
          auth: { sub: 'user-1' },
          body: { mechanic_id: 'mechanic-1', sos_id: 'sos-1', score },
        } as unknown as Request;
        const { res, status, json } = makeRes();

        await controller.rateMechanic(req, res);

        expect(status).toHaveBeenCalledWith(400);
        expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'VALIDATION_ERROR' }));
        expect(mockRateMechanic).not.toHaveBeenCalled();
      },
    );

    it('rates the mechanic and returns the updated aggregate', async () => {
      const controller = new MechanicRateController();
      const req = {
        auth: { sub: 'user-1' },
        body: { mechanic_id: 'mechanic-1', sos_id: 'sos-1', score: 5, comment: 'Great job' },
      } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.rateMechanic(req, res);

      expect(mockRateMechanic).toHaveBeenCalledWith({
        mechanicId: 'mechanic-1',
        userId: 'user-1',
        sosId: 'sos-1',
        score: 5,
        comment: 'Great job',
      });
      expect(status).toHaveBeenCalledWith(201);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'success',
          code: 'MECHANIC_RATE_SUCCESS',
          data: { mechanicId: 'mechanic-1', ratingAvg: 5, ratingCount: 1 },
        }),
      );
    });

    it('returns the AuthError status/code/message when the service rejects an already-rated sos job', async () => {
      mockRateMechanic.mockRejectedValueOnce(new AuthError('ALREADY_RATED', 409, 'This SOS job has already been rated'));

      const controller = new MechanicRateController();
      const req = {
        auth: { sub: 'user-1' },
        body: { mechanic_id: 'mechanic-1', sos_id: 'sos-1', score: 5 },
      } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.rateMechanic(req, res);

      expect(status).toHaveBeenCalledWith(409);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'failure', code: 'ALREADY_RATED' }),
      );
    });

    it('returns 500 with the thrown error message when the service rejects with a plain Error', async () => {
      mockRateMechanic.mockRejectedValueOnce(new Error('DB unavailable'));

      const controller = new MechanicRateController();
      const req = {
        auth: { sub: 'user-1' },
        body: { mechanic_id: 'mechanic-1', sos_id: 'sos-1', score: 5 },
      } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.rateMechanic(req, res);

      expect(status).toHaveBeenCalledWith(500);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'INTERNAL_SERVER_ERROR', message: 'DB unavailable' }),
      );
    });
  });
});
