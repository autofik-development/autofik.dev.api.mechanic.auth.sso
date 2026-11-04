import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';

const hoisted = vi.hoisted(() => ({
  mockFindById: vi.fn(),
  mockGetProfile: vi.fn(),
}));

vi.mock('../../src/services/userService', () => ({
  UserService: vi.fn().mockImplementation(function () {
    return {
      findById: hoisted.mockFindById,
      getProfile: hoisted.mockGetProfile,
    };
  }),
}));

vi.mock('../../src/utils', () => ({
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
}));

import { UserInfoController } from '../../src/controller/userInfoController';

const OFFSET_MS = 7 * 60 * 60 * 1000;
function fmtExpected(d: Date | string | null | undefined, dateOnly = false): string | null {
  if (!d) return null;
  const date = d instanceof Date ? d : new Date(d);
  if (isNaN(date.getTime())) return null;
  const local = new Date(date.getTime() + OFFSET_MS);
  if (dateOnly) return local.toISOString().slice(0, 10);
  return local.toISOString().replace('T', ' ').slice(0, 19);
}

function makeRes() {
  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  return { res: { status } as unknown as Response, status, json };
}

const AUTH = { sub: 'user-1', deviceId: 'dev-1', role: 'user', sessionId: 'session-1' };

const baseUser = {
  id: 'user-1',
  phoneNumber: '+85512345678',
  role: 'user',
  referralCode: 'USC-ABC123-0001',
  userStatus: 'active',
};

describe('UserInfoController.info', () => {
  let controller: UserInfoController;

  beforeEach(() => {
    vi.clearAllMocks();
    controller = new UserInfoController();
  });

  it('returns 401 when req.auth is missing', async () => {
    const req = { auth: undefined } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.info(req, res);

    expect(status).toHaveBeenCalledWith(401);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'INVALID_TOKEN', state: 'user_info_get' }),
    );
    expect(hoisted.mockFindById).not.toHaveBeenCalled();
  });

  it('returns 404 when user is not found', async () => {
    hoisted.mockFindById.mockResolvedValue(null);
    hoisted.mockGetProfile.mockResolvedValue(null);
    const req = { auth: AUTH } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.info(req, res);

    expect(status).toHaveBeenCalledWith(404);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'USER_NOT_FOUND', state: 'user_info_get' }),
    );
  });

  it('looks up both user and profile by auth.sub, in parallel', async () => {
    hoisted.mockFindById.mockResolvedValue(baseUser);
    hoisted.mockGetProfile.mockResolvedValue(null);
    const req = { auth: AUTH } as unknown as Request;
    const { res } = makeRes();

    await controller.info(req, res);

    expect(hoisted.mockFindById).toHaveBeenCalledWith('user-1');
    expect(hoisted.mockGetProfile).toHaveBeenCalledWith('user-1');
  });

  it('returns 200 with profile: null when the user has no profile record', async () => {
    hoisted.mockFindById.mockResolvedValue(baseUser);
    hoisted.mockGetProfile.mockResolvedValue(null);
    const req = { auth: AUTH } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.info(req, res);

    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'PROFILE_VERIFY_SUCCESS',
        state: 'user_info_get',
        data: {
          user: {
            id: 'user-1',
            phoneNumber: '+85512345678',
            role: 'user',
            referralCode: 'USC-ABC123-0001',
            userStatus: 'active',
            profile: null,
          },
        },
      }),
    );
  });

  it('formats profile dates (dob as string, createdAt as Date, updatedAt valid) correctly', async () => {
    hoisted.mockFindById.mockResolvedValue(baseUser);
    const profile = {
      username: 'john',
      dob: '2024-01-01T20:00:00.000Z',
      createdAt: new Date('2024-03-05T10:15:30.000Z'),
      updatedAt: '2024-03-06T08:00:00.000Z',
    };
    hoisted.mockGetProfile.mockResolvedValue(profile);
    const req = { auth: AUTH } as unknown as Request;
    const { res, json } = makeRes();

    await controller.info(req, res);

    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          user: expect.objectContaining({
            profile: {
              username: 'john',
              dob: fmtExpected(profile.dob, true),
              createdAt: fmtExpected(profile.createdAt),
              updatedAt: fmtExpected(profile.updatedAt),
            },
          }),
        },
      }),
    );
  });

  it('formats null/invalid profile date fields as null', async () => {
    hoisted.mockFindById.mockResolvedValue(baseUser);
    const profile = {
      username: 'jane',
      dob: null,
      createdAt: 'not-a-real-date',
      updatedAt: undefined,
    };
    hoisted.mockGetProfile.mockResolvedValue(profile);
    const req = { auth: AUTH } as unknown as Request;
    const { res, json } = makeRes();

    await controller.info(req, res);

    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          user: expect.objectContaining({
            profile: {
              username: 'jane',
              dob: null,
              createdAt: null,
              updatedAt: null,
            },
          }),
        },
      }),
    );
  });

  it('returns 500 with the error message when findById throws an Error', async () => {
    hoisted.mockFindById.mockRejectedValue(new Error('DB down'));
    hoisted.mockGetProfile.mockResolvedValue(null);
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const req = { auth: AUTH } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.info(req, res);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'INTERNAL_SERVER_ERROR',
        message: 'DB down',
        state: 'user_info_get',
      }),
    );
    errSpy.mockRestore();
  });

  it('returns a generic 500 message when a non-Error value is thrown', async () => {
    hoisted.mockFindById.mockRejectedValue('boom');
    hoisted.mockGetProfile.mockResolvedValue(null);
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const req = { auth: AUTH } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.info(req, res);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Internal server error' }),
    );
    errSpy.mockRestore();
  });
});
