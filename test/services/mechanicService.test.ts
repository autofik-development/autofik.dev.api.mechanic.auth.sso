import { beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({
  mechanicRepo: {
    findOne: vi.fn(async (): Promise<any> => null),
    create: vi.fn((x: unknown) => x),
    save: vi.fn(async (x: Record<string, unknown>) => ({ id: 'mechanic-1', ...x })),
    update: vi.fn(async () => undefined),
  },
  profileRepo: {
    findOne: vi.fn(async (): Promise<any> => null),
    create: vi.fn((x: unknown) => x),
    save: vi.fn(async (x: Record<string, unknown>) => ({ id: 'profile-1', ...x })),
  },
  garageRepo: {
    findOne: vi.fn(async (): Promise<any> => null),
  },
}));

vi.mock('../../src/config', () => ({
  AppDataSource: {
    getRepository: vi.fn((entity: { name: string }) => {
      switch (entity.name) {
        case 'Mechanic':
          return hoisted.mechanicRepo;
        case 'MechanicProfile':
          return hoisted.profileRepo;
        case 'GarageProfile':
          return hoisted.garageRepo;
        default:
          throw new Error(`Unexpected entity requested: ${entity.name}`);
      }
    }),
  },
}));

import { MechanicService } from '../../src/services/mechanicService';
import { LoginType, Role, MechanicType } from '../../src/enum';

