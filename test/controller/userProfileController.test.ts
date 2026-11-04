import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';

const hoisted = vi.hoisted(() => ({
  mockFindById: vi.fn(),
  mockGetProfile: vi.fn(),
  mockIsProfileAndVehicleVerified: vi.fn(),
  mockUploadProfileImage: vi.fn(),
  mockUpdateProfile: vi.fn(),
  mockEnsureVerificationRecord: vi.fn(),
  mockClearSetupToken: vi.fn(),
  mockSetProfileVerified: vi.fn(),
  mockAssignRoleGroup: vi.fn(),
  mockUpdateProfileVerify: vi.fn(),
  mockListVehicles: vi.fn(),
  mockSetEndUserAttributes: vi.fn(),
}));

vi.mock('../../src/services/userService', () => ({
  UserService: vi.fn().mockImplementation(function () {
    return {
      findById: hoisted.mockFindById,
      getProfile: hoisted.mockGetProfile,
      isProfileAndVehicleVerified: hoisted.mockIsProfileAndVehicleVerified,
      uploadProfileImage: hoisted.mockUploadProfileImage,
      updateProfile: hoisted.mockUpdateProfile,
      ensureVerificationRecord: hoisted.mockEnsureVerificationRecord,
    };
  }),
}));

vi.mock('../../src/services/userVehicleService', () => ({
  UserVehicleService: vi.fn().mockImplementation(function () {
    return {
      listVehicles: hoisted.mockListVehicles,
    };
  }),
}));

