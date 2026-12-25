import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';

const hoisted = vi.hoisted(() => ({
  mockFindById: vi.fn(async (): Promise<any> => ({
    id: 'mechanic-123',
    phoneNumber: '+855123456789',
    role: 'MECHANIC',
    mechanicType: 'freelance',
    status: 'active',
    referralCode: 'REF-123',
  })),
  mockGetProfile: vi.fn(async (): Promise<any> => ({
    mechanicId: 'mechanic-123',
    createdAt: new Date('2024-01-01T00:00:00.000Z'),
    updatedAt: new Date('2024-01-02T00:00:00.000Z'),
    fullName: 'John Doe',
    email: 'john@example.com',
    profileImage: 'https://s3.amazonaws.com/bucket/profile/mechanic-123.jpg',
  })),
  mockGetSkillService: vi.fn(async (): Promise<any> => ({
    mechanicId: 'mechanic-123',
    createdAt: new Date('2024-01-01T00:00:00.000Z'),
    updatedAt: new Date('2024-01-02T00:00:00.000Z'),
    skillTag: ['engine_repair'],
    vehicleSpecializations: ['sedan'],
    serviceRadiusKm: 50,
  })),
  mockGetKyc: vi.fn(async (): Promise<any> => ({
    mechanicId: 'mechanic-123',
    createdAt: new Date('2024-01-01T00:00:00.000Z'),
    updatedAt: new Date('2024-01-02T00:00:00.000Z'),
    status: 'approved',
    idCardFrontUrl: 'https://s3.amazonaws.com/bucket/kyc/front.jpg',
    idCardBackUrl: 'https://s3.amazonaws.com/bucket/kyc/back.jpg',
  })),
  mockGetRate: vi.fn(async (): Promise<any> => ({
    mechanicId: 'mechanic-123',
    ratingAvg: 4.8,
    ratingCount: 5,
  })),
}));

vi.mock('../../src/services/mechanicProfileService', () => ({
  MechanicProfileService: vi.fn().mockImplementation(function () {
    return {
      findById: hoisted.mockFindById,
      getProfile: hoisted.mockGetProfile,
    };
  }),
}));

vi.mock('../../src/services/mechanicSkillService', () => ({
  MechanicSkillServiceService: vi.fn().mockImplementation(function () {
    return {
      getSkillService: hoisted.mockGetSkillService,
    };
  }),
}));

vi.mock('../../src/services/mechanicVerifyDocumentService', () => ({
  MechanicVerifyDocumentService: vi.fn().mockImplementation(function () {
    return {
      getKyc: hoisted.mockGetKyc,
    };
  }),
}));

vi.mock('../../src/services/mechanicRateService', () => ({
  MechanicRateService: vi.fn().mockImplementation(function () {
    return {
      getRate: hoisted.mockGetRate,
    };
  }),
}));

