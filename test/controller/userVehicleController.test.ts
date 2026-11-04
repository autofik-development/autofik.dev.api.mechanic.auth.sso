import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';

const hoisted = vi.hoisted(() => ({
  mockListVehicles: vi.fn(),
  mockGetVehicle: vi.fn(),
  mockCreateVehicle: vi.fn(),
  mockUpdateVehicle: vi.fn(),
  mockDeleteVehicle: vi.fn(),
  mockUploadNewVehicleImage: vi.fn(),
  mockReplaceVehicleImage: vi.fn(),
  mockEnsureVerificationRecord: vi.fn(),
  mockUpdateProfileVerify: vi.fn(),
}));

vi.mock('../../src/services/userVehicleService', () => ({
  UserVehicleService: vi.fn().mockImplementation(function () {
    return {
      listVehicles: hoisted.mockListVehicles,
      getVehicle: hoisted.mockGetVehicle,
      createVehicle: hoisted.mockCreateVehicle,
      updateVehicle: hoisted.mockUpdateVehicle,
      deleteVehicle: hoisted.mockDeleteVehicle,
      uploadNewVehicleImage: hoisted.mockUploadNewVehicleImage,
      replaceVehicleImage: hoisted.mockReplaceVehicleImage,
    };
  }),
}));

vi.mock('../../src/services/userService', () => ({
  UserService: vi.fn().mockImplementation(function () {
    return {
      ensureVerificationRecord: hoisted.mockEnsureVerificationRecord,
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
      this.name = 'AuthError';
    }
  },
  ErrorCodeUtiles: {
    INVALID_TOKEN: { message: 'Invalid or expired token', code: 'INVALID_TOKEN' },
  },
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
  SessionServiceUtiles: vi.fn().mockImplementation(function () {
    return {
      updateProfileVerify: hoisted.mockUpdateProfileVerify,
    };
  }),
}));

import { UserVehicleController } from '../../src/controller/userVehicleController';
import { AuthError } from '../../src/utils';

const OFFSET_MS = 7 * 60 * 60 * 1000;
function fmtExpected(d: Date | string | null | undefined): string | null {
  if (!d) return null;
  const date = d instanceof Date ? d : new Date(d);
  if (isNaN(date.getTime())) return null;
  return new Date(date.getTime() + OFFSET_MS).toISOString().replace('T', ' ').slice(0, 19);
}

function makeRes() {
  const json = vi.fn();
  const end = vi.fn();
  const status = vi.fn(() => ({ json, end }));
  return { res: { status } as unknown as Response, status, json, end };
}

const AUTH = { sub: 'user-1', deviceId: 'dev-1', role: 'user', sessionId: 'session-1' };

describe('UserVehicleController.listVehicles', () => {
  let controller: UserVehicleController;

  beforeEach(() => {
    vi.clearAllMocks();
    controller = new UserVehicleController();
  });

  it('returns 401 when req.auth is missing', async () => {
    const req = { auth: undefined } as unknown as Request;
    const { res, status } = makeRes();

    await controller.listVehicles(req, res);

    expect(status).toHaveBeenCalledWith(401);
    expect(hoisted.mockListVehicles).not.toHaveBeenCalled();
  });

  it('returns 200 with an empty formatted list', async () => {
    hoisted.mockListVehicles.mockResolvedValue([]);
    const req = { auth: AUTH } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.listVehicles(req, res);

    expect(hoisted.mockListVehicles).toHaveBeenCalledWith('user-1');
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'VEHICLE_LIST_SUCCESS',
        state: 'user_vehicle_list',
        data: { vehicles: [] },
      }),
    );
  });

  it('formats each vehicle date field (valid Date, invalid string, null)', async () => {
    const vehicles = [
      {
        id: 'v1',
        carBrand: 'Toyota',
        isActive: true,
        createdAt: new Date('2024-03-05T10:15:30.000Z'),
        updatedAt: '2024-03-06T08:00:00.000Z',
      },
      {
        id: 'v2',
        carBrand: 'Honda',
        isActive: true,
        createdAt: 'not-a-date',
        updatedAt: null,
      },
    ];
    hoisted.mockListVehicles.mockResolvedValue(vehicles);
    const req = { auth: AUTH } as unknown as Request;
    const { res, json } = makeRes();

    await controller.listVehicles(req, res);

    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          vehicles: [
            {
              id: 'v1',
              carBrand: 'Toyota',
              isActive: true,
              createdAt: fmtExpected(vehicles[0].createdAt),
              updatedAt: fmtExpected(vehicles[0].updatedAt),
            },
            {
              id: 'v2',
              carBrand: 'Honda',
              isActive: true,
              createdAt: null,
              updatedAt: null,
            },
          ],
        },
      }),
    );
  });

  it('includes inactive vehicles in the list', async () => {
    const vehicles = [
      { id: 'v1', carBrand: 'Toyota', isActive: true },
      { id: 'v2', carBrand: 'Honda', isActive: false },
    ];
    hoisted.mockListVehicles.mockResolvedValue(vehicles);
    const req = { auth: AUTH } as unknown as Request;
    const { res, json } = makeRes();

    await controller.listVehicles(req, res);

    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          vehicles: [
            expect.objectContaining({ id: 'v1' }),
            expect.objectContaining({ id: 'v2' }),
          ],
        },
      }),
    );
  });

  it('returns 500 when the service throws a generic Error', async () => {
    hoisted.mockListVehicles.mockRejectedValue(new Error('DB down'));
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const req = { auth: AUTH } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.listVehicles(req, res);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'INTERNAL_SERVER_ERROR',
        message: 'DB down',
        state: 'user_vehicle_list',
      }),
    );
    errSpy.mockRestore();
  });

  it('returns a generic 500 message when a non-Error value is thrown', async () => {
    hoisted.mockListVehicles.mockRejectedValue('boom');
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const req = { auth: AUTH } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.listVehicles(req, res);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Internal server error' }),
    );
    errSpy.mockRestore();
  });
});

