import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';

const hoisted = vi.hoisted(() => ({
  mockFindByUserId: vi.fn(async (): Promise<unknown[]> => []),
  mockToResponseList: vi.fn((tokens: unknown[]) => tokens),
  mockFindById: vi.fn(async (): Promise<unknown> => null),
  mockSetEndUserAttributes: vi.fn(),
}));

vi.mock('../../src/services/userVerifyTokenService', () => ({
  UserVerifyTokenService: vi.fn().mockImplementation(function () {
    return {
      findByUserId: hoisted.mockFindByUserId,
      toResponseList: hoisted.mockToResponseList,
    };
  }),
}));

vi.mock('../../src/services/userService', () => ({
  UserService: vi.fn().mockImplementation(function () {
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
      ) => res.status(status).json({ status: 'success', code, state, data }),
    ),
    failure: vi.fn(
      (res: Response, message: string, code: string, status: number, state?: string) =>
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

import { VerifyTokenController } from '../../src/controller/verifyTokenController';

const USER_ID = 'user-1';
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
  uuid: USER_ID,
  deviceId: 'device-1',
  otpVerify: true,
  profileVerify: true,
  TokenStatus: 'success',
  isLogout: false,
  role: 'user',
};

describe('VerifyTokenController.list', () => {
  let controller: VerifyTokenController;

  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.mockToResponseList.mockImplementation((tokens: unknown[]) => tokens);
    hoisted.mockFindById.mockResolvedValue(null);
    controller = new VerifyTokenController();
  });

  it('returns 401 when req.auth is missing', async () => {
    const req = { auth: undefined } as unknown as Request;
    const { res, status } = makeRes();

    await controller.list(req, res);

    expect(status).toHaveBeenCalledWith(401);
    expect(hoisted.mockFindByUserId).not.toHaveBeenCalled();
  });

  it('returns 401 when req.auth.sub is missing', async () => {
    const req = { auth: {} } as unknown as Request;
    const { res, status } = makeRes();

    await controller.list(req, res);

    expect(status).toHaveBeenCalledWith(401);
    expect(hoisted.mockFindByUserId).not.toHaveBeenCalled();
  });

  it('looks up tokens using the authenticated user id, stringified', async () => {
    hoisted.mockFindByUserId.mockResolvedValue([]);
    const req = { auth: { sub: USER_ID }, headers: { 'service-code': SERVICE_CODE } } as unknown as Request;
    const { res } = makeRes();

    await controller.list(req, res);

    expect(hoisted.mockFindByUserId).toHaveBeenCalledWith(USER_ID);
  });

  it('does not update the database with the header service code', async () => {
    hoisted.mockFindByUserId.mockResolvedValue([]);
    hoisted.mockFindById.mockResolvedValue({ serviceCode: SERVICE_CODE });
    const req = { auth: { sub: USER_ID }, headers: { 'service-code': SERVICE_CODE } } as unknown as Request;
    const { res } = makeRes();

    await controller.list(req, res);

    expect(hoisted.mockFindById).toHaveBeenCalledWith(USER_ID);
  });

  it('returns 400 INVALID_SERVICE_CODE when the header does not match the stored service code', async () => {
    hoisted.mockFindById.mockResolvedValue({ serviceCode: 'stored-service-code' });
    const req = { auth: { sub: USER_ID }, headers: { 'service-code': SERVICE_CODE } } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.list(req, res);

    expect(status).toHaveBeenCalledWith(400);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'INVALID_SERVICE_CODE', message: 'Invalid service code' }),
    );
    expect(hoisted.mockFindByUserId).not.toHaveBeenCalled();
  });

  it('proceeds when the user has no stored service code yet, regardless of the header', async () => {
    hoisted.mockFindById.mockResolvedValue({ serviceCode: null });
    hoisted.mockFindByUserId.mockResolvedValue([{}]);
    hoisted.mockToResponseList.mockReturnValue([verifiedToken]);
    const req = { auth: { sub: USER_ID }, headers: { 'service-code': SERVICE_CODE } } as unknown as Request;
    const { res, status } = makeRes();

    await controller.list(req, res);

    expect(status).toHaveBeenCalledWith(200);
  });

  it('returns 404 when the user has no verify tokens', async () => {
    hoisted.mockFindByUserId.mockResolvedValue([]);
    hoisted.mockToResponseList.mockReturnValue([]);
    const req = { auth: { sub: USER_ID }, headers: { 'service-code': SERVICE_CODE } } as unknown as Request;
    const { res, status } = makeRes();

    await controller.list(req, res);

    expect(status).toHaveBeenCalledWith(404);
  });

  it('returns 401 when any token has otpVerify false', async () => {
    hoisted.mockFindByUserId.mockResolvedValue([{}]);
    hoisted.mockToResponseList.mockReturnValue([{ ...verifiedToken, otpVerify: false }]);
    const req = { auth: { sub: USER_ID }, headers: { 'service-code': SERVICE_CODE } } as unknown as Request;
    const { res, status } = makeRes();

    await controller.list(req, res);

    expect(status).toHaveBeenCalledWith(401);
  });

  it('returns 401 when any token has profileVerify false', async () => {
    hoisted.mockFindByUserId.mockResolvedValue([{}]);
    hoisted.mockToResponseList.mockReturnValue([{ ...verifiedToken, profileVerify: false }]);
    const req = { auth: { sub: USER_ID }, headers: { 'service-code': SERVICE_CODE } } as unknown as Request;
    const { res, status } = makeRes();

    await controller.list(req, res);

    expect(status).toHaveBeenCalledWith(401);
  });

  it('returns 200 with the verify token list when all tokens are fully verified', async () => {
    hoisted.mockFindById.mockResolvedValue({ serviceCode: SERVICE_CODE, userId: '12345678' });
    hoisted.mockFindByUserId.mockResolvedValue([{}]);
    hoisted.mockToResponseList.mockReturnValue([verifiedToken]);
    const req = { auth: { sub: USER_ID }, headers: { 'service-code': SERVICE_CODE } } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.list(req, res);

    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'VERIFY_TOKEN_LIST_SUCCESS',
        state: 'user_verify_token_list',
        data: [{ ...verifiedToken, userId: '12345678', serviceCode: SERVICE_CODE }],
      }),
    );
  });

  it('tags the trace with the verified account id and the user role only', async () => {
    hoisted.mockFindByUserId.mockResolvedValue([{}]);
    hoisted.mockToResponseList.mockReturnValue([verifiedToken]);
    const req = { auth: { sub: USER_ID, deviceId: 'device-1' }, headers: { 'service-code': SERVICE_CODE } } as unknown as Request;
    const { res } = makeRes();

    await controller.list(req, res);

    expect(hoisted.mockSetEndUserAttributes).toHaveBeenCalledTimes(1);
    expect(hoisted.mockSetEndUserAttributes).toHaveBeenCalledWith('user', USER_ID);
  });

  it('does not tag the trace when the request is unauthenticated', async () => {
    const req = { auth: undefined } as unknown as Request;
    const { res } = makeRes();

    await controller.list(req, res);

    expect(hoisted.mockSetEndUserAttributes).not.toHaveBeenCalled();
  });

  it('returns 500 when the service throws an Error', async () => {
    hoisted.mockFindByUserId.mockRejectedValue(new Error('DB unavailable'));
    const req = { auth: { sub: USER_ID }, headers: { 'service-code': SERVICE_CODE } } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.list(req, res);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'INTERNAL_SERVER_ERROR',
        message: 'DB unavailable',
        state: 'user_verify_token_list',
      }),
    );
  });

  it('returns a generic 500 message when the service throws a non-Error', async () => {
    hoisted.mockFindByUserId.mockRejectedValue('boom');
    const req = { auth: { sub: USER_ID }, headers: { 'service-code': SERVICE_CODE } } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.list(req, res);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Internal server error' }),
    );
  });
});