vi.mock('../../src/utils', () => ({
  ErrorCodeUtiles: {
    INVALID_TOKEN: { message: 'Invalid or expired token', code: 'INVALID_TOKEN' },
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

import { MechanicInfoController } from '../../src/controller/mechanicInfoController';

function makeRes() {
  const json = vi.fn();
  const end = vi.fn();
  const status = vi.fn(() => ({ json, end }));
  const set = vi.fn();
  return { res: { status, set } as unknown as Response, status, json, end, set };
}

describe('MechanicInfoController', () => {
  beforeEach(() => vi.clearAllMocks());

  describe('info', () => {
    it('returns 401 when req.auth is missing', async () => {
      const controller = new MechanicInfoController();
      const req = {} as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.info(req, res);

      expect(status).toHaveBeenCalledWith(401);
      expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'INVALID_TOKEN' }));
      expect(hoisted.mockFindById).not.toHaveBeenCalled();
    });

    it('returns 404 when mechanic is not found', async () => {
      hoisted.mockFindById.mockResolvedValueOnce(null);
      const controller = new MechanicInfoController();
      const req = { auth: { sub: 'mechanic-123' } } as unknown as Request;
      const { res, status } = makeRes();

      await controller.info(req, res);

      expect(hoisted.mockFindById).toHaveBeenCalledWith('mechanic-123');
      expect(status).toHaveBeenCalledWith(404);
    });

    it('returns fully formatted mechanic info when everything is present', async () => {
      const controller = new MechanicInfoController();
      const req = { auth: { sub: 'mechanic-123' } } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.info(req, res);

      expect(hoisted.mockFindById).toHaveBeenCalledWith('mechanic-123');
      expect(hoisted.mockGetProfile).toHaveBeenCalledWith('mechanic-123');
      expect(hoisted.mockGetSkillService).toHaveBeenCalledWith('mechanic-123');
      expect(hoisted.mockGetKyc).toHaveBeenCalledWith('mechanic-123');
      expect(hoisted.mockGetRate).toHaveBeenCalledWith('mechanic-123');
      expect(status).toHaveBeenCalledWith(200);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'success',
          code: 'PROFILE_VERIFY_SUCCESS',
          data: expect.objectContaining({
            mechanic: expect.objectContaining({
              id: 'mechanic-123',
              phoneNumber: '+855123456789',
              role: 'MECHANIC',
              mechanicType: 'freelance',
              status: 'active',
              referralCode: 'REF-123',
              state: 'login',
              profile: expect.objectContaining({
                fullName: 'John Doe',
                email: 'john@example.com',
              }),
              skillService: expect.objectContaining({
                skillTag: ['engine_repair'],
                vehicleSpecializations: ['sedan'],
                serviceRadiusKm: 50,
              }),
              verifyDocument: expect.objectContaining({
                idCardFrontUrl: 'https://s3.amazonaws.com/bucket/kyc/front.jpg',
                idCardBackUrl: 'https://s3.amazonaws.com/bucket/kyc/back.jpg',
              }),
              avgRate: 4.8,
              rate: { ratingAvg: 4.8, ratingCount: 5 },
            }),
          }),
        }),
      );
      const payload = json.mock.calls[0][0];
      expect(payload.data.mechanic.profile.mechanicId).toBeUndefined();
      expect(payload.data.mechanic.skillService.mechanicId).toBeUndefined();
      expect(payload.data.mechanic.verifyDocument.mechanicId).toBeUndefined();
    });

    it('returns in_review when uploaded verification documents are pending', async () => {
      hoisted.mockGetKyc.mockResolvedValueOnce({
        mechanicId: 'mechanic-123',
        status: 'pending',
        selfiePath: 'kyc/selfie.jpg',
      });

      const controller = new MechanicInfoController();
      const req = { auth: { sub: 'mechanic-123' } } as unknown as Request;
      const { res, json } = makeRes();

      await controller.info(req, res);

      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            mechanic: expect.objectContaining({ state: 'in_review' }),
          }),
        }),
      );
    });

    it('returns null nested fields when profile, skillService, verifyDocument and rate are all null', async () => {
      hoisted.mockGetProfile.mockResolvedValueOnce(null);
      hoisted.mockGetSkillService.mockResolvedValueOnce(null);
      hoisted.mockGetKyc.mockResolvedValueOnce(null);
      hoisted.mockGetRate.mockResolvedValueOnce(null);

      const controller = new MechanicInfoController();
      const req = { auth: { sub: 'mechanic-123' } } as unknown as Request;
      const { res, json } = makeRes();

      await controller.info(req, res);

      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            mechanic: expect.objectContaining({
              profile: null,
              skillService: null,
              verifyDocument: null,
              avgRate: null,
              rate: null,
            }),
          }),
        }),
      );
    });

    it('returns 500 with the thrown error message when a service call rejects with an Error', async () => {
      hoisted.mockFindById.mockRejectedValueOnce(new Error('DB unavailable'));

      const controller = new MechanicInfoController();
      const req = { auth: { sub: 'mechanic-123' } } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.info(req, res);

      expect(status).toHaveBeenCalledWith(500);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'INTERNAL_SERVER_ERROR', message: 'DB unavailable' }),
      );
    });

    it('returns a generic 500 message when a service call rejects with a non-Error', async () => {
      hoisted.mockFindById.mockRejectedValueOnce('boom');

      const controller = new MechanicInfoController();
      const req = { auth: { sub: 'mechanic-123' } } as unknown as Request;
      const { res, status, json } = makeRes();

      await controller.info(req, res);

      expect(status).toHaveBeenCalledWith(500);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'Internal server error' }),
      );
    });
  });
});