describe('UserVehicleController.getVehicle', () => {
  let controller: UserVehicleController;

  beforeEach(() => {
    vi.clearAllMocks();
    controller = new UserVehicleController();
  });

  it('returns 401 when req.auth is missing', async () => {
    const req = { auth: undefined, params: { id: 'v1' } } as unknown as Request;
    const { res, status } = makeRes();

    await controller.getVehicle(req, res);

    expect(status).toHaveBeenCalledWith(401);
    expect(hoisted.mockGetVehicle).not.toHaveBeenCalled();
  });

  it('stringifies req.params.id and returns the formatted vehicle', async () => {
    hoisted.mockGetVehicle.mockResolvedValue({ id: 'v1', carBrand: 'Toyota' });
    const req = { auth: AUTH, params: { id: 'v1' } } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.getVehicle(req, res);

    expect(hoisted.mockGetVehicle).toHaveBeenCalledWith('v1', 'user-1');
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'VEHICLE_GET_SUCCESS',
        state: 'user_vehicle_get',
        data: { vehicle: { id: 'v1', carBrand: 'Toyota', createdAt: null, updatedAt: null } },
      }),
    );
  });

  it('formats to a null vehicle when the service resolves a falsy value', async () => {
    hoisted.mockGetVehicle.mockResolvedValue(null);
    const req = { auth: AUTH, params: { id: 'v1' } } as unknown as Request;
    const { res, json } = makeRes();

    await controller.getVehicle(req, res);

    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ data: { vehicle: null } }),
    );
  });

  it('returns the AuthError status/code/message when the vehicle is not found', async () => {
    hoisted.mockGetVehicle.mockRejectedValue(new AuthError('VEHICLE_NOT_FOUND', 404, 'Vehicle not found'));
    const req = { auth: AUTH, params: { id: 'missing' } } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.getVehicle(req, res);

    expect(status).toHaveBeenCalledWith(404);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'VEHICLE_NOT_FOUND',
        message: 'Vehicle not found',
        state: 'user_vehicle_get',
      }),
    );
  });

  it('returns the AuthError status/code/message when the vehicle belongs to another user', async () => {
    hoisted.mockGetVehicle.mockRejectedValue(new AuthError('VEHICLE_FORBIDDEN', 403, 'Access denied'));
    const req = { auth: AUTH, params: { id: 'v1' } } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.getVehicle(req, res);

    expect(status).toHaveBeenCalledWith(403);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'VEHICLE_FORBIDDEN' }));
  });

  it('returns 500 when the service throws a generic Error', async () => {
    hoisted.mockGetVehicle.mockRejectedValue(new Error('DB down'));
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const req = { auth: AUTH, params: { id: 'v1' } } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.getVehicle(req, res);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'INTERNAL_SERVER_ERROR' }));
    errSpy.mockRestore();
  });

  it('returns a generic 500 message when a non-Error value is thrown', async () => {
    hoisted.mockGetVehicle.mockRejectedValue('boom');
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const req = { auth: AUTH, params: { id: 'v1' } } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.getVehicle(req, res);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Internal server error' }),
    );
    errSpy.mockRestore();
  });
});