describe('MechanicService', () => {
  let service: MechanicService;

  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.mechanicRepo.findOne.mockResolvedValue(null);
    hoisted.mechanicRepo.create.mockImplementation((x: unknown) => x);
    hoisted.mechanicRepo.save.mockImplementation(async (x: Record<string, unknown>) => ({
      id: 'mechanic-1',
      ...x,
    }));
    hoisted.profileRepo.findOne.mockResolvedValue(null);
    hoisted.profileRepo.create.mockImplementation((x: unknown) => x);
    hoisted.profileRepo.save.mockImplementation(async (x: Record<string, unknown>) => ({
      id: 'profile-1',
      ...x,
    }));
    hoisted.garageRepo.findOne.mockResolvedValue(null);
    service = new MechanicService();
  });

  describe('findByPhone', () => {
    it('returns the mechanic with its profile relation when found', async () => {
      const mechanic = { id: 'mechanic-1', phoneNumber: '0123456789' };
      hoisted.mechanicRepo.findOne.mockResolvedValue(mechanic);

      const result = await service.findByPhone('0123456789');

      expect(hoisted.mechanicRepo.findOne).toHaveBeenCalledWith({
        where: { phoneNumber: '0123456789' },
        relations: { profile: true },
      });
      expect(result).toEqual(mechanic);
    });

    it('returns null when no mechanic matches the phone number', async () => {
      const result = await service.findByPhone('no-such-phone');
      expect(result).toBeNull();
    });
  });

  describe('findById', () => {
    it('returns the mechanic with its profile relation when found', async () => {
      const mechanic = { id: 'mechanic-1' };
      hoisted.mechanicRepo.findOne.mockResolvedValue(mechanic);

      const result = await service.findById('mechanic-1');

      expect(hoisted.mechanicRepo.findOne).toHaveBeenCalledWith({
        where: { id: 'mechanic-1' },
        relations: { profile: true },
      });
      expect(result).toEqual(mechanic);
    });

    it('returns null when no mechanic matches the id', async () => {
      const result = await service.findById('missing-id');
      expect(result).toBeNull();
    });
  });

  describe('createWithPhone', () => {
    it('creates a mechanic with MECHANIC role and a generated referral code', async () => {
      const result = await service.createWithPhone('0123456789', LoginType.TELEGRAM);

      expect(hoisted.mechanicRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          phoneNumber: '0123456789',
          loginType: LoginType.TELEGRAM,
          role: Role.MECHANIC,
          mechanicType: MechanicType.FREELANCE,
        }),
      );
      expect(hoisted.mechanicRepo.save).toHaveBeenCalled();
      expect(result.id).toBe('mechanic-1');
    });

    it('generates a referral code matching the USC-XXX-9999 format', async () => {
      await service.createWithPhone('0123456789', LoginType.TELEGRAM);

      const created = hoisted.mechanicRepo.create.mock.calls[0][0] as Record<string, unknown>;
      expect(created.referralCode).toMatch(/^USC-[A-Z0-9]{3}-\d{4}$/);
    });

    it('generates an 8-digit mechanicId', async () => {
      await service.createWithPhone('0123456789', LoginType.TELEGRAM);

      const created = hoisted.mechanicRepo.create.mock.calls[0][0] as Record<string, unknown>;
      expect(created.mechanicId).toMatch(/^\d{8}$/);
    });

    it('regenerates the mechanicId when the first candidate is already taken', async () => {
      hoisted.mechanicRepo.findOne
        .mockResolvedValueOnce({ id: 'other-mechanic' })
        .mockResolvedValueOnce(null);

      await service.createWithPhone('0123456789', LoginType.TELEGRAM);

      expect(hoisted.mechanicRepo.findOne).toHaveBeenCalledTimes(2);
      const created = hoisted.mechanicRepo.create.mock.calls[0][0] as Record<string, unknown>;
      expect(created.mechanicId).toMatch(/^\d{8}$/);
    });

    it('defaults mechanicType to FREELANCE when not provided', async () => {
      await service.createWithPhone('0123456789', LoginType.TELEGRAM);

      expect(hoisted.mechanicRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ mechanicType: MechanicType.FREELANCE }),
      );
    });

    it('honors an explicitly provided mechanicType', async () => {
      await service.createWithPhone(
        '0123456789',
        LoginType.TELEGRAM,
        MechanicType.UNDER_GARAGE,
      );

      expect(hoisted.mechanicRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ mechanicType: MechanicType.UNDER_GARAGE }),
      );
    });
  });

  describe('createFreelanceProfile', () => {
    it('creates and saves a profile for the given mechanic', async () => {
      const result = await service.createFreelanceProfile('mechanic-1');

      expect(hoisted.profileRepo.create).toHaveBeenCalledWith({
        mechanicId: 'mechanic-1',
        mechanicProfileId: expect.stringMatching(/^\d{8}$/),
      });
      expect(hoisted.profileRepo.save).toHaveBeenCalled();
      expect(result.id).toBe('profile-1');
    });
  });

  describe('updateLoginType', () => {
    it('updates the mechanic login type', async () => {
      await service.updateLoginType('mechanic-1', LoginType.PHONE);
      expect(hoisted.mechanicRepo.update).toHaveBeenCalledWith('mechanic-1', {
        loginType: LoginType.PHONE,
      });
    });
  });

  describe('updateAuthentikId', () => {
    it('updates the mechanic authentikUserId', async () => {
      await service.updateAuthentikId('mechanic-1', 'authentik-uid-1');
      expect(hoisted.mechanicRepo.update).toHaveBeenCalledWith('mechanic-1', {
        authentikUserId: 'authentik-uid-1',
      });
    });
  });

  describe('updateLastLogin', () => {
    it('updates lastLoginAt with the current date', async () => {
      const before = Date.now();
      await service.updateLastLogin('mechanic-1');

      expect(hoisted.mechanicRepo.update).toHaveBeenCalledWith(
        'mechanic-1',
        expect.objectContaining({ lastLoginAt: expect.any(Date) }),
      );
      const call = hoisted.mechanicRepo.update.mock.calls[0][1] as { lastLoginAt: Date };
      expect(call.lastLoginAt.getTime()).toBeGreaterThanOrEqual(before);
    });
  });

  describe('getProfile', () => {
    it('returns the profile for the given mechanic', async () => {
      const profile = { id: 'profile-1', mechanicId: 'mechanic-1' };
      hoisted.profileRepo.findOne.mockResolvedValue(profile);

      const result = await service.getProfile('mechanic-1');

      expect(hoisted.profileRepo.findOne).toHaveBeenCalledWith({
        where: { mechanicId: 'mechanic-1' },
      });
      expect(result).toEqual(profile);
    });

    it('returns null when the mechanic has no profile', async () => {
      const result = await service.getProfile('mechanic-1');
      expect(result).toBeNull();
    });
  });

  describe('findGarageByCode', () => {
    it('returns the garage profile when found', async () => {
      const garage = { id: 'garage-1', garageCode: 'GAR-1' };
      hoisted.garageRepo.findOne.mockResolvedValue(garage);

      const result = await service.findGarageByCode('GAR-1');

      expect(hoisted.garageRepo.findOne).toHaveBeenCalledWith({ where: { garageCode: 'GAR-1' } });
      expect(result).toEqual(garage);
    });

    it('returns null when no garage matches the code', async () => {
      const result = await service.findGarageByCode('no-such-code');
      expect(result).toBeNull();
    });
  });

  describe('linkToGarage', () => {
    it('links the mechanic to the garage', async () => {
      await service.linkToGarage('mechanic-1', 'garage-1');
      expect(hoisted.mechanicRepo.update).toHaveBeenCalledWith('mechanic-1', {
        garageId: 'garage-1',
      });
    });
  });
});
