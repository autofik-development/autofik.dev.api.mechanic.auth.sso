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

import { UserVerifyTokenService } from '../../src/services/userVerifyTokenService';

const USER_ID = 'user-1';
const TOKEN_ID = 'token-1';

const mockToken = {
  id: TOKEN_ID,
  userId: USER_ID,
  deviceId: 'device-1',
  otpVerify: true,
  profileVerify: true,
  status: 'success',
  isLogout: false,
  user: { role: 'user' },
};

describe('UserVerifyTokenService', () => {
  let service: UserVerifyTokenService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new UserVerifyTokenService();
  });

  describe('findById', () => {
    it('returns the token with the user relation when found', async () => {
      hoisted.mockRepo.findOne.mockResolvedValue(mockToken);

      const result = await service.findById(TOKEN_ID);

      expect(result).toBe(mockToken);
      expect(hoisted.mockRepo.findOne).toHaveBeenCalledWith({
        where: { id: TOKEN_ID },
        relations: { user: true },
      });
    });

    it('returns null when no token matches the id', async () => {
      hoisted.mockRepo.findOne.mockResolvedValue(null);

      const result = await service.findById('missing');

      expect(result).toBeNull();
    });
  });

  describe('findByUserId', () => {
    it('returns all tokens for the given user', async () => {
      hoisted.mockRepo.find.mockResolvedValue([mockToken]);

      const result = await service.findByUserId(USER_ID);

      expect(result).toEqual([mockToken]);
      expect(hoisted.mockRepo.find).toHaveBeenCalledWith({ where: { userId: USER_ID } });
    });

    it('returns an empty array when the user has no tokens', async () => {
      hoisted.mockRepo.find.mockResolvedValue([]);

      const result = await service.findByUserId('no-such-user');

      expect(result).toEqual([]);
    });
  });

  describe('findAll', () => {
    it('returns all tokens with the user relation', async () => {
      hoisted.mockRepo.find.mockResolvedValue([mockToken]);

      const result = await service.findAll();

      expect(result).toEqual([mockToken]);
      expect(hoisted.mockRepo.find).toHaveBeenCalledWith({ relations: { user: true } });
    });
  });

  describe('toResponse', () => {
    it('returns null when given null', () => {
      expect(service.toResponse(null)).toBeNull();
    });

    it('maps a token to its response shape, including the user role', () => {
      const result = service.toResponse(mockToken as never);

      expect(result).toEqual({
        uuid: USER_ID,
        deviceId: 'device-1',
        otpVerify: true,
        profileVerify: true,
        TokenStatus: 'success',
        isLogout: false,
        role: 'user',
      });
    });

    it('leaves role undefined when the user relation is not loaded', () => {
      const { user: _user, ...tokenWithoutUser } = mockToken;
      const result = service.toResponse(tokenWithoutUser as never);

      expect(result?.role).toBeUndefined();
    });
  });

  describe('toResponseList', () => {
    it('maps an empty array to an empty array', () => {
      expect(service.toResponseList([])).toEqual([]);
    });

    it('maps each token in the list to its response shape', () => {
      const result = service.toResponseList([mockToken, { ...mockToken, id: 'token-2', otpVerify: false }] as never);

      expect(result).toHaveLength(2);
      expect(result[0]).toMatchObject({ uuid: USER_ID, otpVerify: true });
      expect(result[1]).toMatchObject({ uuid: USER_ID, otpVerify: false });
    });
  });
});
