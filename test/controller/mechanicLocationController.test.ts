import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';

const hoisted = vi.hoisted(() => ({
  mockUpdateLocation: vi.fn(async (): Promise<any> => ({
    id: 'location-123',
    mechanicId: 'mechanic-123',
    location: { type: 'Point', coordinates: [106.660172, 10.762622] },
  })),
}));

vi.mock('../../src/services/mechanicLocationService', () => ({
  MechanicLocationService: vi.fn().mockImplementation(function () {
    return {
      updateLocation: hoisted.mockUpdateLocation,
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

import { MechanicLocationController } from '../../src/controller/mechanicLocationController';
import { AuthError } from '../../src/utils';

function makeRes() {
  const json = vi.fn();
  const end = vi.fn();
  const status = vi.fn(() => ({ json, end }));
  const set = vi.fn();
  return { res: { status, set } as unknown as Response, status, json, end, set };
}

describe('MechanicLocationController', () => {
  beforeEach(() => vi.clearAllMocks());

  describe('updateLocation', () => {
    it('updates latitude and longitude', async () => {
      const controller = new MechanicLocationController();
      const req = {
        auth: { sub: 'mechanic-123', sessionId: 'session-123' },
        body: { latitude: 10.762622, longitude: 106.660172 },
      } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.updateLocation(req, res);

      expect(hoisted.mockUpdateLocation).toHaveBeenCalledWith('mechanic-123', {
        latitude: 10.762622,
        longitude: 106.660172,
      });
      expect(status).toHaveBeenCalledWith(200);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'LOCATION_UPDATE_SUCCESS' }),
      );
    });

    it('includes the address when provided as a string', async () => {
      const controller = new MechanicLocationController();
      const req = {
        auth: { sub: 'mechanic-123', sessionId: 'session-123' },
        body: { latitude: 10.762622, longitude: 106.660172, address: '123 Main St' },
      } as unknown as Request;
      const { res, status } = makeRes();

      await controller.updateLocation(req, res);

      expect(hoisted.mockUpdateLocation).toHaveBeenCalledWith('mechanic-123', {
        latitude: 10.762622,
        longitude: 106.660172,
        address: '123 Main St',
      });
      expect(status).toHaveBeenCalledWith(200);
    });

    it('ignores a non-string address', async () => {
      const controller = new MechanicLocationController();
      const req = {
        auth: { sub: 'mechanic-123', sessionId: 'session-123' },
        body: { latitude: 10.762622, longitude: 106.660172, address: 12345 },
      } as unknown as Request;
      const { res, status } = makeRes();

      await controller.updateLocation(req, res);

      expect(hoisted.mockUpdateLocation).toHaveBeenCalledWith('mechanic-123', {
        latitude: 10.762622,
        longitude: 106.660172,
      });
      expect(status).toHaveBeenCalledWith(200);
    });

    it.each([
      ['missing latitude', { longitude: 106.660172 }],
      ['missing longitude', { latitude: 10.762622 }],
      ['non-numeric latitude', { latitude: '10', longitude: 106.660172 }],
      ['latitude below -90', { latitude: -91, longitude: 106.660172 }],
      ['latitude above 90', { latitude: 91, longitude: 106.660172 }],
      ['longitude below -180', { latitude: 10.762622, longitude: -181 }],
      ['longitude above 180', { latitude: 10.762622, longitude: 181 }],
    ])('rejects invalid input: %s', async (_label, body) => {
      const controller = new MechanicLocationController();
      const req = {
        auth: { sub: 'mechanic-123', sessionId: 'session-123' },
        body,
      } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.updateLocation(req, res);

      expect(hoisted.mockUpdateLocation).not.toHaveBeenCalled();
      expect(status).toHaveBeenCalledWith(400);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'failure', code: 'INVALID_LOCATION' }),
      );
    });

    it('accepts boundary values of -90/-180 and 90/180', async () => {
      const controller = new MechanicLocationController();
      const req = {
        auth: { sub: 'mechanic-123', sessionId: 'session-123' },
        body: { latitude: 90, longitude: 180 },
      } as unknown as Request;
      const { res, status } = makeRes();

      await controller.updateLocation(req, res);

      expect(hoisted.mockUpdateLocation).toHaveBeenCalledWith('mechanic-123', {
        latitude: 90,
        longitude: 180,
      });
      expect(status).toHaveBeenCalledWith(200);
    });

    it('defaults to an empty body when req.body is undefined', async () => {
      const controller = new MechanicLocationController();
      const req = {
        auth: { sub: 'mechanic-123', sessionId: 'session-123' },
        body: undefined,
      } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.updateLocation(req, res);

      expect(hoisted.mockUpdateLocation).not.toHaveBeenCalled();
      expect(status).toHaveBeenCalledWith(400);
      expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'INVALID_LOCATION' }));
    });

    it('returns the AuthError status/code/message when the service throws an AuthError', async () => {
      hoisted.mockUpdateLocation.mockRejectedValueOnce(
        new AuthError('SESSION_EXPIRED', 419, 'Session expired'),
      );

      const controller = new MechanicLocationController();
      const req = {
        auth: { sub: 'mechanic-123', sessionId: 'session-123' },
        body: { latitude: 10.762622, longitude: 106.660172 },
      } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.updateLocation(req, res);

      expect(status).toHaveBeenCalledWith(419);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'failure',
          message: 'Session expired',
          code: 'SESSION_EXPIRED',
        }),
      );
    });

    it('returns 500 with the thrown error message when the service throws a generic Error', async () => {
      hoisted.mockUpdateLocation.mockRejectedValueOnce(new Error('DB unavailable'));

      const controller = new MechanicLocationController();
      const req = {
        auth: { sub: 'mechanic-123', sessionId: 'session-123' },
        body: { latitude: 10.762622, longitude: 106.660172 },
      } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.updateLocation(req, res);

      expect(status).toHaveBeenCalledWith(500);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'error',
          code: 'INTERNAL_SERVER_ERROR',
          message: 'DB unavailable',
        }),
      );
    });

    it('returns a generic 500 message when the service throws a non-Error', async () => {
      hoisted.mockUpdateLocation.mockRejectedValueOnce('boom');

      const controller = new MechanicLocationController();
      const req = {
        auth: { sub: 'mechanic-123', sessionId: 'session-123' },
        body: { latitude: 10.762622, longitude: 106.660172 },
      } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.updateLocation(req, res);

      expect(status).toHaveBeenCalledWith(500);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'Internal server error' }),
      );
    });
  });
});