vi.mock('../../src/services/userOtpService', () => ({
  UserOtpService: vi.fn().mockImplementation(function () {
    return {
      clearSetupToken: hoisted.mockClearSetupToken,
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
  AuthentikServiceUtiles: vi.fn().mockImplementation(function () {
    return {
      setProfileVerified: hoisted.mockSetProfileVerified,
      assignRoleGroup: hoisted.mockAssignRoleGroup,
    };
  }),
  SessionServiceUtiles: vi.fn().mockImplementation(function () {
    return {
      updateProfileVerify: hoisted.mockUpdateProfileVerify,
    };
  }),
}));

import { UserProfileController } from '../../src/controller/userProfileController';
import { AuthError, ApiResponse } from '../../src/utils';

function makeRes() {
  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  return { res: { status } as unknown as Response, status, json };
}

const AUTH = { sub: 'user-1', deviceId: 'dev-1', role: 'user', sessionId: 'session-1' };

const baseUser = {
  id: 'user-1',
  userId: '12345678',
  phoneNumber: '+85512345678',
  referralCode: 'USC-ABC123-0001',
  userStatus: 'active',
  role: 'user',
  serviceCode: 'booking',
  authentikUserId: undefined as string | undefined,
};

function defaultResolvedValues() {
  hoisted.mockFindById.mockResolvedValue({ ...baseUser });
  hoisted.mockGetProfile.mockResolvedValue(null);
  hoisted.mockIsProfileAndVehicleVerified.mockResolvedValue(true);
  hoisted.mockUpdateProfile.mockResolvedValue({});
  hoisted.mockEnsureVerificationRecord.mockResolvedValue(false);
  hoisted.mockClearSetupToken.mockResolvedValue(undefined);
  hoisted.mockUpdateProfileVerify.mockResolvedValue(undefined);
  hoisted.mockSetProfileVerified.mockResolvedValue(undefined);
  hoisted.mockAssignRoleGroup.mockResolvedValue(undefined);
  hoisted.mockUploadProfileImage.mockResolvedValue('https://minio/profile/image.png');
  hoisted.mockListVehicles.mockResolvedValue([]);
}

describe('UserProfileController.getProfile', () => {
  let controller: UserProfileController;

  beforeEach(() => {
    vi.clearAllMocks();
    defaultResolvedValues();
    controller = new UserProfileController();
  });

  it('returns 401 when req.auth is missing', async () => {
    const req = { auth: undefined } as unknown as Request;
    const { res, status } = makeRes();

    await controller.getProfile(req, res);

    expect(status).toHaveBeenCalledWith(401);
    expect(hoisted.mockFindById).not.toHaveBeenCalled();
  });

  it('returns 404 when user is not found', async () => {
    hoisted.mockFindById.mockResolvedValue(null);
    const req = { auth: AUTH } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.getProfile(req, res);

    expect(status).toHaveBeenCalledWith(404);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'USER_NOT_FOUND', state: 'user_profile_get' }),
    );
  });

  it('tags the trace with the verified account id and the user role only', async () => {
    const req = { auth: AUTH } as unknown as Request;
    const { res } = makeRes();

    await controller.getProfile(req, res);

    expect(hoisted.mockSetEndUserAttributes).toHaveBeenCalledTimes(1);
    expect(hoisted.mockSetEndUserAttributes).toHaveBeenCalledWith('user', AUTH.sub);
  });

  it('does not tag the trace when the request is unauthenticated', async () => {
    const req = { auth: undefined } as unknown as Request;
    const { res } = makeRes();

    await controller.getProfile(req, res);

    expect(hoisted.mockSetEndUserAttributes).not.toHaveBeenCalled();
  });

  it('returns 200 with the formatted profile on success', async () => {
    hoisted.mockGetProfile.mockResolvedValue({
      username: 'john',
      dob: '2024-01-01T20:00:00.000Z',
      createdAt: new Date('2024-03-05T10:15:30.000Z'),
      updatedAt: new Date('2024-03-06T08:00:00.000Z'),
    });
    const req = { auth: AUTH } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.getProfile(req, res);

    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'PROFILE_GET_SUCCESS',
        state: 'user_profile_get',
        data: expect.objectContaining({
          user: expect.objectContaining({
            uuid: 'user-1',
            userId: '12345678',
            profile: expect.objectContaining({ username: 'john' }),
          }),
        }),
      }),
    );
  });

  it('returns 401 when the user has not completed the profile and vehicle setup', async () => {
    hoisted.mockIsProfileAndVehicleVerified.mockResolvedValue(false);
    const req = { auth: AUTH } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.getProfile(req, res);

    expect(status).toHaveBeenCalledWith(401);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'profile not complete',
        code: 'unauthorized',
        state: 'user_profile_get',
      }),
    );
  });

  it('returns the stored serviceCode from the user record, not from any request header', async () => {
    hoisted.mockFindById.mockResolvedValue({ ...baseUser, serviceCode: 'gggg' });
    const req = {
      auth: AUTH,
      headers: { 'service-code': 'some-other-value' },
    } as unknown as Request;
    const { res, json } = makeRes();

    await controller.getProfile(req, res);

    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          user: expect.objectContaining({ serviceCode: 'gggg' }),
        }),
      }),
    );
  });

  it('returns serviceCode: undefined when the user has none stored', async () => {
    hoisted.mockFindById.mockResolvedValue({ ...baseUser, serviceCode: undefined });
    const req = { auth: AUTH } as unknown as Request;
    const { res, json } = makeRes();

    await controller.getProfile(req, res);

    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          user: expect.objectContaining({ serviceCode: undefined }),
        }),
      }),
    );
  });

  it('returns only active vehicles, with userId stripped from each', async () => {
    hoisted.mockListVehicles.mockResolvedValue([
      { id: 'v1', userId: 'user-1', carBrand: 'Toyota', isActive: true },
      { id: 'v2', userId: 'user-1', carBrand: 'Honda', isActive: false },
    ]);
    const req = { auth: AUTH } as unknown as Request;
    const { res, json } = makeRes();

    await controller.getProfile(req, res);

    expect(hoisted.mockListVehicles).toHaveBeenCalledWith('user-1');
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          user: expect.objectContaining({
            vehicles: [{ id: 'v1', carBrand: 'Toyota', isActive: true }],
          }),
        }),
      }),
    );
  });

  it('returns an empty vehicles array when the user has no vehicles', async () => {
    hoisted.mockListVehicles.mockResolvedValue([]);
    const req = { auth: AUTH } as unknown as Request;
    const { res, json } = makeRes();

    await controller.getProfile(req, res);

    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          user: expect.objectContaining({ vehicles: [] }),
        }),
      }),
    );
  });

  it('returns 200 with profile: null when the user has no profile record', async () => {
    hoisted.mockGetProfile.mockResolvedValue(null);
    const req = { auth: AUTH } as unknown as Request;
    const { res, json } = makeRes();

    await controller.getProfile(req, res);

    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ user: expect.objectContaining({ profile: null }) }),
      }),
    );
  });

  it('formats null/invalid profile date fields as null', async () => {
    hoisted.mockGetProfile.mockResolvedValue({
      username: 'jane',
      dob: null,
      createdAt: 'not-a-real-date',
      updatedAt: undefined,
    });
    const req = { auth: AUTH } as unknown as Request;
    const { res, json } = makeRes();

    await controller.getProfile(req, res);

    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          user: expect.objectContaining({
            profile: { username: 'jane', dob: null, createdAt: null, updatedAt: null },
          }),
        }),
      }),
    );
  });

  it('returns 500 when the service throws an Error', async () => {
    hoisted.mockFindById.mockRejectedValue(new Error('DB down'));
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const req = { auth: AUTH } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.getProfile(req, res);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'INTERNAL_SERVER_ERROR',
        message: 'DB down',
        state: 'user_profile_get',
      }),
    );
    errSpy.mockRestore();
  });

  it('returns the AuthError status/code/message when handleError receives an AuthError', async () => {
    hoisted.mockFindById.mockRejectedValue(new AuthError('CUSTOM_CODE', 403, 'nope'));
    const req = { auth: AUTH } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.getProfile(req, res);

    expect(status).toHaveBeenCalledWith(403);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'CUSTOM_CODE', message: 'nope', state: 'user_profile_get' }),
    );
  });

  it('returns a generic 500 message when a non-Error value is thrown', async () => {
    hoisted.mockFindById.mockRejectedValue('boom');
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const req = { auth: AUTH } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.getProfile(req, res);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Internal server error' }),
    );
    errSpy.mockRestore();
  });
});