describe('VerifyTokenController.list with the user loaded by the auth middleware', () => {
  let controller: VerifyTokenController;

  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.mockToResponseList.mockImplementation((tokens: unknown[]) => tokens);
    controller = new VerifyTokenController();
  });

  it('answers from req.authUser without querying the user again', async () => {
    hoisted.mockFindByUserId.mockResolvedValue([{}]);
    hoisted.mockToResponseList.mockReturnValue([verifiedToken]);
    const req = {
      auth: { sub: USER_ID },
      authUser: { serviceCode: SERVICE_CODE, userId: '12345678' },
      headers: { 'service-code': SERVICE_CODE },
    } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.list(req, res);

    expect(hoisted.mockFindById).not.toHaveBeenCalled();
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [{ ...verifiedToken, userId: '12345678', serviceCode: SERVICE_CODE }],
      }),
    );
  });

  it('still rejects a service-code mismatch, before any query', async () => {
    const req = {
      auth: { sub: USER_ID },
      authUser: { serviceCode: 'stored-service-code' },
      headers: { 'service-code': SERVICE_CODE },
    } as unknown as Request;
    const { res, status } = makeRes();

    await controller.list(req, res);

    expect(status).toHaveBeenCalledWith(400);
    expect(hoisted.mockFindById).not.toHaveBeenCalled();
    expect(hoisted.mockFindByUserId).not.toHaveBeenCalled();
  });
});