describe('UserVehicleController.createVehicle', () => {
  let controller: UserVehicleController;

  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.mockCreateVehicle.mockResolvedValue({ id: 'v1' });
    hoisted.mockEnsureVerificationRecord.mockResolvedValue(false);
    hoisted.mockUpdateProfileVerify.mockResolvedValue(undefined);
    controller = new UserVehicleController();
  });

  it('returns 401 when req.auth is missing', async () => {
    const req = { auth: undefined, body: {} } as unknown as Request;
    const { res, status } = makeRes();

    await controller.createVehicle(req, res);

    expect(status).toHaveBeenCalledWith(401);
    expect(hoisted.mockCreateVehicle).not.toHaveBeenCalled();
  });

  it('stringifies all provided fields and passes them to the service', async () => {
    const req = {
      auth: AUTH,
      body: {
        carBrand: 'Toyota',
        carModel: 'Corolla',
        carModelYear: 2020,
        fuelType: 'petrol',
        licensePlate: 'ABC-123',
      },
    } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.createVehicle(req, res);

    expect(hoisted.mockCreateVehicle).toHaveBeenCalledWith('user-1', {
      carBrand: 'Toyota',
      carModel: 'Corolla',
      carModelYear: '2020',
      fuelType: 'petrol',
      licensePlate: 'ABC-123',
    });
    expect(status).toHaveBeenCalledWith(201);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'VEHICLE_CREATE_SUCCESS', state: 'user_vehicle_create' }),
    );
  });

  it('falls back to an empty object when req.body itself is missing', async () => {
    const req = { auth: AUTH } as unknown as Request;
    const { res, status } = makeRes();

    await controller.createVehicle(req, res);

    expect(hoisted.mockCreateVehicle).toHaveBeenCalledWith('user-1', {
      carBrand: undefined,
      carModel: undefined,
      carModelYear: undefined,
      fuelType: undefined,
      licensePlate: undefined,
    });
    expect(status).toHaveBeenCalledWith(201);
  });

  it('leaves all fields undefined when the body is empty, and drops a non-string fuelType', async () => {
    const req = { auth: AUTH, body: { fuelType: 123 } } as unknown as Request;
    const { res } = makeRes();

    await controller.createVehicle(req, res);

    expect(hoisted.mockCreateVehicle).toHaveBeenCalledWith('user-1', {
      carBrand: undefined,
      carModel: undefined,
      carModelYear: undefined,
      fuelType: undefined,
      licensePlate: undefined,
    });
  });

  it('passes isActive through as a real boolean when provided as a boolean', async () => {
    const req = { auth: AUTH, body: { isActive: false } } as unknown as Request;
    const { res } = makeRes();

    await controller.createVehicle(req, res);

    expect(hoisted.mockCreateVehicle).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ isActive: false }),
    );
  });

  it('parses a stringified isActive value from a multipart form body', async () => {
    const req = { auth: AUTH, body: { isActive: 'false' } } as unknown as Request;
    const { res } = makeRes();

    await controller.createVehicle(req, res);

    expect(hoisted.mockCreateVehicle).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ isActive: false }),
    );
  });

  it('uploads the image file when one is provided and includes the URL in the create payload', async () => {
    hoisted.mockUploadNewVehicleImage.mockResolvedValue('https://minio.example/vehicle.jpg');
    const req = {
      auth: AUTH,
      body: { carBrand: 'Toyota' },
      file: { buffer: Buffer.from('img'), mimetype: 'image/png', originalname: 'a.png' },
    } as unknown as Request;
    const { res, status } = makeRes();

    await controller.createVehicle(req, res);

    expect(hoisted.mockUploadNewVehicleImage).toHaveBeenCalledWith(
      'user-1',
      Buffer.from('img'),
      'image/png',
      'a.png',
    );
    expect(hoisted.mockCreateVehicle).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ image: 'https://minio.example/vehicle.jpg' }),
    );
    expect(status).toHaveBeenCalledWith(201);
  });

  it('returns UPLOAD_ERROR without creating the vehicle when the image upload fails', async () => {
    hoisted.mockUploadNewVehicleImage.mockRejectedValue(new Error('minio down'));
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const req = {
      auth: AUTH,
      body: {},
      file: { buffer: Buffer.from('img'), mimetype: 'image/png', originalname: 'a.png' },
    } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.createVehicle(req, res);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'UPLOAD_ERROR' }));
    expect(hoisted.mockCreateVehicle).not.toHaveBeenCalled();
    errSpy.mockRestore();
  });

  it('marks the session profileVerify true when ensureVerificationRecord resolves true', async () => {
    hoisted.mockEnsureVerificationRecord.mockResolvedValue(true);
    const req = { auth: AUTH, body: {} } as unknown as Request;
    const { res } = makeRes();

    await controller.createVehicle(req, res);

    expect(hoisted.mockUpdateProfileVerify).toHaveBeenCalledWith('session-1', true);
  });

  it('marks the session profileVerify false when ensureVerificationRecord resolves false', async () => {
    hoisted.mockEnsureVerificationRecord.mockResolvedValue(false);
    const req = { auth: AUTH, body: {} } as unknown as Request;
    const { res } = makeRes();

    await controller.createVehicle(req, res);

    expect(hoisted.mockUpdateProfileVerify).toHaveBeenCalledWith('session-1', false);
  });

  it('returns 500 when the service throws a generic Error', async () => {
    hoisted.mockCreateVehicle.mockRejectedValue(new Error('DB down'));
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const req = { auth: AUTH, body: {} } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.createVehicle(req, res);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'INTERNAL_SERVER_ERROR', state: 'user_vehicle_create' }),
    );
    errSpy.mockRestore();
  });

  it('returns a generic 500 message when a non-Error value is thrown', async () => {
    hoisted.mockCreateVehicle.mockRejectedValue('boom');
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const req = { auth: AUTH, body: {} } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.createVehicle(req, res);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Internal server error' }),
    );
    errSpy.mockRestore();
  });
});

