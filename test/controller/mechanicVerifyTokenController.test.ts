import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';

const hoisted = vi.hoisted(() => ({
  mockFindByMechanicId: vi.fn(async (): Promise<unknown[]> => []),
  mockToResponseList: vi.fn((tokens: unknown[]) => tokens),
  mockFindById: vi.fn(async (): Promise<unknown> => null),
  mockSetEndUserAttributes: vi.fn(),
}));

vi.mock('../../src/services/mechanicVerifyTokenService', () => ({
  MechanicVerifyTokenService: vi.fn().mockImplementation(function () {
    return {
      findByMechanicId: hoisted.mockFindByMechanicId,
      toResponseList: hoisted.mockToResponseList,
    };
  }),
}));

vi.mock('../../src/services/mechanicService', () => ({
  MechanicService: vi.fn().mockImplementation(function () {
    return {
      findById: hoisted.mockFindById,
    };
  }),
}));

vi.mock('../../src/utils', () => ({
  setEndUserAttributes: hoisted.mockSetEndUserAttributes,
  ApiResponse: {
    success: vi.fn(
      (
        res: Response,
        data: unknown,
        _msg: string,
        code: string,
        status = 200,
        state?: string,
        service?: { name: string; appVersion: string; appRelease: 'true' },
      ) =>
        res
          .status(status)
          .json({ status: 'success', code, state, data, ...(service ? { service } : {}) }),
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
  ErrorCodeUtiles: {
    INVALID_SERVICE_CODE: {
      code: 'INVALID_SERVICE_CODE',
      statusCode: 400,
      message: 'Invalid service code',
    },
  },
}));

import { MechanicVerifyTokenController } from '../../src/controller/mechanicVerifyTokenController';

const MECHANIC_ID = 'mechanic-1';
const SERVICE_CODE = 'integration-test-service';

function makeRes() {
  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  return {
    req: { headers: { 'service-code': SERVICE_CODE } } as unknown as Request,
    res: { status, locals: {} } as unknown as Response,
    status,
    json,
  };
}

const verifiedToken = {
  uuid: MECHANIC_ID,
  deviceId: 'device-1',
  otpVerify: true,
  profileVerify: true,
  TokenStatus: 'success',
  isLogout: false,
  role: 'mechanic',
};

describe('MechanicVerifyTokenController.list', () => {
  let controller: MechanicVerifyTokenController;
  const originalAppVersion = process.env.APP_VERSION;

  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.mockToResponseList.mockImplementation((tokens: unknown[]) => tokens);
    hoisted.mockFindById.mockResolvedValue(null);
    controller = new MechanicVerifyTokenController();
  });

  afterEach(() => {
    if (originalAppVersion === undefined) {
      delete process.env.APP_VERSION;
    } else {
      process.env.APP_VERSION = originalAppVersion;
    }
  });

  it('returns 401 when req.auth is missing', async () => {
    const req = { auth: undefined } as unknown as Request;
    const { res, status } = makeRes();

    await controller.list(req, res);

    expect(status).toHaveBeenCalledWith(401);
    expect(hoisted.mockFindByMechanicId).not.toHaveBeenCalled();
  });

  it('returns 401 when req.auth.sub is missing', async () => {
    const req = { auth: {} } as unknown as Request;
    const { res, status } = makeRes();

    await controller.list(req, res);

    expect(status).toHaveBeenCalledWith(401);
    expect(hoisted.mockFindByMechanicId).not.toHaveBeenCalled();
  });

  it('looks up tokens using the authenticated mechanic id, stringified', async () => {
    hoisted.mockFindByMechanicId.mockResolvedValue([]);
    const req = {
      auth: { sub: MECHANIC_ID },
      headers: { 'service-code': SERVICE_CODE },
    } as unknown as Request;
    const { res } = makeRes();

    await controller.list(req, res);

    expect(hoisted.mockFindByMechanicId).toHaveBeenCalledWith(MECHANIC_ID);
  });

  it('does not update the database with the header service code', async () => {
    hoisted.mockFindByMechanicId.mockResolvedValue([]);
    hoisted.mockFindById.mockResolvedValue({ serviceCode: SERVICE_CODE });
    const req = {
      auth: { sub: MECHANIC_ID },
      headers: { 'service-code': SERVICE_CODE },
    } as unknown as Request;
    const { res } = makeRes();

    await controller.list(req, res);

    expect(hoisted.mockFindById).toHaveBeenCalledWith(MECHANIC_ID);
  });

  it('returns 400 INVALID_SERVICE_CODE when the header does not match the stored service code', async () => {
    hoisted.mockFindById.mockResolvedValue({ serviceCode: 'stored-service-code' });
    const req = {
      auth: { sub: MECHANIC_ID },
      headers: { 'service-code': SERVICE_CODE },
    } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.list(req, res);

    expect(status).toHaveBeenCalledWith(400);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'INVALID_SERVICE_CODE', message: 'Invalid service code' }),
    );
    expect(hoisted.mockFindByMechanicId).not.toHaveBeenCalled();
  });

  it('proceeds when the mechanic has no stored service code yet, regardless of the header', async () => {
    hoisted.mockFindById.mockResolvedValue({ serviceCode: null });
    hoisted.mockFindByMechanicId.mockResolvedValue([{}]);
    hoisted.mockToResponseList.mockReturnValue([verifiedToken]);
    const req = {
      auth: { sub: MECHANIC_ID },
      headers: { 'service-code': SERVICE_CODE },
    } as unknown as Request;
    const { res, status } = makeRes();

    await controller.list(req, res);

    expect(status).toHaveBeenCalledWith(200);
  });

  it('returns 404 when the mechanic has no verify tokens', async () => {
    hoisted.mockFindByMechanicId.mockResolvedValue([]);
    hoisted.mockToResponseList.mockReturnValue([]);
    const req = {
      auth: { sub: MECHANIC_ID },
      headers: { 'service-code': SERVICE_CODE },
    } as unknown as Request;
    const { res, status } = makeRes();

    await controller.list(req, res);

    expect(status).toHaveBeenCalledWith(404);
  });

  it('returns 401 "mechanic not complete profile" when any token has otpVerify false', async () => {
    hoisted.mockFindByMechanicId.mockResolvedValue([{}]);
    hoisted.mockToResponseList.mockReturnValue([{ ...verifiedToken, otpVerify: false }]);
    const req = {
      auth: { sub: MECHANIC_ID },
      headers: { 'service-code': SERVICE_CODE },
    } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.list(req, res);

    expect(status).toHaveBeenCalledWith(401);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'mechanic not complete profile' }),
    );
  });

  it('returns 401 when any token has profileVerify false', async () => {
    hoisted.mockFindByMechanicId.mockResolvedValue([{}]);
    hoisted.mockToResponseList.mockReturnValue([{ ...verifiedToken, profileVerify: false }]);
    const req = {
      auth: { sub: MECHANIC_ID },
      headers: { 'service-code': SERVICE_CODE },
    } as unknown as Request;
    const { res, status } = makeRes();

    await controller.list(req, res);

    expect(status).toHaveBeenCalledWith(401);
  });

  it('returns 200 with the verify token list when all tokens are fully verified', async () => {
    hoisted.mockFindById.mockResolvedValue({ serviceCode: SERVICE_CODE, mechanicId: '87654321' });
    hoisted.mockFindByMechanicId.mockResolvedValue([{}]);
    hoisted.mockToResponseList.mockReturnValue([verifiedToken]);
    const req = {
      auth: { sub: MECHANIC_ID },
      headers: { 'service-code': SERVICE_CODE },
    } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.list(req, res);

    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'VERIFY_TOKEN_LIST_SUCCESS',
        state: 'mechanic_verify_token_list',
        data: [{ ...verifiedToken, mechanicId: '87654321', serviceCode: SERVICE_CODE }],
      }),
    );
  });

  it('adds sos release metadata when APPVERSION matches APP_VERSION', async () => {
    process.env.APP_VERSION = '2.4.0';
    hoisted.mockFindByMechanicId.mockResolvedValue([{}]);
    hoisted.mockToResponseList.mockReturnValue([verifiedToken]);
    const req = {
      auth: { sub: MECHANIC_ID },
      headers: { 'service-code': SERVICE_CODE, appversion: '2.4.0' },
    } as unknown as Request;
    const { res, json } = makeRes();

    await controller.list(req, res);

    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [expect.objectContaining({ uuid: MECHANIC_ID })],
        service: { name: 'sos', appVersion: '2.4.0', appRelease: 'true' },
      }),
    );
  });

  it('omits sos release metadata when APPVERSION does not match APP_VERSION', async () => {
    process.env.APP_VERSION = '2.4.0';
    hoisted.mockFindByMechanicId.mockResolvedValue([{}]);
    hoisted.mockToResponseList.mockReturnValue([verifiedToken]);
    const req = {
      auth: { sub: MECHANIC_ID },
      headers: { 'service-code': SERVICE_CODE, appversion: '2.4.1' },
    } as unknown as Request;
    const { res, json } = makeRes();

    await controller.list(req, res);

    expect(json).toHaveBeenCalledWith(expect.not.objectContaining({ service: expect.anything() }));
  });

  it('tags the trace with the verified account id and the mechanic role only', async () => {
    hoisted.mockFindByMechanicId.mockResolvedValue([{}]);
    hoisted.mockToResponseList.mockReturnValue([verifiedToken]);
    const req = {
      auth: { sub: MECHANIC_ID, deviceId: 'device-1' },
      headers: { 'service-code': SERVICE_CODE },
    } as unknown as Request;
    const { res } = makeRes();

    await controller.list(req, res);

    expect(hoisted.mockSetEndUserAttributes).toHaveBeenCalledTimes(1);
    expect(hoisted.mockSetEndUserAttributes).toHaveBeenCalledWith('mechanic', MECHANIC_ID);
  });

  it('does not tag the trace when the request is unauthenticated', async () => {
    const req = { auth: undefined } as unknown as Request;
    const { res } = makeRes();

    await controller.list(req, res);

    expect(hoisted.mockSetEndUserAttributes).not.toHaveBeenCalled();
  });

  it('returns 500 when the service throws an Error', async () => {
    hoisted.mockFindByMechanicId.mockRejectedValue(new Error('DB unavailable'));
    const req = {
      auth: { sub: MECHANIC_ID },
      headers: { 'service-code': SERVICE_CODE },
    } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.list(req, res);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'INTERNAL_SERVER_ERROR',
        message: 'DB unavailable',
        state: 'mechanic_verify_token_list',
      }),
    );
  });

  it('returns a generic 500 message when the service throws a non-Error', async () => {
    hoisted.mockFindByMechanicId.mockRejectedValue('boom');
    const req = {
      auth: { sub: MECHANIC_ID },
      headers: { 'service-code': SERVICE_CODE },
    } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.list(req, res);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Internal server error' }),
    );
  });
});

