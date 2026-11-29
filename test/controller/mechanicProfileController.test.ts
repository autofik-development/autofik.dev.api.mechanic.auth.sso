import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';

const mockFindById = vi.fn(async () => ({
  id: 'mechanic-123',
  mechanicId: '87654321',
  phoneNumber: '+855123456789',
  role: 'MECHANIC',
  mechanicType: 'freelance',
  status: 'pending',
  referralCode: 'REF-123',
  serviceCode: 'booking',
}));

const mockGetProfile = vi.fn(async () => ({
  mechanicId: 'mechanic-123',
  fullName: 'John Doe',
  email: 'john@example.com',
  profileImage: 'https://s3.amazonaws.com/bucket/profile/mechanic-123.jpg',
}));

const mockGetSkillService = vi.fn(async () => ({
  mechanicId: 'mechanic-123',
  skillTag: ['engine_repair'],
  vehicleSpecializations: ['sedan'],
  serviceRadiusKm: 50,
}));

const mockGetRate = vi.fn(async () => ({
  mechanicId: 'mechanic-123',
  ratingAvg: 4.8,
  ratingCount: 5,
}));

const mockUpdateProfile = vi.fn(async () => ({
  id: 'profile-123',
  mechanicId: 'mechanic-123',
  fullName: 'John Doe',
  email: 'john@example.com',
  profileImage: 'https://s3.amazonaws.com/bucket/profile/mechanic-123.jpg',
}));

const mockUploadProfileImage = vi.fn(
  async () => 'https://s3.amazonaws.com/bucket/profile/mechanic-123.jpg',
);

const mockEnsureVerificationRecord = vi.fn(async () => true);
const mockIsVerificationReady = vi.fn(async () => true);

const mockUpdateProfileVerify = vi.fn(async () => undefined);

const mockSetOnlineStatus = vi.fn(async (_id: string, onlineStatus: string) => onlineStatus);

