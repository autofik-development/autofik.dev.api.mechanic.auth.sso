import { beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({
  mockRepo: {
    findOne: vi.fn(async (): Promise<any> => null),
    create: vi.fn((x: unknown) => x),
    save: vi.fn(async (x: Record<string, unknown>) => ({ id: 'skill-1', ...x })),
  },
}));

vi.mock('../../src/config', () => ({
  AppDataSource: { getRepository: vi.fn(() => hoisted.mockRepo) },
}));

import { MechanicSkillServiceService } from '../../src/services/mechanicSkillService';

describe('MechanicSkillServiceService', () => {
  let service: MechanicSkillServiceService;

  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.mockRepo.findOne.mockResolvedValue(null);
    hoisted.mockRepo.create.mockImplementation((x: unknown) => x);
    hoisted.mockRepo.save.mockImplementation(async (x: Record<string, unknown>) => ({
      id: 'skill-1',
      ...x,
    }));
    service = new MechanicSkillServiceService();
  });

  describe('findByMechanicId', () => {
    it('returns the skill service with the mechanic relation when found', async () => {
      const record = { id: 'skill-1', mechanicId: 'mechanic-1' };
      hoisted.mockRepo.findOne.mockResolvedValue(record);

      const result = await service.findByMechanicId('mechanic-1');

      expect(hoisted.mockRepo.findOne).toHaveBeenCalledWith({
        where: { mechanicId: 'mechanic-1' },
        relations: { mechanic: true },
      });
      expect(result).toEqual(record);
    });

    it('returns null when no skill service record exists', async () => {
      const result = await service.findByMechanicId('missing-mechanic');
      expect(result).toBeNull();
    });
  });

  describe('getSkillService', () => {
    it('returns the skill service without relations when found', async () => {
      const record = { id: 'skill-1', mechanicId: 'mechanic-1' };
      hoisted.mockRepo.findOne.mockResolvedValue(record);

      const result = await service.getSkillService('mechanic-1');

      expect(hoisted.mockRepo.findOne).toHaveBeenCalledWith({
        where: { mechanicId: 'mechanic-1' },
      });
      expect(result).toEqual(record);
    });

    it('returns null when no skill service record exists', async () => {
      const result = await service.getSkillService('missing-mechanic');
      expect(result).toBeNull();
    });
  });

  describe('updateSkillService', () => {
    it('merges updates into an existing record and saves it', async () => {
      const existing = {
        id: 'skill-1',
        mechanicId: 'mechanic-1',
        skillTag: ['engine'],
        serviceRadiusKm: 5,
      };
      hoisted.mockRepo.findOne.mockResolvedValue(existing);

      const result = await service.updateSkillService('mechanic-1', { serviceRadiusKm: 10 });

      expect(hoisted.mockRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'skill-1', serviceRadiusKm: 10, skillTag: ['engine'] }),
      );
      expect(result.serviceRadiusKm).toBe(10);
    });

    it('creates a new record when none exists for the mechanic', async () => {
      hoisted.mockRepo.findOne.mockResolvedValue(null);

      await service.updateSkillService('mechanic-1', { skillTag: ['brakes'] });

      expect(hoisted.mockRepo.create).toHaveBeenCalledWith({
        mechanicId: 'mechanic-1',
        skillTag: ['brakes'],
      });
      expect(hoisted.mockRepo.save).toHaveBeenCalled();
    });

    it('propagates a rejection from the repository save call', async () => {
      hoisted.mockRepo.findOne.mockResolvedValue(null);
      hoisted.mockRepo.save.mockRejectedValueOnce(new Error('db down'));

      await expect(
        service.updateSkillService('mechanic-1', { skillTag: ['brakes'] }),
      ).rejects.toThrow('db down');
    });
  });
});
