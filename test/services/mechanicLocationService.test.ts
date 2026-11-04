import { beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({
  mockRepo: {
    findOne: vi.fn(async (): Promise<any> => null),
    create: vi.fn((x: unknown) => x),
    save: vi.fn(async (x: Record<string, unknown>) => ({ id: 'location-1', ...x })),
  },
}));

vi.mock('../../src/config', () => ({
  AppDataSource: { getRepository: vi.fn(() => hoisted.mockRepo) },
}));

import { MechanicLocationService } from '../../src/services/mechanicLocationService';

describe('MechanicLocationService', () => {
  let service: MechanicLocationService;

  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.mockRepo.findOne.mockResolvedValue(null);
    hoisted.mockRepo.create.mockImplementation((x: unknown) => x);
    hoisted.mockRepo.save.mockImplementation(async (x: Record<string, unknown>) => ({
      id: 'location-1',
      ...x,
    }));
    service = new MechanicLocationService();
  });

  describe('getLocation', () => {
    it('returns the location record when found', async () => {
      const record = { id: 'location-1', mechanicId: 'mechanic-1' };
      hoisted.mockRepo.findOne.mockResolvedValue(record);

      const result = await service.getLocation('mechanic-1');

      expect(hoisted.mockRepo.findOne).toHaveBeenCalledWith({
        where: { mechanicId: 'mechanic-1' },
      });
      expect(result).toEqual(record);
    });

    it('returns null when no location record exists', async () => {
      const result = await service.getLocation('missing-mechanic');
      expect(result).toBeNull();
    });
  });

  describe('updateLocation', () => {
    it('merges updates into an existing record and saves it', async () => {
      const existing = {
        id: 'location-1',
        mechanicId: 'mechanic-1',
        address: 'old address',
      };
      hoisted.mockRepo.findOne.mockResolvedValue(existing);

      const result = await service.updateLocation('mechanic-1', {
        latitude: 10.762622,
        longitude: 106.660172,
      });

      expect(hoisted.mockRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'location-1',
          location: { type: 'Point', coordinates: [106.660172, 10.762622] },
          address: 'old address',
        }),
      );
      expect(result.location).toEqual({ type: 'Point', coordinates: [106.660172, 10.762622] });
    });

    it('updates the address on an existing record when provided', async () => {
      const existing = {
        id: 'location-1',
        mechanicId: 'mechanic-1',
        address: 'old address',
      };
      hoisted.mockRepo.findOne.mockResolvedValue(existing);

      await service.updateLocation('mechanic-1', {
        latitude: 10.762622,
        longitude: 106.660172,
        address: 'new address',
      });

      expect(hoisted.mockRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ address: 'new address' }),
      );
    });

    it('creates a new record when none exists for the mechanic', async () => {
      hoisted.mockRepo.findOne.mockResolvedValue(null);

      await service.updateLocation('mechanic-1', {
        latitude: 10.762622,
        longitude: 106.660172,
        address: 'some address',
      });

      expect(hoisted.mockRepo.create).toHaveBeenCalledWith({
        mechanicId: 'mechanic-1',
        location: { type: 'Point', coordinates: [106.660172, 10.762622] },
        address: 'some address',
      });
      expect(hoisted.mockRepo.save).toHaveBeenCalled();
    });

    it('propagates a rejection from the repository save call', async () => {
      hoisted.mockRepo.findOne.mockResolvedValue(null);
      hoisted.mockRepo.save.mockRejectedValueOnce(new Error('db down'));

      await expect(
        service.updateLocation('mechanic-1', { latitude: 10, longitude: 106 }),
      ).rejects.toThrow('db down');
    });
  });
});