describe('MechanicVerifyTokenController.list with the mechanic loaded by the auth middleware', () => {
  let controller: MechanicVerifyTokenController;

  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.mockToResponseList.mockImplementation((tokens: unknown[]) => tokens);
    controller = new MechanicVerifyTokenController();
  });

  it('answers from req.authMechanic without querying the mechanic again', async () => {
    hoisted.mockFindByMechanicId.mockResolvedValue([{}]);
    hoisted.mockToResponseList.mockReturnValue([verifiedToken]);
    const req = {
      auth: { sub: MECHANIC_ID },
      authMechanic: { serviceCode: SERVICE_CODE, mechanicId: '87654321' },
      headers: { 'service-code': SERVICE_CODE },
    } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.list(req, res);

    expect(hoisted.mockFindById).not.toHaveBeenCalled();
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [{ ...verifiedToken, mechanicId: '87654321', serviceCode: SERVICE_CODE }],
      }),
    );
  });

  it('still rejects a service-code mismatch, before any query', async () => {
    const req = {
      auth: { sub: MECHANIC_ID },
      authMechanic: { serviceCode: 'stored-service-code' },
      headers: { 'service-code': SERVICE_CODE },
    } as unknown as Request;
    const { res, status } = makeRes();

    await controller.list(req, res);

    expect(status).toHaveBeenCalledWith(400);
    expect(hoisted.mockFindById).not.toHaveBeenCalled();
    expect(hoisted.mockFindByMechanicId).not.toHaveBeenCalled();
  });
});