describe('UserProfileController.updateProfile', () => {
  let controller: UserProfileController;

  beforeEach(() => {
    vi.clearAllMocks();
    defaultResolvedValues();
    controller = new UserProfileController();
  });

  it('returns 401 when req.auth is missing', async () => {
    const req = { auth: undefined, body: {} } as unknown as Request;
    const { res, status } = makeRes();

    await controller.updateProfile(req, res);

    expect(status).toHaveBeenCalledWith(401);
    expect(hoisted.mockUpdateProfile).not.toHaveBeenCalled();
  });

  it('succeeds with an empty body and no file: builds an empty updates object', async () => {
    const req = { auth: AUTH, body: {} } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.updateProfile(req, res);

    expect(hoisted.mockUploadProfileImage).not.toHaveBeenCalled();
    expect(hoisted.mockUpdateProfile).toHaveBeenCalledWith('user-1', {});
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'PROFILE_UPDATE_SUCCESS', state: 'user_profile_update' }),
    );
  });

  it('falls back to an empty object when req.body itself is missing', async () => {
    const req = { auth: AUTH } as unknown as Request;
    const { res, status } = makeRes();

    await controller.updateProfile(req, res);

    expect(hoisted.mockUpdateProfile).toHaveBeenCalledWith('user-1', {});
    expect(status).toHaveBeenCalledWith(200);
  });

  it('sets username, valid gender, and dob when provided', async () => {
    const req = {
      auth: AUTH,
      body: { username: 'newname', gender: 'female', dob: '1995-05-05' },
    } as unknown as Request;
    const { res } = makeRes();

    await controller.updateProfile(req, res);

    expect(hoisted.mockUpdateProfile).toHaveBeenCalledWith('user-1', {
      username: 'newname',
      gender: 'female',
      dob: new Date('1995-05-05'),
    });
  });

  it('ignores an invalid gender string', async () => {
    const req = {
      auth: AUTH,
      body: { gender: 'not-a-gender' },
    } as unknown as Request;
    const { res } = makeRes();

    await controller.updateProfile(req, res);

    expect(hoisted.mockUpdateProfile).toHaveBeenCalledWith('user-1', {});
  });

  it('ignores a non-string gender value', async () => {
    const req = {
      auth: AUTH,
      body: { gender: 123 },
    } as unknown as Request;
    const { res } = makeRes();

    await controller.updateProfile(req, res);

    expect(hoisted.mockUpdateProfile).toHaveBeenCalledWith('user-1', {});
  });

  it('uploads the file and sets profileImage when req.file is present', async () => {
    hoisted.mockUploadProfileImage.mockResolvedValue('https://minio/profile/new.png');
    const file = { buffer: Buffer.from('x'), mimetype: 'image/png', originalname: 'a.png' };
    const req = { auth: AUTH, body: {}, file } as unknown as Request;
    const { res } = makeRes();

    await controller.updateProfile(req, res);

    expect(hoisted.mockUploadProfileImage).toHaveBeenCalledWith(
      'user-1',
      file.buffer,
      file.mimetype,
      file.originalname,
    );
    expect(hoisted.mockUpdateProfile).toHaveBeenCalledWith('user-1', {
      profileImage: 'https://minio/profile/new.png',
    });
  });

  it('returns 500 UPLOAD_ERROR when the image upload throws an Error', async () => {
    hoisted.mockUploadProfileImage.mockRejectedValue(new Error('minio unreachable'));
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const file = { buffer: Buffer.from('x'), mimetype: 'image/png', originalname: 'a.png' };
    const req = { auth: AUTH, body: {}, file } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.updateProfile(req, res);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'UPLOAD_ERROR',
        message: 'minio unreachable',
        state: 'user_profile_update',
      }),
    );
    expect(hoisted.mockUpdateProfile).not.toHaveBeenCalled();
    errSpy.mockRestore();
  });

  it('returns 500 UPLOAD_ERROR with a generic message when a non-Error is thrown from upload', async () => {
    hoisted.mockUploadProfileImage.mockRejectedValue('boom');
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const file = { buffer: Buffer.from('x'), mimetype: 'image/png', originalname: 'a.png' };
    const req = { auth: AUTH, body: {}, file } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.updateProfile(req, res);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'UPLOAD_ERROR', message: 'Failed to upload profile image' }),
    );
    errSpy.mockRestore();
  });

  it('calls setProfileVerified and assignRoleGroup (with user.role) when authentikUserId exists', async () => {
    hoisted.mockFindById.mockResolvedValue({ ...baseUser, authentikUserId: 'ak-1', role: 'user' });
    const req = { auth: AUTH, body: {} } as unknown as Request;
    const { res } = makeRes();

    await controller.updateProfile(req, res);

    expect(hoisted.mockSetProfileVerified).toHaveBeenCalledWith('ak-1');
    expect(hoisted.mockAssignRoleGroup).toHaveBeenCalledWith('ak-1', 'user');
  });

  it('falls back to the "user" group name when user.role is falsy', async () => {
    hoisted.mockFindById.mockResolvedValue({ ...baseUser, authentikUserId: 'ak-1', role: '' });
    const req = { auth: AUTH, body: {} } as unknown as Request;
    const { res } = makeRes();

    await controller.updateProfile(req, res);

    expect(hoisted.mockAssignRoleGroup).toHaveBeenCalledWith('ak-1', 'user');
  });

  it('skips Authentik calls entirely when user has no authentikUserId', async () => {
    hoisted.mockFindById.mockResolvedValue({ ...baseUser, authentikUserId: undefined });
    const req = { auth: AUTH, body: {} } as unknown as Request;
    const { res } = makeRes();

    await controller.updateProfile(req, res);

    expect(hoisted.mockSetProfileVerified).not.toHaveBeenCalled();
    expect(hoisted.mockAssignRoleGroup).not.toHaveBeenCalled();
  });

  it('continues (logs) when setProfileVerified rejects with an Error', async () => {
    hoisted.mockFindById.mockResolvedValue({ ...baseUser, authentikUserId: 'ak-1' });
    hoisted.mockSetProfileVerified.mockRejectedValue(new Error('authentik down'));
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const req = { auth: AUTH, body: {} } as unknown as Request;
    const { res, status } = makeRes();

    await controller.updateProfile(req, res);

    expect(status).toHaveBeenCalledWith(200);
    expect(hoisted.mockAssignRoleGroup).toHaveBeenCalled();
    errSpy.mockRestore();
  });

  it('continues (logs) when setProfileVerified rejects with a non-Error value', async () => {
    hoisted.mockFindById.mockResolvedValue({ ...baseUser, authentikUserId: 'ak-1' });
    hoisted.mockSetProfileVerified.mockRejectedValue('authentik-crash');
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const req = { auth: AUTH, body: {} } as unknown as Request;
    const { res, status } = makeRes();

    await controller.updateProfile(req, res);

    expect(status).toHaveBeenCalledWith(200);
    errSpy.mockRestore();
  });

  it('continues (warns) when assignRoleGroup rejects with an Error', async () => {
    hoisted.mockFindById.mockResolvedValue({ ...baseUser, authentikUserId: 'ak-1' });
    hoisted.mockAssignRoleGroup.mockRejectedValue(new Error('group missing'));
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const req = { auth: AUTH, body: {} } as unknown as Request;
    const { res, status } = makeRes();

    await controller.updateProfile(req, res);

    expect(status).toHaveBeenCalledWith(200);
    warnSpy.mockRestore();
  });

  it('continues (warns) when assignRoleGroup rejects with a non-Error value', async () => {
    hoisted.mockFindById.mockResolvedValue({ ...baseUser, authentikUserId: 'ak-1' });
    hoisted.mockAssignRoleGroup.mockRejectedValue('group-crash');
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const req = { auth: AUTH, body: {} } as unknown as Request;
    const { res, status } = makeRes();

    await controller.updateProfile(req, res);

    expect(status).toHaveBeenCalledWith(200);
    warnSpy.mockRestore();
  });

  it('passes ensureVerificationRecord result through to updateProfileVerify, then clears the setup token', async () => {
    hoisted.mockEnsureVerificationRecord.mockResolvedValue(true);
    const req = { auth: AUTH, body: {} } as unknown as Request;
    const { res } = makeRes();

    await controller.updateProfile(req, res);

    expect(hoisted.mockEnsureVerificationRecord).toHaveBeenCalledWith('user-1');
    expect(hoisted.mockClearSetupToken).toHaveBeenCalledWith('user-1');
    expect(hoisted.mockUpdateProfileVerify).toHaveBeenCalledWith('session-1', true);
  });

  it('returns 500 when userService.updateProfile throws a generic Error', async () => {
    hoisted.mockUpdateProfile.mockRejectedValue(new Error('write failed'));
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const req = { auth: AUTH, body: {} } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.updateProfile(req, res);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'INTERNAL_SERVER_ERROR', message: 'write failed' }),
    );
    errSpy.mockRestore();
  });

  it('returns the AuthError status/code/message when the outer flow throws an AuthError', async () => {
    hoisted.mockEnsureVerificationRecord.mockRejectedValue(new AuthError('FORBIDDEN', 403, 'no'));
    const req = { auth: AUTH, body: {} } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.updateProfile(req, res);

    expect(status).toHaveBeenCalledWith(403);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'FORBIDDEN' }));
  });

  it('returns a generic 500 message when a non-Error value is thrown from the outer flow', async () => {
    hoisted.mockUpdateProfile.mockRejectedValue('boom');
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const req = { auth: AUTH, body: {} } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.updateProfile(req, res);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Internal server error' }),
    );
    errSpy.mockRestore();
  });
});

