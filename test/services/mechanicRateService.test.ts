import { beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({
  mechanicRepo: {
    findOne: vi.fn(async (): Promise<any> => ({ id: 'mechanic-1' })),
  },
  rateRepo: {
    findOne: vi.fn(async (): Promise<any> => null),
  },
  ratingLogRepo: {
    findOne: vi.fn(async (): Promise<any> => null),
  },
  txLogRepo: {
    create: vi.fn((x: unknown) => x),
    save: vi.fn(async (x: Record<string, unknown>) => ({ id: 'log-1', ...x })),
  },
  txRateRepo: {
    findOne: vi.fn(async (): Promise<any> => null),
    create: vi.fn((x: Record<string, unknown>) => ({ ratingAvg: undefined, ...x })),
    save: vi.fn(async (x: Record<string, unknown>) => ({ id: 'rate-1', ...x })),
  },
}));

vi.mock('../../src/config', () => ({
  AppDataSource: {
    getRepository: vi.fn((entity: { name: string }) => {
      if (entity.name === 'Mechanic') return hoisted.mechanicRepo;
      if (entity.name === 'MechanicRate') return hoisted.rateRepo;
      return hoisted.ratingLogRepo;
    }),
    transaction: vi.fn(async (cb: (manager: unknown) => unknown) =>
      cb({
        getRepository: (entity: { name: string }) =>
          entity.name === 'MechanicRate' ? hoisted.txRateRepo : hoisted.txLogRepo,
      }),
    ),
  },
}));

import { MechanicRateService } from '../../src/services/mechanicRateService';

describe('MechanicRateService', () => {
  let service: MechanicRateService;

  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.mechanicRepo.findOne.mockResolvedValue({ id: 'mechanic-1' });
    hoisted.rateRepo.findOne.mockResolvedValue(null);
    hoisted.ratingLogRepo.findOne.mockResolvedValue(null);
    hoisted.txLogRepo.create.mockImplementation((x: unknown) => x);
    hoisted.txLogRepo.save.mockImplementation(async (x: Record<string, unknown>) => ({
      id: 'log-1',
      ...x,
    }));
    hoisted.txRateRepo.findOne.mockResolvedValue(null);
    hoisted.txRateRepo.create.mockImplementation((x: Record<string, unknown>) => ({
      ratingAvg: undefined,
      ...x,
    }));
    hoisted.txRateRepo.save.mockImplementation(async (x: Record<string, unknown>) => ({
      id: 'rate-1',
      ...x,
    }));
    service = new MechanicRateService();
  });

  describe('getRate', () => {
    it('returns the aggregate rate for a mechanic', async () => {
      hoisted.rateRepo.findOne.mockResolvedValue({ mechanicId: 'mechanic-1', ratingCount: 3 });

      const result = await service.getRate('mechanic-1');

      expect(hoisted.rateRepo.findOne).toHaveBeenCalledWith({ where: { mechanicId: 'mechanic-1' } });
      expect(result).toEqual({ mechanicId: 'mechanic-1', ratingCount: 3 });
    });
  });

  describe('rateMechanic', () => {
    const input = {
      mechanicId: 'mechanic-1',
      userId: 'user-1',
      sosId: 'sos-1',
      score: 5,
    };

    it('throws MECHANIC_NOT_FOUND when the mechanic does not exist', async () => {
      hoisted.mechanicRepo.findOne.mockResolvedValue(null);

      await expect(service.rateMechanic(input)).rejects.toMatchObject({
        code: 'MECHANIC_NOT_FOUND',
        statusCode: 404,
      });
      expect(hoisted.txLogRepo.save).not.toHaveBeenCalled();
    });

    it('throws ALREADY_RATED when this user already rated this sos job', async () => {
      hoisted.ratingLogRepo.findOne.mockResolvedValue({ id: 'log-1' });

      await expect(service.rateMechanic(input)).rejects.toMatchObject({
        code: 'ALREADY_RATED',
        statusCode: 409,
      });
      expect(hoisted.txLogRepo.save).not.toHaveBeenCalled();
    });

    it('creates the first rating and initializes the aggregate', async () => {
      const result = await service.rateMechanic(input);

      expect(hoisted.txLogRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          mechanicId: 'mechanic-1',
          userId: 'user-1',
          sosId: 'sos-1',
          score: 5,
        }),
      );
      expect(hoisted.txRateRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ mechanicId: 'mechanic-1', ratingCount: 1, ratingAvg: 5 }),
      );
      expect(result.ratingCount).toBe(1);
      expect(result.ratingAvg).toBe(5);
    });

    it('recomputes the weighted average against an existing aggregate', async () => {
      hoisted.txRateRepo.findOne.mockResolvedValue({
        mechanicId: 'mechanic-1',
        ratingCount: 3,
        ratingAvg: 4,
      });

      const result = await service.rateMechanic({ ...input, score: 2 });

      // (4.00 * 3 + 2) / 4 = 3.50
      expect(result.ratingCount).toBe(4);
      expect(result.ratingAvg).toBe(3.5);
    });

    it('converts a unique-violation on the rating log insert into ALREADY_RATED', async () => {
      hoisted.txLogRepo.save.mockRejectedValueOnce({ code: '23505' });

      await expect(service.rateMechanic(input)).rejects.toMatchObject({
        code: 'ALREADY_RATED',
        statusCode: 409,
      });
      expect(hoisted.txRateRepo.save).not.toHaveBeenCalled();
    });

    it('propagates a non-unique-violation error from the rating log insert', async () => {
      hoisted.txLogRepo.save.mockRejectedValueOnce(new Error('db down'));

      await expect(service.rateMechanic(input)).rejects.toThrow('db down');
    });
  });
});