const mockListAll = vi.fn(async (): Promise<any[]> => []);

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
    INVALID_SERVICE_CODE: {
      message: 'Invalid service code',
      code: 'INVALID_SERVICE_CODE',
      statusCode: 400,
    },
  },
  NAME_RE: /^[\p{L}\p{M}\s'.-]+$/u,
  EMAIL_RE: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
  setEndUserAttributes: vi.fn(),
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

vi.mock('../../src/services/mechanicSessionService', () => ({
  MechanicSessionServiceUtiles: vi.fn().mockImplementation(function () {
    return {
      updateProfileVerify: mockUpdateProfileVerify,
    };
  }),
}));

vi.mock('../../src/services/mechanicProfileService', () => ({
  MechanicProfileService: vi.fn().mockImplementation(function () {
    return {
      findById: mockFindById,
      getProfile: mockGetProfile,
      updateProfile: mockUpdateProfile,
      uploadProfileImage: mockUploadProfileImage,
      ensureVerificationRecord: mockEnsureVerificationRecord,
      isVerificationReady: mockIsVerificationReady,
      setOnlineStatus: mockSetOnlineStatus,
      listAll: mockListAll,
    };
  }),
}));

vi.mock('../../src/services/mechanicSkillService', () => ({
  MechanicSkillServiceService: vi.fn().mockImplementation(function () {
    return {
      getSkillService: mockGetSkillService,
    };
  }),
}));

vi.mock('../../src/services/mechanicRateService', () => ({
  MechanicRateService: vi.fn().mockImplementation(function () {
    return {
      getRate: mockGetRate,
    };
  }),
}));

import { MechanicProfileController } from '../../src/controller/mechanicProfileController';
import { AuthError, setEndUserAttributes } from '../../src/utils';

function makeRes() {
  const json = vi.fn();
  const end = vi.fn();
  const status = vi.fn(() => ({ json, end }));
  const set = vi.fn();
  return { res: { status, set } as unknown as Response, status, json, end, set };
}

function makeFile(originalname: string, mimetype: string, buffer: Buffer) {
  return {
    originalname,
    mimetype,
    buffer,
  } as Express.Multer.File;
}

describe('MechanicProfileController', () => {
  beforeEach(() => vi.clearAllMocks());

  describe('getProfile', () => {
    it('returns 401 when req.auth is missing', async () => {
      const controller = new MechanicProfileController();
      const req = {} as unknown as Request;
      const { res, status } = makeRes();

      await controller.getProfile(req, res);

      expect(status).toHaveBeenCalledWith(401);
      expect(mockFindById).not.toHaveBeenCalled();
    });

    it('returns 404 when mechanic is not found', async () => {
      mockFindById.mockResolvedValueOnce(null);

      const controller = new MechanicProfileController();
      const req = { auth: { sub: 'mechanic-123' } } as unknown as Request;
      const { res, status } = makeRes();

      await controller.getProfile(req, res);

      expect(mockFindById).toHaveBeenCalledWith('mechanic-123');
      expect(status).toHaveBeenCalledWith(404);
    });

    it('tags the trace with the verified account id and the mechanic role only', async () => {
      const controller = new MechanicProfileController();
      const req = { auth: { sub: 'mechanic-123', deviceId: 'device-1' } } as unknown as Request;
      const { res } = makeRes();

      await controller.getProfile(req, res);

      expect(setEndUserAttributes).toHaveBeenCalledTimes(1);
      expect(setEndUserAttributes).toHaveBeenCalledWith('mechanic', 'mechanic-123');
    });

    it('does not tag the trace when the request is unauthenticated', async () => {
      const controller = new MechanicProfileController();
      const { res } = makeRes();

      await controller.getProfile({} as unknown as Request, res);

      expect(setEndUserAttributes).not.toHaveBeenCalled();
    });

    it('returns formatted profile data', async () => {
      const controller = new MechanicProfileController();
      const req = { auth: { sub: 'mechanic-123' } } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.getProfile(req, res);

      expect(mockFindById).toHaveBeenCalledWith('mechanic-123');
      expect(mockGetProfile).toHaveBeenCalledWith('mechanic-123');
      expect(mockGetSkillService).toHaveBeenCalledWith('mechanic-123');
      expect(mockGetRate).toHaveBeenCalledWith('mechanic-123');
      expect(mockIsVerificationReady).toHaveBeenCalledWith('mechanic-123');
      expect(status).toHaveBeenCalledWith(200);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'success',
          code: 'PROFILE_GET_SUCCESS',
          data: expect.objectContaining({
            mechanic: expect.objectContaining({
              uuid: 'mechanic-123',
              mechanicId: '87654321',
              phoneNumber: '+855123456789',
              profile: expect.objectContaining({
                fullName: 'John Doe',
                email: 'john@example.com',
              }),
              skillService: expect.objectContaining({
                skillTag: ['engine_repair'],
                serviceRadiusKm: 50,
              }),
              avgRate: 4.8,
            }),
          }),
        }),
      );
      const payload = json.mock.calls[0][0];
      expect(payload.data.mechanic.skillService.mechanicId).toBeUndefined();
      expect(payload.data.mechanic.skillService.vehicleSpecializations).toBeUndefined();
    });

    it('returns 401 when profile, skill-service, and approved verify-document setup is incomplete', async () => {
      mockIsVerificationReady.mockResolvedValueOnce(false);

      const controller = new MechanicProfileController();
      const req = { auth: { sub: 'mechanic-123' } } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.getProfile(req, res);

      expect(status).toHaveBeenCalledWith(401);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'profile not complete', code: 'unauthorized' }),
      );
    });

    it('returns avgRate: null when the mechanic has no rating aggregate yet', async () => {
      mockGetRate.mockResolvedValueOnce(null);

      const controller = new MechanicProfileController();
      const req = { auth: { sub: 'mechanic-123' } } as unknown as Request;
      const { res, json } = makeRes();

      await controller.getProfile(req, res);

      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            mechanic: expect.objectContaining({ avgRate: null }),
          }),
        }),
      );
    });

    it('returns a null skillService when the skill-service record does not exist', async () => {
      mockGetSkillService.mockResolvedValueOnce(null);

      const controller = new MechanicProfileController();
      const req = { auth: { sub: 'mechanic-123' } } as unknown as Request;
      const { res, json } = makeRes();

      await controller.getProfile(req, res);

      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            mechanic: expect.objectContaining({ skillService: null }),
          }),
        }),
      );
    });

    it('rejects a mismatched service-code header', async () => {
      mockFindById.mockResolvedValueOnce({
        id: 'mechanic-123',
        phoneNumber: '+855123456789',
        role: 'MECHANIC',
        mechanicType: 'freelance',
        status: 'pending',
        referralCode: 'REF-123',
        serviceCode: 'gggg',
      });

      const controller = new MechanicProfileController();
      const req = {
        auth: { sub: 'mechanic-123' },
        headers: { 'service-code': 'some-other-value' },
      } as unknown as Request;
      const { res, json } = makeRes();

      await controller.getProfile(req, res);

      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'failure',
          code: 'INVALID_SERVICE_CODE',
        }),
      );
    });

    it('returns serviceCode: undefined when the mechanic has none stored', async () => {
      mockFindById.mockResolvedValueOnce({
        id: 'mechanic-123',
        phoneNumber: '+855123456789',
        role: 'MECHANIC',
        mechanicType: 'freelance',
        status: 'pending',
        referralCode: 'REF-123',
        serviceCode: undefined,
      });

      const controller = new MechanicProfileController();
      const req = { auth: { sub: 'mechanic-123' } } as unknown as Request;
      const { res, json } = makeRes();

      await controller.getProfile(req, res);

      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            mechanic: expect.objectContaining({ serviceCode: undefined }),
          }),
        }),
      );
    });

    it('returns a null profile when the profile record does not exist', async () => {
      mockGetProfile.mockResolvedValueOnce(null);

      const controller = new MechanicProfileController();
      const req = { auth: { sub: 'mechanic-123' } } as unknown as Request;
      const { res, json } = makeRes();

      await controller.getProfile(req, res);

      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            mechanic: expect.objectContaining({ profile: null }),
          }),
        }),
      );
    });

    it('returns 500 with the thrown error message when findById rejects with an Error', async () => {
      mockFindById.mockRejectedValueOnce(new Error('DB unavailable'));

      const controller = new MechanicProfileController();
      const req = { auth: { sub: 'mechanic-123' } } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.getProfile(req, res);

      expect(status).toHaveBeenCalledWith(500);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'INTERNAL_SERVER_ERROR', message: 'DB unavailable' }),
      );
    });

    it('returns a generic 500 message when findById rejects with a non-Error', async () => {
      mockFindById.mockRejectedValueOnce('boom');

      const controller = new MechanicProfileController();
      const req = { auth: { sub: 'mechanic-123' } } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.getProfile(req, res);

      expect(status).toHaveBeenCalledWith(500);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'Internal server error' }),
      );
    });

    it('returns the AuthError status/code/message when the service throws an AuthError', async () => {
      mockFindById.mockRejectedValueOnce(new AuthError('SESSION_EXPIRED', 419, 'Session expired'));

      const controller = new MechanicProfileController();
      const req = { auth: { sub: 'mechanic-123' } } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.getProfile(req, res);

      expect(status).toHaveBeenCalledWith(419);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'failure',
          message: 'Session expired',
          code: 'SESSION_EXPIRED',
        }),
      );
    });
  });

  describe('updateProfile', () => {
    it('returns 401 when req.auth is missing', async () => {
      const controller = new MechanicProfileController();
      const req = { body: {} } as unknown as Request;
      const { res, status } = makeRes();

      await controller.updateProfile(req, res);

      expect(status).toHaveBeenCalledWith(401);
      expect(mockUpdateProfile).not.toHaveBeenCalled();
    });

    it('updates text fields without image', async () => {
      mockUpdateProfile.mockResolvedValue({
        id: 'profile-123',
        mechanicId: 'mechanic-123',
        fullName: 'Jane Doe',
        email: 'jane@example.com',
      });

      const controller = new MechanicProfileController();
      const req = {
        auth: { sub: 'mechanic-123', sessionId: 'session-123' },
        body: { fullName: 'Jane Doe', email: 'jane@example.com' },
        file: undefined,
      } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.updateProfile(req, res);

      expect(mockUpdateProfile).toHaveBeenCalledWith('mechanic-123', {
        fullName: 'Jane Doe',
        email: 'jane@example.com',
      });
      expect(mockEnsureVerificationRecord).toHaveBeenCalledWith('mechanic-123');
      expect(mockUpdateProfileVerify).toHaveBeenCalledWith('session-123', true);
      expect(status).toHaveBeenCalledWith(200);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'PROFILE_UPDATE_SUCCESS' }),
      );
    });

    it('returns 400 when fullName contains a number', async () => {
      const controller = new MechanicProfileController();
      const req = {
        auth: { sub: 'mechanic-123', sessionId: 'session-123' },
        body: { fullName: 'John Doe 2' },
      } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.updateProfile(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'VALIDATION_ERROR' }));
      expect(mockUpdateProfile).not.toHaveBeenCalled();
    });

    it('returns 400 when email is not a valid email address', async () => {
      const controller = new MechanicProfileController();
      const req = {
        auth: { sub: 'mechanic-123', sessionId: 'session-123' },
        body: { email: 'not-an-email' },
      } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.updateProfile(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'VALIDATION_ERROR' }));
      expect(mockUpdateProfile).not.toHaveBeenCalled();
    });

    it('uploads a new profile image when file is provided', async () => {
      mockUploadProfileImage.mockResolvedValue(
        'https://s3.amazonaws.com/bucket/profile/mechanic-123.jpg',
      );
      mockUpdateProfile.mockResolvedValue({
        id: 'profile-123',
        mechanicId: 'mechanic-123',
        profileImage: 'https://s3.amazonaws.com/bucket/profile/mechanic-123.jpg',
      });

      const controller = new MechanicProfileController();
      const req = {
        auth: { sub: 'mechanic-123', sessionId: 'session-123' },
        body: { fullName: 'John Doe' },
        file: makeFile('photo.jpg', 'image/jpeg', Buffer.from('img-bytes')),
      } as unknown as Request;
      const { res, status } = makeRes();

      await controller.updateProfile(req, res);

      expect(mockUploadProfileImage).toHaveBeenCalledWith(
        'mechanic-123',
        expect.any(Buffer),
        'image/jpeg',
        'photo.jpg',
      );
      expect(mockUpdateProfile).toHaveBeenCalledWith('mechanic-123', {
        fullName: 'John Doe',
        profileImage: 'https://s3.amazonaws.com/bucket/profile/mechanic-123.jpg',
      });
      expect(status).toHaveBeenCalledWith(200);
    });

    it('returns 500 when image upload fails', async () => {
      mockUploadProfileImage.mockRejectedValue(new Error('upload failed'));

      const controller = new MechanicProfileController();
      const req = {
        auth: { sub: 'mechanic-123', sessionId: 'session-123' },
        body: { fullName: 'John Doe' },
        file: makeFile('photo.jpg', 'image/jpeg', Buffer.from('img-bytes')),
      } as unknown as Request;
      const { res, status } = makeRes();

      await controller.updateProfile(req, res);

      expect(status).toHaveBeenCalledWith(500);
      expect(mockUpdateProfile).not.toHaveBeenCalled();
    });

    it('returns a generic upload-failure message when image upload rejects with a non-Error', async () => {
      mockUploadProfileImage.mockRejectedValueOnce('boom');

      const controller = new MechanicProfileController();
      const req = {
        auth: { sub: 'mechanic-123', sessionId: 'session-123' },
        body: { fullName: 'John Doe' },
        file: makeFile('photo.jpg', 'image/jpeg', Buffer.from('img-bytes')),
      } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.updateProfile(req, res);

      expect(status).toHaveBeenCalledWith(500);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'Failed to upload profile image' }),
      );
      expect(mockUpdateProfile).not.toHaveBeenCalled();
    });

    it('sends an empty update when no fields or file are provided', async () => {
      const controller = new MechanicProfileController();
      const req = {
        auth: { sub: 'mechanic-123', sessionId: 'session-123' },
        body: {},
      } as unknown as Request;
      const { res, status } = makeRes();

      await controller.updateProfile(req, res);

      expect(mockUploadProfileImage).not.toHaveBeenCalled();
      expect(mockUpdateProfile).toHaveBeenCalledWith('mechanic-123', {});
      expect(status).toHaveBeenCalledWith(200);
    });

    it('defaults to an empty body when req.body is undefined', async () => {
      const controller = new MechanicProfileController();
      const req = {
        auth: { sub: 'mechanic-123', sessionId: 'session-123' },
        body: undefined,
      } as unknown as Request;
      const { res, status } = makeRes();

      await controller.updateProfile(req, res);

      expect(mockUpdateProfile).toHaveBeenCalledWith('mechanic-123', {});
      expect(status).toHaveBeenCalledWith(200);
    });

    it('returns 500 with the thrown error message when updateProfile rejects with an Error', async () => {
      mockUpdateProfile.mockRejectedValueOnce(new Error('DB unavailable'));

      const controller = new MechanicProfileController();
      const req = {
        auth: { sub: 'mechanic-123', sessionId: 'session-123' },
        body: { fullName: 'John Doe' },
      } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.updateProfile(req, res);

      expect(status).toHaveBeenCalledWith(500);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'INTERNAL_SERVER_ERROR', message: 'DB unavailable' }),
      );
    });

    it('returns a generic 500 message when updateProfile rejects with a non-Error', async () => {
      mockUpdateProfile.mockRejectedValueOnce('boom');

      const controller = new MechanicProfileController();
      const req = {
        auth: { sub: 'mechanic-123', sessionId: 'session-123' },
        body: { fullName: 'John Doe' },
      } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.updateProfile(req, res);

      expect(status).toHaveBeenCalledWith(500);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'Internal server error' }),
      );
    });

    it('returns the AuthError status/code/message when updateProfile throws an AuthError', async () => {
      mockUpdateProfile.mockRejectedValueOnce(
        new AuthError('SESSION_EXPIRED', 419, 'Session expired'),
      );

      const controller = new MechanicProfileController();
      const req = {
        auth: { sub: 'mechanic-123', sessionId: 'session-123' },
        body: { fullName: 'John Doe' },
      } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.updateProfile(req, res);

      expect(status).toHaveBeenCalledWith(419);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'failure',
          message: 'Session expired',
          code: 'SESSION_EXPIRED',
        }),
      );
    });
  });

  describe('updateProfileImage', () => {
    it('returns 401 when req.auth is missing', async () => {
      const controller = new MechanicProfileController();
      const req = {} as unknown as Request;
      const { res, status } = makeRes();

      await controller.updateProfileImage(req, res);

      expect(status).toHaveBeenCalledWith(401);
      expect(mockUploadProfileImage).not.toHaveBeenCalled();
    });

    it('routes an error raised outside the upload block to handleError', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      const controller = new MechanicProfileController();
      const req = {
        auth: { sub: 'mechanic-123', sessionId: 'session-123' },
      } as unknown as Request;
      // Reading req.file happens before the inner try/catch, so only the
      // outer catch can turn this into a response instead of an unhandled
      // rejection in the route handler.
      Object.defineProperty(req, 'file', {
        get() {
          throw new Error('unexpected end of multipart form');
        },
      });
      const { res, status, json } = makeRes();

      await controller.updateProfileImage(req, res);

      expect(status).toHaveBeenCalledWith(500);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          code: 'INTERNAL_SERVER_ERROR',
          message: 'unexpected end of multipart form',
        }),
      );
      expect(mockUploadProfileImage).not.toHaveBeenCalled();

      consoleError.mockRestore();
    });

    it('returns 400 when image file is missing', async () => {
      const controller = new MechanicProfileController();
      const req = {
        auth: { sub: 'mechanic-123', sessionId: 'session-123' },
        file: undefined,
      } as unknown as Request;
      const { res, status } = makeRes();

      await controller.updateProfileImage(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(mockUploadProfileImage).not.toHaveBeenCalled();
    });

    it('uploads image and updates profile', async () => {
      mockUploadProfileImage.mockResolvedValue(
        'https://s3.amazonaws.com/bucket/profile/mechanic-123.jpg',
      );

      const controller = new MechanicProfileController();
      const req = {
        auth: { sub: 'mechanic-123', sessionId: 'session-123' },
        file: makeFile('photo.jpg', 'image/jpeg', Buffer.from('img-bytes')),
      } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.updateProfileImage(req, res);

      expect(mockUploadProfileImage).toHaveBeenCalledWith(
        'mechanic-123',
        expect.any(Buffer),
        'image/jpeg',
        'photo.jpg',
      );
      expect(mockUpdateProfile).toHaveBeenCalledWith('mechanic-123', {
        profileImage: 'https://s3.amazonaws.com/bucket/profile/mechanic-123.jpg',
      });
      expect(mockEnsureVerificationRecord).toHaveBeenCalledWith('mechanic-123');
      expect(mockUpdateProfileVerify).toHaveBeenCalledWith('session-123', true);
      expect(status).toHaveBeenCalledWith(200);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'PROFILE_IMAGE_UPDATE_SUCCESS' }),
      );
    });

    it('returns 500 when image upload fails', async () => {
      mockUploadProfileImage.mockRejectedValue(new Error('upload failed'));

      const controller = new MechanicProfileController();
      const req = {
        auth: { sub: 'mechanic-123', sessionId: 'session-123' },
        file: makeFile('photo.jpg', 'image/jpeg', Buffer.from('img-bytes')),
      } as unknown as Request;
      const { res, status } = makeRes();

      await controller.updateProfileImage(req, res);

      expect(status).toHaveBeenCalledWith(500);
    });

    it('returns 500 with a generic message when a non-Error rejection occurs during upload', async () => {
      mockUploadProfileImage.mockRejectedValueOnce('boom');

      const controller = new MechanicProfileController();
      const req = {
        auth: { sub: 'mechanic-123', sessionId: 'session-123' },
        file: makeFile('photo.jpg', 'image/jpeg', Buffer.from('img-bytes')),
      } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.updateProfileImage(req, res);

      expect(status).toHaveBeenCalledWith(500);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'Failed to upload profile image' }),
      );
    });

    it('returns 500 when updateProfile rejects after a successful image upload', async () => {
      mockUploadProfileImage.mockResolvedValueOnce(
        'https://s3.amazonaws.com/bucket/profile/mechanic-123.jpg',
      );
      mockUpdateProfile.mockRejectedValueOnce(new Error('DB unavailable'));

      const controller = new MechanicProfileController();
      const req = {
        auth: { sub: 'mechanic-123', sessionId: 'session-123' },
        file: makeFile('photo.jpg', 'image/jpeg', Buffer.from('img-bytes')),
      } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.updateProfileImage(req, res);

      expect(status).toHaveBeenCalledWith(500);
      expect(json).toHaveBeenCalledWith(expect.objectContaining({ message: 'DB unavailable' }));
      expect(mockEnsureVerificationRecord).not.toHaveBeenCalled();
    });
  });

  describe('updateOnlineStatus', () => {
    it('returns 401 when req.auth is missing', async () => {
      const controller = new MechanicProfileController();
      const req = { body: { onlineStatus: 'online' } } as unknown as Request;
      const { res, status } = makeRes();

      await controller.updateOnlineStatus(req, res);

      expect(status).toHaveBeenCalledWith(401);
      expect(mockSetOnlineStatus).not.toHaveBeenCalled();
    });

    it('sets the mechanic online and returns success', async () => {
      const controller = new MechanicProfileController();
      const req = {
        auth: { sub: 'mechanic-123' },
        body: { onlineStatus: 'online' },
      } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.updateOnlineStatus(req, res);

      expect(mockSetOnlineStatus).toHaveBeenCalledWith('mechanic-123', 'online');
      expect(status).toHaveBeenCalledWith(200);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          code: 'ONLINE_STATUS_UPDATE_SUCCESS',
          data: { onlineStatus: 'online' },
        }),
      );
    });

    it('sets the mechanic offline and returns success', async () => {
      const controller = new MechanicProfileController();
      const req = {
        auth: { sub: 'mechanic-123' },
        body: { onlineStatus: 'offline' },
      } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.updateOnlineStatus(req, res);

      expect(mockSetOnlineStatus).toHaveBeenCalledWith('mechanic-123', 'offline');
      expect(status).toHaveBeenCalledWith(200);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ data: { onlineStatus: 'offline' } }),
      );
    });

    it('returns 400 when onlineStatus is missing', async () => {
      const controller = new MechanicProfileController();
      const req = {
        auth: { sub: 'mechanic-123' },
        body: {},
      } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.updateOnlineStatus(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'VALIDATION_ERROR' }));
      expect(mockSetOnlineStatus).not.toHaveBeenCalled();
    });

    it('returns 400 when onlineStatus is an invalid value', async () => {
      const controller = new MechanicProfileController();
      const req = {
        auth: { sub: 'mechanic-123' },
        body: { onlineStatus: 'away' },
      } as unknown as Request;
      const { res, status } = makeRes();

      await controller.updateOnlineStatus(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(mockSetOnlineStatus).not.toHaveBeenCalled();
    });

    it('defaults to an empty body when req.body is undefined', async () => {
      const controller = new MechanicProfileController();
      const req = {
        auth: { sub: 'mechanic-123' },
        body: undefined,
      } as unknown as Request;
      const { res, status } = makeRes();

      await controller.updateOnlineStatus(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(mockSetOnlineStatus).not.toHaveBeenCalled();
    });

    it('returns 500 with the thrown error message when setOnlineStatus rejects with an Error', async () => {
      mockSetOnlineStatus.mockRejectedValueOnce(new Error('DB unavailable'));

      const controller = new MechanicProfileController();
      const req = {
        auth: { sub: 'mechanic-123' },
        body: { onlineStatus: 'online' },
      } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.updateOnlineStatus(req, res);

      expect(status).toHaveBeenCalledWith(500);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'INTERNAL_SERVER_ERROR', message: 'DB unavailable' }),
      );
    });

    it('returns the AuthError status/code/message when setOnlineStatus throws an AuthError', async () => {
      mockSetOnlineStatus.mockRejectedValueOnce(
        new AuthError('SESSION_EXPIRED', 419, 'Session expired'),
      );

      const controller = new MechanicProfileController();
      const req = {
        auth: { sub: 'mechanic-123' },
        body: { onlineStatus: 'online' },
      } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.updateOnlineStatus(req, res);

      expect(status).toHaveBeenCalledWith(419);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'failure',
          message: 'Session expired',
          code: 'SESSION_EXPIRED',
        }),
      );
    });
  });

  describe('listMechanics', () => {
    it('returns an empty list when there are no mechanics', async () => {
      mockListAll.mockResolvedValueOnce([]);

      const controller = new MechanicProfileController();
      const req = {} as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.listMechanics(req, res);

      expect(status).toHaveBeenCalledWith(200);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'success',
          code: 'MECHANIC_LIST_SUCCESS',
          data: { mechanics: [] },
        }),
      );
    });

    it('maps each mechanic to a summary with profile, kycStatus and verified', async () => {
      mockListAll.mockResolvedValueOnce([
        {
          id: 'mechanic-1',
          mechanicId: '11111111',
          phoneNumber: '+855111111111',
          role: 'MECHANIC',
          mechanicType: 'freelance',
          status: 'online',
          referralCode: 'REF-1',
          profile: {
            fullName: 'Alice',
            email: 'alice@example.com',
            createdAt: new Date(),
            updatedAt: new Date(),
          },
          kyc: { status: 'approved' },
          verifyProfiles: [{ verified: true }],
        },
      ]);

      const controller = new MechanicProfileController();
      const req = {} as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.listMechanics(req, res);

      expect(status).toHaveBeenCalledWith(200);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            mechanics: [
              expect.objectContaining({
                uuid: 'mechanic-1',
                mechanicId: '11111111',
                kycStatus: 'approved',
                verified: true,
                profile: expect.objectContaining({ fullName: 'Alice' }),
              }),
            ],
          },
        }),
      );
    });

    it('defaults kycStatus to null and verified to false when neither relation is loaded', async () => {
      mockListAll.mockResolvedValueOnce([
        {
          id: 'mechanic-1',
          mechanicId: '11111111',
          phoneNumber: '+855111111111',
          role: 'MECHANIC',
          mechanicType: 'freelance',
          status: 'offline',
          referralCode: 'REF-1',
          profile: null,
          kyc: undefined,
          verifyProfiles: [],
        },
      ]);

      const controller = new MechanicProfileController();
      const req = {} as unknown as Request;
      const { res, json } = makeRes();

      await controller.listMechanics(req, res);

      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            mechanics: [
              expect.objectContaining({ kycStatus: null, verified: false, profile: null }),
            ],
          },
        }),
      );
    });

    it('returns 500 and logs when listAll throws a generic Error', async () => {
      mockListAll.mockRejectedValueOnce(new Error('db down'));
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      const controller = new MechanicProfileController();
      const req = {} as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.listMechanics(req, res);

      expect(status).toHaveBeenCalledWith(500);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'INTERNAL_SERVER_ERROR', message: 'db down' }),
      );

      consoleSpy.mockRestore();
    });
  });
});