describe('UserProfileController.updateProfileImage', () => {
  let controller: UserProfileController;

  beforeEach(() => {
    vi.clearAllMocks();
    defaultResolvedValues();
    controller = new UserProfileController();
  });

  const file = { buffer: Buffer.from('x'), mimetype: 'image/png', originalname: 'a.png' };

  it('returns 401 when req.auth is missing', async () => {
    const req = { auth: undefined, file } as unknown as Request;
    const { res, status } = makeRes();

    await controller.updateProfileImage(req, res);

    expect(status).toHaveBeenCalledWith(401);
    expect(hoisted.mockUploadProfileImage).not.toHaveBeenCalled();
  });

  it('returns 400 when no file is present on the request', async () => {
    const req = { auth: AUTH } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.updateProfileImage(req, res);

    expect(status).toHaveBeenCalledWith(400);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'VALIDATION_ERROR', state: 'user_profile_image_update' }),
    );
    expect(hoisted.mockUploadProfileImage).not.toHaveBeenCalled();
  });

  it('uploads the image, updates the profile, and returns 200 on success', async () => {
    hoisted.mockUploadProfileImage.mockResolvedValue('https://minio/profile/new.png');
    const req = { auth: AUTH, file } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.updateProfileImage(req, res);

    expect(hoisted.mockUploadProfileImage).toHaveBeenCalledWith(
      'user-1',
      file.buffer,
      file.mimetype,
      file.originalname,
    );
    expect(hoisted.mockUpdateProfile).toHaveBeenCalledWith('user-1', {
      profileImage: 'https://minio/profile/new.png',
    });
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'PROFILE_IMAGE_UPDATE_SUCCESS',
        state: 'user_profile_image_update',
      }),
    );
  });

  it('calls setProfileVerified and assignRoleGroup (with fallback "user" role) when authentikUserId exists', async () => {
    hoisted.mockFindById.mockResolvedValue({ ...baseUser, authentikUserId: 'ak-1', role: '' });
    const req = { auth: AUTH, file } as unknown as Request;
    const { res } = makeRes();

    await controller.updateProfileImage(req, res);

    expect(hoisted.mockSetProfileVerified).toHaveBeenCalledWith('ak-1');
    expect(hoisted.mockAssignRoleGroup).toHaveBeenCalledWith('ak-1', 'user');
  });

  it('skips Authentik calls when user has no authentikUserId', async () => {
    hoisted.mockFindById.mockResolvedValue({ ...baseUser, authentikUserId: undefined });
    const req = { auth: AUTH, file } as unknown as Request;
    const { res } = makeRes();

    await controller.updateProfileImage(req, res);

    expect(hoisted.mockSetProfileVerified).not.toHaveBeenCalled();
    expect(hoisted.mockAssignRoleGroup).not.toHaveBeenCalled();
  });

  it('continues (logs) when setProfileVerified rejects with an Error', async () => {
    hoisted.mockFindById.mockResolvedValue({ ...baseUser, authentikUserId: 'ak-1' });
    hoisted.mockSetProfileVerified.mockRejectedValue(new Error('authentik down'));
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const req = { auth: AUTH, file } as unknown as Request;
    const { res, status } = makeRes();

    await controller.updateProfileImage(req, res);

    expect(status).toHaveBeenCalledWith(200);
    errSpy.mockRestore();
  });

  it('continues (logs) when setProfileVerified rejects with a non-Error value', async () => {
    hoisted.mockFindById.mockResolvedValue({ ...baseUser, authentikUserId: 'ak-1' });
    hoisted.mockSetProfileVerified.mockRejectedValue('authentik-crash');
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const req = { auth: AUTH, file } as unknown as Request;
    const { res, status } = makeRes();

    await controller.updateProfileImage(req, res);

    expect(status).toHaveBeenCalledWith(200);
    errSpy.mockRestore();
  });

  it('continues (warns) when assignRoleGroup rejects with an Error', async () => {
    hoisted.mockFindById.mockResolvedValue({ ...baseUser, authentikUserId: 'ak-1' });
    hoisted.mockAssignRoleGroup.mockRejectedValue(new Error('group missing'));
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const req = { auth: AUTH, file } as unknown as Request;
    const { res, status } = makeRes();

    await controller.updateProfileImage(req, res);

    expect(status).toHaveBeenCalledWith(200);
    warnSpy.mockRestore();
  });

  it('continues (warns) when assignRoleGroup rejects with a non-Error value', async () => {
    hoisted.mockFindById.mockResolvedValue({ ...baseUser, authentikUserId: 'ak-1' });
    hoisted.mockAssignRoleGroup.mockRejectedValue('group-crash');
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const req = { auth: AUTH, file } as unknown as Request;
    const { res, status } = makeRes();

    await controller.updateProfileImage(req, res);

    expect(status).toHaveBeenCalledWith(200);
    warnSpy.mockRestore();
  });

  it('passes ensureVerificationRecord result to updateProfileVerify and clears the setup token', async () => {
    hoisted.mockEnsureVerificationRecord.mockResolvedValue(true);
    const req = { auth: AUTH, file } as unknown as Request;
    const { res } = makeRes();

    await controller.updateProfileImage(req, res);

    expect(hoisted.mockClearSetupToken).toHaveBeenCalledWith('user-1');
    expect(hoisted.mockUpdateProfileVerify).toHaveBeenCalledWith('session-1', true);
  });

  it('returns 500 UPLOAD_ERROR when uploadProfileImage throws an Error', async () => {
    hoisted.mockUploadProfileImage.mockRejectedValue(new Error('minio unreachable'));
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const req = { auth: AUTH, file } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.updateProfileImage(req, res);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'UPLOAD_ERROR', message: 'minio unreachable' }),
    );
    expect(hoisted.mockUpdateProfile).not.toHaveBeenCalled();
    errSpy.mockRestore();
  });

  it('returns 500 UPLOAD_ERROR with a generic message when a non-Error is thrown from upload', async () => {
    hoisted.mockUploadProfileImage.mockRejectedValue('boom');
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const req = { auth: AUTH, file } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.updateProfileImage(req, res);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'UPLOAD_ERROR', message: 'Failed to upload profile image' }),
    );
    errSpy.mockRestore();
  });

  it('routes an ensureVerificationRecord failure through the same UPLOAD_ERROR handler (it is inside the inner try)', async () => {
    hoisted.mockEnsureVerificationRecord.mockRejectedValue(new Error('db down'));
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const req = { auth: AUTH, file } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.updateProfileImage(req, res);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'UPLOAD_ERROR', message: 'db down' }),
    );
    errSpy.mockRestore();
  });

  it('routes a thrown AuthError to the outer handleError when it occurs before the inner try (e.g. ApiResponse.failure itself throws)', async () => {
    (ApiResponse.failure as ReturnType<typeof vi.fn>).mockImplementationOnce(() => {
      throw new AuthError('FORBIDDEN', 403, 'no');
    });
    const req = { auth: AUTH } as unknown as Request; // no file -> hits ApiResponse.failure for VALIDATION_ERROR
    const { res, status, json } = makeRes();

    await controller.updateProfileImage(req, res);

    expect(status).toHaveBeenCalledWith(403);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'FORBIDDEN' }));
  });

  it('routes a non-Error thrown before the inner try to a generic 500 via the outer handleError', async () => {
    (ApiResponse.failure as ReturnType<typeof vi.fn>).mockImplementationOnce(() => {
      // eslint-disable-next-line no-throw-literal
      throw 'boom';
    });
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const req = { auth: AUTH } as unknown as Request; // no file -> hits ApiResponse.failure for VALIDATION_ERROR
    const { res, status, json } = makeRes();

    await controller.updateProfileImage(req, res);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Internal server error' }),
    );
    errSpy.mockRestore();
  });
});