describe('UserVehicleController.updateVehicle', () => {
  let controller: UserVehicleController;

  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.mockUpdateVehicle.mockResolvedValue({ id: 'v1', carBrand: 'Toyota' });
    controller = new UserVehicleController();
  });

  it('returns 401 when req.auth is missing', async () => {
    const req = { auth: undefined, params: { id: 'v1' }, body: {} } as unknown as Request;
    const { res, status } = makeRes();

    await controller.updateVehicle(req, res);

    expect(status).toHaveBeenCalledWith(401);
    expect(hoisted.mockUpdateVehicle).not.toHaveBeenCalled();
  });

  it('stringifies id and provided fields, returns the formatted vehicle', async () => {
    const req = {
      auth: AUTH,
      params: { id: 'v1' },
      body: { carBrand: 'Honda', fuelType: 'diesel' },
    } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.updateVehicle(req, res);

    expect(hoisted.mockUpdateVehicle).toHaveBeenCalledWith('v1', 'user-1', {
      carBrand: 'Honda',
      carModel: undefined,
      carModelYear: undefined,
      fuelType: 'diesel',
      licensePlate: undefined,
    });
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'VEHICLE_UPDATE_SUCCESS', state: 'user_vehicle_update' }),
    );
  });

  it('falls back to an empty object when req.body itself is missing', async () => {
    const req = { auth: AUTH, params: { id: 'v1' } } as unknown as Request;
    const { res, status } = makeRes();

    await controller.updateVehicle(req, res);

    expect(hoisted.mockUpdateVehicle).toHaveBeenCalledWith('v1', 'user-1', {
      carBrand: undefined,
      carModel: undefined,
      carModelYear: undefined,
      fuelType: undefined,
      licensePlate: undefined,
    });
    expect(status).toHaveBeenCalledWith(200);
  });

  it('stringifies every field when all are provided', async () => {
    const req = {
      auth: AUTH,
      params: { id: 'v1' },
      body: {
        carBrand: 'Honda',
        carModel: 'Civic',
        carModelYear: 2021,
        fuelType: 'diesel',
        licensePlate: 'XYZ-999',
      },
    } as unknown as Request;
    const { res } = makeRes();

    await controller.updateVehicle(req, res);

    expect(hoisted.mockUpdateVehicle).toHaveBeenCalledWith('v1', 'user-1', {
      carBrand: 'Honda',
      carModel: 'Civic',
      carModelYear: '2021',
      fuelType: 'diesel',
      licensePlate: 'XYZ-999',
    });
  });

  it('returns the AuthError status/code/message when the vehicle is forbidden', async () => {
    hoisted.mockUpdateVehicle.mockRejectedValue(
      new AuthError('VEHICLE_FORBIDDEN', 403, 'Access denied'),
    );
    const req = { auth: AUTH, params: { id: 'v1' }, body: {} } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.updateVehicle(req, res);

    expect(status).toHaveBeenCalledWith(403);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'VEHICLE_FORBIDDEN', state: 'user_vehicle_update' }),
    );
  });

  it('parses a boolean isActive and forwards it to the service', async () => {
    const req = {
      auth: AUTH,
      params: { id: 'v1' },
      body: { isActive: 'true' },
    } as unknown as Request;
    const { res } = makeRes();

    await controller.updateVehicle(req, res);

    expect(hoisted.mockUpdateVehicle).toHaveBeenCalledWith(
      'v1',
      'user-1',
      expect.objectContaining({ isActive: true }),
    );
  });

  it('replaces the image when a file is uploaded and includes the new URL in the update payload', async () => {
    hoisted.mockReplaceVehicleImage.mockResolvedValue('https://minio.example/new.jpg');
    const req = {
      auth: AUTH,
      params: { id: 'v1' },
      body: {},
      file: { buffer: Buffer.from('img'), mimetype: 'image/png', originalname: 'a.png' },
    } as unknown as Request;
    const { res, status } = makeRes();

    await controller.updateVehicle(req, res);

    expect(hoisted.mockReplaceVehicleImage).toHaveBeenCalledWith(
      'v1',
      'user-1',
      Buffer.from('img'),
      'image/png',
      'a.png',
    );
    expect(hoisted.mockUpdateVehicle).toHaveBeenCalledWith(
      'v1',
      'user-1',
      expect.objectContaining({ image: 'https://minio.example/new.jpg' }),
    );
    expect(status).toHaveBeenCalledWith(200);
  });

  it('propagates the AuthError from a failed image replace without touching the vehicle fields', async () => {
    hoisted.mockReplaceVehicleImage.mockRejectedValue(
      new AuthError('VEHICLE_NOT_FOUND', 404, 'Vehicle not found'),
    );
    const req = {
      auth: AUTH,
      params: { id: 'missing' },
      body: {},
      file: { buffer: Buffer.from('img'), mimetype: 'image/png', originalname: 'a.png' },
    } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.updateVehicle(req, res);

    expect(status).toHaveBeenCalledWith(404);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'VEHICLE_NOT_FOUND' }));
    expect(hoisted.mockUpdateVehicle).not.toHaveBeenCalled();
  });

  it('returns UPLOAD_ERROR when the image replace fails with a generic error', async () => {
    hoisted.mockReplaceVehicleImage.mockRejectedValue(new Error('minio down'));
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const req = {
      auth: AUTH,
      params: { id: 'v1' },
      body: {},
      file: { buffer: Buffer.from('img'), mimetype: 'image/png', originalname: 'a.png' },
    } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.updateVehicle(req, res);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'UPLOAD_ERROR' }));
    expect(hoisted.mockUpdateVehicle).not.toHaveBeenCalled();
    errSpy.mockRestore();
  });

  it('returns 500 when the service throws a generic Error', async () => {
    hoisted.mockUpdateVehicle.mockRejectedValue(new Error('DB down'));
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const req = { auth: AUTH, params: { id: 'v1' }, body: {} } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.updateVehicle(req, res);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'INTERNAL_SERVER_ERROR' }));
    errSpy.mockRestore();
  });

  it('returns a generic 500 message when a non-Error value is thrown', async () => {
    hoisted.mockUpdateVehicle.mockRejectedValue('boom');
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const req = { auth: AUTH, params: { id: 'v1' }, body: {} } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.updateVehicle(req, res);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Internal server error' }),
    );
    errSpy.mockRestore();
  });
});