describe('MechanicProfileController.getProfile database round trips', () => {
  beforeEach(() => vi.clearAllMocks());

  it('answers from req.authMechanic without querying the mechanic again', async () => {
    const controller = new MechanicProfileController();
    const req = {
      auth: { sub: 'mechanic-123' },
      authMechanic: { id: 'mechanic-123', mechanicId: '11112222', serviceCode: 'from-middleware' },
    } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.getProfile(req, res);

    expect(mockFindById).not.toHaveBeenCalled();
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          mechanic: expect.objectContaining({
            uuid: 'mechanic-123',
            mechanicId: '11112222',
            serviceCode: 'from-middleware',
          }),
        },
      }),
    );
  });

  it('reads the profile, skill service and rate without waiting for the mechanic lookup', async () => {
    let resolveMechanic!: () => void;
    mockFindById.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveMechanic = () =>
            resolve({
              id: 'mechanic-123',
              mechanicId: '87654321',
              phoneNumber: '+855123456789',
              role: 'MECHANIC',
              mechanicType: 'freelance',
              status: 'pending',
              referralCode: 'REF-123',
              serviceCode: 'booking',
            });
        }),
    );
    const controller = new MechanicProfileController();
    const req = { auth: { sub: 'mechanic-123' } } as unknown as Request;
    const { res, status } = makeRes();

    const pending = controller.getProfile(req, res);

    expect(mockGetProfile).toHaveBeenCalledWith('mechanic-123');
    expect(mockGetSkillService).toHaveBeenCalledWith('mechanic-123');
    expect(mockGetRate).toHaveBeenCalledWith('mechanic-123');

    resolveMechanic();
    await pending;
    expect(status).toHaveBeenCalledWith(200);
  });
});
