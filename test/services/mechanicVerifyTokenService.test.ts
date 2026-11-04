import { beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({
  mockRepo: {
    findOne: vi.fn(async (): Promise<unknown> => null),
    find: vi.fn(async (): Promise<unknown[]> => []),
  },
}));

vi.mock('../../src/config', () => ({
  AppDataSource: { getRepository: vi.fn(() => hoisted.mockRepo) },
}));

import { MechanicVerifyTokenService } from '../../src/services/mechanicVerifyTokenService';

const MECHANIC_ID = 'mechanic-1';
const TOKEN_ID = 'token-1';

const mockToken = {
  id: TOKEN_ID,
  mechanicId: MECHANIC_ID,
  deviceId: 'device-1',
  otpVerified: true,
  profileVerified: true,
  status: 'success',
  isLogout: false,
  mechanic: { role: 'mechanic' },
};

describe('MechanicVerifyTokenService', () => {
  let service: MechanicVerifyTokenService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new MechanicVerifyTokenService();
  });

  describe('findById', () => {
    it('returns the token with the mechanic relation when found', async () => {
      hoisted.mockRepo.findOne.mockResolvedValue(mockToken);

      const result = await service.findById(TOKEN_ID);

      expect(result).toBe(mockToken);
      expect(hoisted.mockRepo.findOne).toHaveBeenCalledWith({
        where: { id: TOKEN_ID },
        relations: { mechanic: true },
      });
    });

    it('returns null when no token matches the id', async () => {
      hoisted.mockRepo.findOne.mockResolvedValue(null);

      const result = await service.findById('missing');

      expect(result).toBeNull();
    });
  });

  describe('findByMechanicId', () => {
    it('returns all tokens for the given mechanic', async () => {
      hoisted.mockRepo.find.mockResolvedValue([mockToken]);

      const result = await service.findByMechanicId(MECHANIC_ID);

      expect(result).toEqual([mockToken]);
      expect(hoisted.mockRepo.find).toHaveBeenCalledWith({ where: { mechanicId: MECHANIC_ID } });
    });

    it('returns an empty array when the mechanic has no tokens', async () => {
      hoisted.mockRepo.find.mockResolvedValue([]);

      const result = await service.findByMechanicId('no-such-mechanic');

      expect(result).toEqual([]);
    });
  });

  describe('toResponse', () => {
    it('returns null when given null', () => {
      expect(service.toResponse(null)).toBeNull();
    });

    it('maps a token to its response shape, including the mechanic role', () => {
      const result = service.toResponse(mockToken as never);

      expect(result).toEqual({
        uuid: MECHANIC_ID,
        deviceId: 'device-1',
        otpVerify: true,
        profileVerify: true,
        TokenStatus: 'success',
        isLogout: false,
        role: 'mechanic',
      });
    });

    it('leaves role undefined when the mechanic relation is not loaded', () => {
      const { mechanic: _mechanic, ...tokenWithoutMechanic } = mockToken;
      const result = service.toResponse(tokenWithoutMechanic as never);

      expect(result?.role).toBeUndefined();
    });
  });

  describe('toResponseList', () => {
    it('maps an empty array to an empty array', () => {
      expect(service.toResponseList([])).toEqual([]);
    });

    it('maps each token in the list to its response shape', () => {
      const result = service.toResponseList([
        mockToken,
        { ...mockToken, id: 'token-2', otpVerified: false },
      ] as never);

      expect(result).toHaveLength(2);
      expect(result[0]).toMatchObject({ uuid: MECHANIC_ID, otpVerify: true });
      expect(result[1]).toMatchObject({ uuid: MECHANIC_ID, otpVerify: false });
    });
  });
});
