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

import { UserAuthRepository } from '../../src/repositories/userAuthRepository';
import { AuthProvider } from '../../src/enum';

describe('UserAuthRepository', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.getRepository.mockReturnValue(hoisted.mockRepo);
  });

  it('gets a repository for AuthIdentity on construction', () => {
    new UserAuthRepository();
    expect(hoisted.getRepository).toHaveBeenCalledTimes(1);
  });

  describe('findByProvider', () => {
    it('finds by provider and providerUserId, joining user relation', async () => {
      const record = { id: 'ai-1', provider: AuthProvider.TELEGRAM, providerUserId: 'tg-1' };
      hoisted.mockRepo.findOne.mockResolvedValue(record);

      const repo = new UserAuthRepository();
      const result = await repo.findByProvider(AuthProvider.TELEGRAM, 'tg-1');

      expect(hoisted.mockRepo.findOne).toHaveBeenCalledWith({
        where: { provider: AuthProvider.TELEGRAM, providerUserId: 'tg-1' },
        relations: { user: true },
      });
      expect(result).toBe(record);
    });

    it('returns null when nothing matches', async () => {
      hoisted.mockRepo.findOne.mockResolvedValue(null);
      const repo = new UserAuthRepository();
      const result = await repo.findByProvider(AuthProvider.PHONE, 'phone-1');
      expect(result).toBeNull();
    });
  });

  describe('findByUserId', () => {
    it('finds all identities for a userId', async () => {
      const records = [{ id: 'ai-1', userId: 'user-1' }];
      hoisted.mockRepo.find.mockResolvedValue(records);

      const repo = new UserAuthRepository();
      const result = await repo.findByUserId('user-1');

      expect(hoisted.mockRepo.find).toHaveBeenCalledWith({ where: { userId: 'user-1' } });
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

      const repo = new UserAuthRepository();
      const result = await repo.create(mapping);

      expect(hoisted.mockRepo.create).toHaveBeenCalledWith(mapping);
      expect(hoisted.mockRepo.save).toHaveBeenCalledWith(created);
      expect(result).toBe(saved);
    });
  });

  describe('createOrUpdate', () => {
    it('updates the existing record and returns the refreshed record when one is found', async () => {
      const existing = { id: 'ai-existing', provider: AuthProvider.TELEGRAM, providerUserId: 'tg-3' };
      const refreshed = { ...existing, userId: 'user-9' };
      hoisted.mockRepo.findOne
        .mockResolvedValueOnce(existing)
        .mockResolvedValueOnce(refreshed);

      const repo = new UserAuthRepository();
      const result = await repo.createOrUpdate(AuthProvider.TELEGRAM, 'tg-3', {
        userId: 'user-9',
      });

      expect(hoisted.mockRepo.update).toHaveBeenCalledWith('ai-existing', { userId: 'user-9' });
      expect(hoisted.mockRepo.findOne).toHaveBeenCalledTimes(2);
      expect(hoisted.mockRepo.create).not.toHaveBeenCalled();
      expect(result).toBe(refreshed);
    });

    it('creates a new record when none is found', async () => {
      hoisted.mockRepo.findOne.mockResolvedValue(null);
      const created = { provider: AuthProvider.PHONE, providerUserId: 'phone-2', userId: 'user-5' };
      const saved = { ...created, id: 'new-id' };
      hoisted.mockRepo.create.mockReturnValue(created);
      hoisted.mockRepo.save.mockResolvedValue(saved);

      const repo = new UserAuthRepository();
      const result = await repo.createOrUpdate(AuthProvider.PHONE, 'phone-2', {
        userId: 'user-5',
      });

      expect(hoisted.mockRepo.update).not.toHaveBeenCalled();
      expect(hoisted.mockRepo.create).toHaveBeenCalledWith({
        provider: AuthProvider.PHONE,
        providerUserId: 'phone-2',
        userId: 'user-5',
      });
      expect(result).toBe(saved);
    });
  });

  describe('linkToUser', () => {
    it('delegates to createOrUpdate with userId', async () => {
      hoisted.mockRepo.findOne.mockResolvedValue(null);
      const created = { provider: AuthProvider.FACEBOOK, providerUserId: 'fb-1', userId: 'user-7' };
      hoisted.mockRepo.create.mockReturnValue(created);
      hoisted.mockRepo.save.mockResolvedValue(created);

      const repo = new UserAuthRepository();
      const result = await repo.linkToUser(AuthProvider.FACEBOOK, 'fb-1', 'user-7');

      expect(hoisted.mockRepo.create).toHaveBeenCalledWith({
        provider: AuthProvider.FACEBOOK,
        providerUserId: 'fb-1',
        userId: 'user-7',
      });
      expect(result).toBe(created);
    });
  });
});
