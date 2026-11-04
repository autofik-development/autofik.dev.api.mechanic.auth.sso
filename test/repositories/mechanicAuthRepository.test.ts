import { beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({
  mockRepo: {
    findOne: vi.fn(),
    find: vi.fn(),
    create: vi.fn(),
    save: vi.fn(),
    update: vi.fn(),
  },
  getRepository: vi.fn(),
}));

vi.mock('../../src/config', () => ({
  AppDataSource: { getRepository: hoisted.getRepository },
}));

import { MechanicAuthRepository } from '../../src/repositories/mechanicAuthRepository';
import { AuthProvider } from '../../src/enum';

describe('MechanicAuthRepository', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.getRepository.mockReturnValue(hoisted.mockRepo);
  });

  it('gets a repository for MechanicAuthIdentity on construction', () => {
    new MechanicAuthRepository();
    expect(hoisted.getRepository).toHaveBeenCalledTimes(1);
  });

  describe('findByProvider', () => {
    it('finds by provider and providerUserId, joining mechanic relation', async () => {
      const record = { id: 'mai-1', provider: AuthProvider.TELEGRAM, providerUserId: 'tg-1' };
      hoisted.mockRepo.findOne.mockResolvedValue(record);

      const repo = new MechanicAuthRepository();
      const result = await repo.findByProvider(AuthProvider.TELEGRAM, 'tg-1');

      expect(hoisted.mockRepo.findOne).toHaveBeenCalledWith({
        where: { provider: AuthProvider.TELEGRAM, providerUserId: 'tg-1' },
        relations: { mechanic: true },
      });
      expect(result).toBe(record);
    });

    it('returns null when nothing matches', async () => {
      hoisted.mockRepo.findOne.mockResolvedValue(null);
      const repo = new MechanicAuthRepository();
      const result = await repo.findByProvider(AuthProvider.PHONE, 'phone-1');
      expect(result).toBeNull();
    });
  });

  describe('findByMechanicId', () => {
    it('finds all identities for a mechanicId', async () => {
      const records = [{ id: 'mai-1', mechanicId: 'mech-1' }];
      hoisted.mockRepo.find.mockResolvedValue(records);

      const repo = new MechanicAuthRepository();
      const result = await repo.findByMechanicId('mech-1');

      expect(hoisted.mockRepo.find).toHaveBeenCalledWith({ where: { mechanicId: 'mech-1' } });
      expect(result).toBe(records);
    });
  });

  describe('create', () => {
    it('creates and saves a new mapping', async () => {
      const mapping = { provider: AuthProvider.TELEGRAM, providerUserId: 'tg-2' };
      const created = { ...mapping, id: 'created' };
      const saved = { ...created, saved: true };
      hoisted.mockRepo.create.mockReturnValue(created);
      hoisted.mockRepo.save.mockResolvedValue(saved);

      const repo = new MechanicAuthRepository();
      const result = await repo.create(mapping);

      expect(hoisted.mockRepo.create).toHaveBeenCalledWith(mapping);
      expect(hoisted.mockRepo.save).toHaveBeenCalledWith(created);
      expect(result).toBe(saved);
    });
  });

  describe('createOrUpdate', () => {
    it('updates the existing record and returns the refreshed record when one is found', async () => {
      const existing = { id: 'mai-existing', provider: AuthProvider.TELEGRAM, providerUserId: 'tg-3' };
      const refreshed = { ...existing, mechanicId: 'mech-9' };
      hoisted.mockRepo.findOne
        .mockResolvedValueOnce(existing)
        .mockResolvedValueOnce(refreshed);

      const repo = new MechanicAuthRepository();
      const result = await repo.createOrUpdate(AuthProvider.TELEGRAM, 'tg-3', {
        mechanicId: 'mech-9',
      });

      expect(hoisted.mockRepo.update).toHaveBeenCalledWith('mai-existing', { mechanicId: 'mech-9' });
      expect(hoisted.mockRepo.findOne).toHaveBeenCalledTimes(2);
      expect(hoisted.mockRepo.create).not.toHaveBeenCalled();
      expect(result).toBe(refreshed);
    });

    it('creates a new record when none is found', async () => {
      hoisted.mockRepo.findOne.mockResolvedValue(null);
      const created = { provider: AuthProvider.PHONE, providerUserId: 'phone-2', mechanicId: 'mech-5' };
      const saved = { ...created, id: 'new-id' };
      hoisted.mockRepo.create.mockReturnValue(created);
      hoisted.mockRepo.save.mockResolvedValue(saved);

      const repo = new MechanicAuthRepository();
      const result = await repo.createOrUpdate(AuthProvider.PHONE, 'phone-2', {
        mechanicId: 'mech-5',
      });

      expect(hoisted.mockRepo.update).not.toHaveBeenCalled();
      expect(hoisted.mockRepo.create).toHaveBeenCalledWith({
        provider: AuthProvider.PHONE,
        providerUserId: 'phone-2',
        mechanicId: 'mech-5',
      });
      expect(result).toBe(saved);
    });
  });

  describe('linkToMechanic', () => {
    it('delegates to createOrUpdate with mechanicId', async () => {
      hoisted.mockRepo.findOne.mockResolvedValue(null);
      const created = { provider: AuthProvider.FACEBOOK, providerUserId: 'fb-1', mechanicId: 'mech-7' };
      hoisted.mockRepo.create.mockReturnValue(created);
      hoisted.mockRepo.save.mockResolvedValue(created);

      const repo = new MechanicAuthRepository();
      const result = await repo.linkToMechanic(AuthProvider.FACEBOOK, 'fb-1', 'mech-7');

      expect(hoisted.mockRepo.create).toHaveBeenCalledWith({
        provider: AuthProvider.FACEBOOK,
        providerUserId: 'fb-1',
        mechanicId: 'mech-7',
      });
      expect(result).toBe(created);
    });
  });
});