describe('UserProfileController.getProfile database round trips', () => {
  let controller: UserProfileController;

  beforeEach(() => {
    vi.clearAllMocks();
    defaultResolvedValues();
    controller = new UserProfileController();
  });

  it('answers from req.authUser without querying the user again', async () => {
    const req = {
      auth: AUTH,
      authUser: { ...baseUser, serviceCode: 'from-middleware' },
    } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.getProfile(req, res);

    expect(hoisted.mockFindById).not.toHaveBeenCalled();
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          user: expect.objectContaining({ uuid: 'user-1', serviceCode: 'from-middleware' }),
        },
      }),
    );
  });

  it('reads the profile and vehicles without waiting for the user lookup', async () => {
    let resolveUser!: (user: unknown) => void;
    hoisted.mockFindById.mockReturnValue(new Promise((resolve) => (resolveUser = resolve)));
    const req = { auth: AUTH } as unknown as Request;
    const { res, status } = makeRes();

    const pending = controller.getProfile(req, res);

    expect(hoisted.mockGetProfile).toHaveBeenCalledWith('user-1');
    expect(hoisted.mockListVehicles).toHaveBeenCalledWith('user-1');

    resolveUser({ ...baseUser });
    await pending;
    expect(status).toHaveBeenCalledWith(200);
  });
});