describe('UserVehicleController.deleteVehicle', () => {
  let controller: UserVehicleController;

  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.mockDeleteVehicle.mockResolvedValue(undefined);
    hoisted.mockEnsureVerificationRecord.mockResolvedValue(false);
    hoisted.mockUpdateProfileVerify.mockResolvedValue(undefined);
    controller = new UserVehicleController();
  });

  it('returns 401 when req.auth is missing', async () => {
    const req = { auth: undefined, params: { id: 'v1' } } as unknown as Request;
    const { res, status } = makeRes();

    await controller.deleteVehicle(req, res);

    expect(status).toHaveBeenCalledWith(401);
    expect(hoisted.mockDeleteVehicle).not.toHaveBeenCalled();
  });

  it('deletes the vehicle, re-evaluates verification, and ends with 204', async () => {
    hoisted.mockEnsureVerificationRecord.mockResolvedValue(true);
    const req = { auth: AUTH, params: { id: 'v1' } } as unknown as Request;
    const { res, status, end } = makeRes();

    await controller.deleteVehicle(req, res);

    expect(hoisted.mockDeleteVehicle).toHaveBeenCalledWith('v1', 'user-1');
    expect(hoisted.mockEnsureVerificationRecord).toHaveBeenCalledWith('user-1');
    expect(hoisted.mockUpdateProfileVerify).toHaveBeenCalledWith('session-1', true);
    expect(status).toHaveBeenCalledWith(204);
    expect(end).toHaveBeenCalled();
  });

  it('returns the AuthError status/code/message when the vehicle is not found', async () => {
    hoisted.mockDeleteVehicle.mockRejectedValue(
      new AuthError('VEHICLE_NOT_FOUND', 404, 'Vehicle not found'),
    );
    const req = { auth: AUTH, params: { id: 'missing' } } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.deleteVehicle(req, res);

    expect(status).toHaveBeenCalledWith(404);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'VEHICLE_NOT_FOUND', state: 'user_vehicle_delete' }),
    );
  });

  it('returns 500 when the service throws a generic Error', async () => {
    hoisted.mockDeleteVehicle.mockRejectedValue(new Error('DB down'));
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const req = { auth: AUTH, params: { id: 'v1' } } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.deleteVehicle(req, res);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'INTERNAL_SERVER_ERROR' }));
    errSpy.mockRestore();
  });

  it('returns a generic 500 message when a non-Error value is thrown', async () => {
    hoisted.mockDeleteVehicle.mockRejectedValue('boom');
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const req = { auth: AUTH, params: { id: 'v1' } } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.deleteVehicle(req, res);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Internal server error' }),
    );
    errSpy.mockRestore();
  });
});
