import { beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({
  mechanicRepo: {
    findOne: vi.fn(async (): Promise<any> => null),
    update: vi.fn(async () => undefined),
    find: vi.fn(async (): Promise<any[]> => []),
  },
  profileRepo: {
    findOne: vi.fn(async (): Promise<any> => null),
    create: vi.fn((x: unknown) => x),
    save: vi.fn(async (x: Record<string, unknown>) => ({ id: 'profile-1', ...x })),
  },
  verifyProfileRepo: {
    findOne: vi.fn(async (): Promise<any> => null),
    create: vi.fn((x: unknown) => x),
    save: vi.fn(async (x: Record<string, unknown>) => ({ id: 'verify-profile-1', ...x })),
    update: vi.fn(async () => undefined),
  },
  skillServiceRepo: {
    findOne: vi.fn(async (): Promise<any> => null),
  },
  kycRepo: {
    findOne: vi.fn(async (): Promise<any> => null),
  },
  minioClient: {
    parseObjectKey: vi.fn((url: string) => {
      const match = url.match(/\/bucket\/(.+)$/);
      return match ? { key: match[1] } : null;
    }),
    deleteProfileImage: vi.fn(async () => undefined),
    uploadProfileImage: vi.fn(async () => ({
      key: 'profiles/mechanic-1/123.jpg',
      url: 'https://minio.local/bucket/profiles/mechanic-1/123.jpg',
      bucket: 'bucket',
      size: 10,
      contentType: 'image/jpeg',
    })),
  },
  setProfileVerifiedForAllActive: vi.fn(async () => undefined),
}));

vi.mock('../../src/config', () => ({
  AppDataSource: {
    getRepository: vi.fn((entity: { name: string }) => {
      switch (entity.name) {
        case 'Mechanic':
          return hoisted.mechanicRepo;
        case 'MechanicProfile':
          return hoisted.profileRepo;
        case 'MechanicVerifyProfile':
          return hoisted.verifyProfileRepo;
        case 'MechanicSkillService':
          return hoisted.skillServiceRepo;
        case 'MechanicKyc':
          return hoisted.kycRepo;
        default:
          throw new Error(`Unexpected entity requested: ${entity.name}`);
      }
    }),
  },
  getMinioClient: vi.fn(() => hoisted.minioClient),
}));

vi.mock('../../src/services/mechanicSessionService', () => ({
  MechanicSessionServiceUtiles: class {
    setProfileVerifiedForAllActive = hoisted.setProfileVerifiedForAllActive;
  },
}));

import { MechanicProfileService } from '../../src/services/mechanicProfileService';
import { KycStatus } from '../../src/enum';

const fullProfile = {
  id: 'profile-1',
  mechanicId: 'mechanic-1',
  fullName: 'John Doe',
  profileImage: 'https://minio.local/bucket/profiles/mechanic-1/old.jpg',
};

describe('MechanicProfileService', () => {
  let service: MechanicProfileService;

  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.mechanicRepo.findOne.mockResolvedValue(null);
    hoisted.mechanicRepo.update.mockResolvedValue(undefined);
    hoisted.mechanicRepo.find.mockResolvedValue([]);
    hoisted.profileRepo.findOne.mockResolvedValue(null);
    hoisted.profileRepo.create.mockImplementation((x: unknown) => x);
    hoisted.profileRepo.save.mockImplementation(async (x: Record<string, unknown>) => ({
      id: 'profile-1',
      ...x,
    }));
    hoisted.verifyProfileRepo.findOne.mockResolvedValue(null);
    hoisted.verifyProfileRepo.create.mockImplementation((x: unknown) => x);
    hoisted.verifyProfileRepo.save.mockImplementation(async (x: Record<string, unknown>) => ({
      id: 'verify-profile-1',
      ...x,
    }));
    hoisted.verifyProfileRepo.update.mockResolvedValue(undefined);
    hoisted.skillServiceRepo.findOne.mockResolvedValue(null);
    hoisted.kycRepo.findOne.mockResolvedValue(null);
    hoisted.minioClient.parseObjectKey.mockImplementation((url: string) => {
      const match = url.match(/\/bucket\/(.+)$/);
      return match ? { key: match[1] } : null;
    });
    hoisted.minioClient.deleteProfileImage.mockResolvedValue(undefined);
    hoisted.minioClient.uploadProfileImage.mockResolvedValue({
      key: 'profiles/mechanic-1/123.jpg',
      url: 'https://minio.local/bucket/profiles/mechanic-1/123.jpg',
      bucket: 'bucket',
      size: 10,
      contentType: 'image/jpeg',
    });
    hoisted.setProfileVerifiedForAllActive.mockResolvedValue(undefined);
    service = new MechanicProfileService();
  });

  describe('findById', () => {
    it('returns the mechanic with the profile relation when found', async () => {
      const mechanic = { id: 'mechanic-1', profile: { id: 'profile-1' } };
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

  describe('listAll', () => {
    it('fetches mechanics with profile, kyc and verifyProfiles relations, newest first', async () => {
      const mechanics = [{ id: 'mechanic-1' }, { id: 'mechanic-2' }];
      hoisted.mechanicRepo.find.mockResolvedValue(mechanics);

      const result = await service.listAll();

      expect(hoisted.mechanicRepo.find).toHaveBeenCalledWith({
        relations: { profile: true, kyc: true, verifyProfiles: true },
        order: { createdAt: 'DESC' },
      });
      expect(result).toEqual(mechanics);
    });

    it('returns an empty array when there are no mechanics', async () => {
      const result = await service.listAll();
      expect(result).toEqual([]);
    });
  });

  describe('getProfile', () => {
    it('returns the profile for the given mechanic', async () => {
      hoisted.profileRepo.findOne.mockResolvedValue(fullProfile);

      const result = await service.getProfile('mechanic-1');

      expect(hoisted.profileRepo.findOne).toHaveBeenCalledWith({
        where: { mechanicId: 'mechanic-1' },
      });
      expect(result).toEqual(fullProfile);
    });

    it('returns null when the mechanic has no profile', async () => {
      const result = await service.getProfile('mechanic-1');
      expect(result).toBeNull();
    });
  });

  describe('updateProfile', () => {
    it('merges updates into an existing profile and saves it', async () => {
      hoisted.profileRepo.findOne.mockResolvedValue({ ...fullProfile });

      const result = await service.updateProfile('mechanic-1', { fullName: 'Jane Doe' });

      expect(hoisted.profileRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'profile-1', fullName: 'Jane Doe' }),
      );
      expect(result.fullName).toBe('Jane Doe');
    });

    it('creates a new profile when none exists for the mechanic', async () => {
      hoisted.profileRepo.findOne.mockResolvedValue(null);

      await service.updateProfile('mechanic-1', { fullName: 'New Mechanic' });

      expect(hoisted.profileRepo.create).toHaveBeenCalledWith({
        mechanicId: 'mechanic-1',
        mechanicProfileId: expect.stringMatching(/^\d{8}$/),
        fullName: 'New Mechanic',
      });
      expect(hoisted.profileRepo.save).toHaveBeenCalled();
    });

    it('regenerates the mechanicProfileId when the first candidate is already taken', async () => {
      hoisted.profileRepo.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 'other-profile' })
        .mockResolvedValueOnce(null);

      await service.updateProfile('mechanic-1', { fullName: 'New Mechanic' });

      const created = hoisted.profileRepo.create.mock.calls[0][0] as Record<string, unknown>;
      expect(created.mechanicProfileId).toMatch(/^\d{8}$/);
    });

    it('propagates a rejection from the repository save call', async () => {
      hoisted.profileRepo.findOne.mockResolvedValue(null);
      hoisted.profileRepo.save.mockRejectedValueOnce(new Error('db down'));

      await expect(
        service.updateProfile('mechanic-1', { fullName: 'New Mechanic' }),
      ).rejects.toThrow('db down');
    });
  });

  describe('uploadProfileImage', () => {
    it('uploads the new image and returns its url when there is no existing profile image', async () => {
      hoisted.profileRepo.findOne.mockResolvedValue({ ...fullProfile, profileImage: undefined });

      const result = await service.uploadProfileImage(
        'mechanic-1',
        Buffer.from('data'),
        'image/jpeg',
        'photo.jpg',
      );

      expect(hoisted.minioClient.deleteProfileImage).not.toHaveBeenCalled();
      expect(hoisted.minioClient.uploadProfileImage).toHaveBeenCalledWith(
        'mechanic-1',
        expect.any(Buffer),
        'image/jpeg',
        'photo.jpg',
      );
      expect(result).toBe('https://minio.local/bucket/profiles/mechanic-1/123.jpg');
    });

    it('deletes the old profile image before uploading the new one', async () => {
      hoisted.profileRepo.findOne.mockResolvedValue({ ...fullProfile });

      await service.uploadProfileImage(
        'mechanic-1',
        Buffer.from('data'),
        'image/jpeg',
        'photo.jpg',
      );

      expect(hoisted.minioClient.deleteProfileImage).toHaveBeenCalledWith(
        'profiles/mechanic-1/old.jpg',
      );
    });

    it('uploads even when there is no existing profile row at all', async () => {
      hoisted.profileRepo.findOne.mockResolvedValue(null);

      const result = await service.uploadProfileImage(
        'mechanic-1',
        Buffer.from('data'),
        'image/jpeg',
        'photo.jpg',
      );

      expect(hoisted.minioClient.deleteProfileImage).not.toHaveBeenCalled();
      expect(result).toBe('https://minio.local/bucket/profiles/mechanic-1/123.jpg');
    });

    it('skips deletion when the old image path cannot be parsed into an object key', async () => {
      hoisted.profileRepo.findOne.mockResolvedValue({
        ...fullProfile,
        profileImage: 'not-a-recognizable-url',
      });
      hoisted.minioClient.parseObjectKey.mockReturnValue(null);

      await service.uploadProfileImage(
        'mechanic-1',
        Buffer.from('data'),
        'image/jpeg',
        'photo.jpg',
      );

      expect(hoisted.minioClient.deleteProfileImage).not.toHaveBeenCalled();
    });

    it('swallows a delete failure for the old image and logs it', async () => {
      hoisted.profileRepo.findOne.mockResolvedValue({ ...fullProfile });
      hoisted.minioClient.deleteProfileImage.mockRejectedValueOnce(new Error('minio down'));
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

      const result = await service.uploadProfileImage(
        'mechanic-1',
        Buffer.from('data'),
        'image/jpeg',
        'photo.jpg',
      );

      expect(consoleErrorSpy).toHaveBeenCalled();
      expect(result).toBe('https://minio.local/bucket/profiles/mechanic-1/123.jpg');
      consoleErrorSpy.mockRestore();
    });

    it('propagates an upload rejection from the minio client', async () => {
      hoisted.profileRepo.findOne.mockResolvedValue(null);
      hoisted.minioClient.uploadProfileImage.mockRejectedValueOnce(new Error('upload failed'));

      await expect(
        service.uploadProfileImage('mechanic-1', Buffer.from('data'), 'image/jpeg', 'photo.jpg'),
      ).rejects.toThrow('upload failed');
    });
  });

  describe('isProfileCompleted', () => {
    it('returns false when there is no profile row', async () => {
      hoisted.profileRepo.findOne.mockResolvedValue(null);

      expect(await service.isProfileCompleted('mechanic-1')).toBe(false);
    });

    it('returns false when the profile is missing fullName', async () => {
      hoisted.profileRepo.findOne.mockResolvedValue({ ...fullProfile, fullName: undefined });

      expect(await service.isProfileCompleted('mechanic-1')).toBe(false);
    });

    it('returns false when the profile is missing profileImage', async () => {
      hoisted.profileRepo.findOne.mockResolvedValue({ ...fullProfile, profileImage: undefined });

      expect(await service.isProfileCompleted('mechanic-1')).toBe(false);
    });

    it('returns true when the profile has fullName and profileImage, regardless of skill-service/kyc', async () => {
      hoisted.profileRepo.findOne.mockResolvedValue(fullProfile);

      expect(await service.isProfileCompleted('mechanic-1')).toBe(true);
      expect(hoisted.skillServiceRepo.findOne).not.toHaveBeenCalled();
      expect(hoisted.kycRepo.findOne).not.toHaveBeenCalled();
    });
  });

  describe('isVerificationReady', () => {
    it('returns false when profile setup is incomplete', async () => {
      hoisted.profileRepo.findOne.mockResolvedValue(null);

      expect(await service.isVerificationReady('mechanic-1')).toBe(false);
      expect(hoisted.skillServiceRepo.findOne).not.toHaveBeenCalled();
      expect(hoisted.kycRepo.findOne).not.toHaveBeenCalled();
    });

    it('returns false when skill-service is incomplete', async () => {
      hoisted.profileRepo.findOne.mockResolvedValue(fullProfile);
      hoisted.skillServiceRepo.findOne.mockResolvedValue({ id: 'skill-1', skillTag: [] });
      hoisted.kycRepo.findOne.mockResolvedValue({
        id: 'kyc-1',
        selfiePath: 'path',
        status: KycStatus.APPROVED,
      });

      expect(await service.isVerificationReady('mechanic-1')).toBe(false);
    });

    it('returns false when verify-document status is not approved', async () => {
      hoisted.profileRepo.findOne.mockResolvedValue(fullProfile);
      hoisted.skillServiceRepo.findOne.mockResolvedValue({ id: 'skill-1', skillTag: ['engine'] });
      hoisted.kycRepo.findOne.mockResolvedValue({
        id: 'kyc-1',
        selfiePath: 'path',
        status: KycStatus.PENDING,
      });

      expect(await service.isVerificationReady('mechanic-1')).toBe(false);
    });

    it('returns true when profile, skill-service, and verify-document approval are complete', async () => {
      hoisted.profileRepo.findOne.mockResolvedValue(fullProfile);
      hoisted.skillServiceRepo.findOne.mockResolvedValue({ id: 'skill-1', skillTag: ['engine'] });
      hoisted.kycRepo.findOne.mockResolvedValue({
        id: 'kyc-1',
        selfiePath: 'path',
        status: KycStatus.APPROVED,
      });

      expect(await service.isVerificationReady('mechanic-1')).toBe(true);
    });
  });

  describe('ensureVerificationRecord', () => {
    it('returns false and does not touch verify-profile when there is no profile row', async () => {
      hoisted.profileRepo.findOne.mockResolvedValue(null);

      const result = await service.ensureVerificationRecord('mechanic-1');

      expect(result).toBe(false);
      expect(hoisted.verifyProfileRepo.update).not.toHaveBeenCalled();
      expect(hoisted.verifyProfileRepo.save).not.toHaveBeenCalled();
    });

    it('returns false when the profile is missing fullName', async () => {
      hoisted.profileRepo.findOne.mockResolvedValue({ ...fullProfile, fullName: undefined });

      const result = await service.ensureVerificationRecord('mechanic-1');

      expect(result).toBe(false);
    });

    it('returns false when the profile is missing profileImage', async () => {
      hoisted.profileRepo.findOne.mockResolvedValue({ ...fullProfile, profileImage: undefined });

      const result = await service.ensureVerificationRecord('mechanic-1');

      expect(result).toBe(false);
    });

    it('returns false when the mechanic has no skill service tags', async () => {
      hoisted.profileRepo.findOne.mockResolvedValue(fullProfile);
      hoisted.skillServiceRepo.findOne.mockResolvedValue({ id: 'skill-1', skillTag: [] });
      hoisted.kycRepo.findOne.mockResolvedValue({
        id: 'kyc-1',
        selfiePath: 'a',
        status: KycStatus.APPROVED,
      });

      const result = await service.ensureVerificationRecord('mechanic-1');

      expect(result).toBe(false);
    });

    it('returns false when the mechanic has no kyc documents at all', async () => {
      hoisted.profileRepo.findOne.mockResolvedValue(fullProfile);
      hoisted.skillServiceRepo.findOne.mockResolvedValue({ id: 'skill-1', skillTag: ['engine'] });
      hoisted.kycRepo.findOne.mockResolvedValue({ id: 'kyc-1' });

      const result = await service.ensureVerificationRecord('mechanic-1');

      expect(result).toBe(false);
    });

    it('demotes an existing verified record to unverified when the bar is no longer met', async () => {
      hoisted.profileRepo.findOne.mockResolvedValue({ ...fullProfile, fullName: undefined });
      hoisted.verifyProfileRepo.findOne.mockResolvedValue({
        id: 'verify-profile-1',
        verified: true,
      });

      const result = await service.ensureVerificationRecord('mechanic-1');

      expect(result).toBe(false);
      expect(hoisted.verifyProfileRepo.update).toHaveBeenCalledWith('verify-profile-1', {
        verified: false,
      });
    });

    it('leaves an existing unverified record alone when the bar is not met', async () => {
      hoisted.profileRepo.findOne.mockResolvedValue({ ...fullProfile, fullName: undefined });
      hoisted.verifyProfileRepo.findOne.mockResolvedValue({
        id: 'verify-profile-1',
        verified: false,
      });

      await service.ensureVerificationRecord('mechanic-1');

      expect(hoisted.verifyProfileRepo.update).not.toHaveBeenCalled();
    });

    it('meets the bar, kyc is approved: creates a new verified record and syncs all active sessions', async () => {
      hoisted.profileRepo.findOne.mockResolvedValue(fullProfile);
      hoisted.skillServiceRepo.findOne.mockResolvedValue({ id: 'skill-1', skillTag: ['engine'] });
      hoisted.kycRepo.findOne.mockResolvedValue({
        id: 'kyc-1',
        selfiePath: 'path',
        status: KycStatus.APPROVED,
      });
      hoisted.verifyProfileRepo.findOne.mockResolvedValue(null);

      const result = await service.ensureVerificationRecord('mechanic-1');

      expect(hoisted.verifyProfileRepo.create).toHaveBeenCalledWith({
        mechanicId: 'mechanic-1',
        mechanicProfileId: 'profile-1',
        verified: true,
      });
      expect(hoisted.verifyProfileRepo.save).toHaveBeenCalled();
      expect(hoisted.setProfileVerifiedForAllActive).toHaveBeenCalledWith('mechanic-1');
      expect(result).toBe(true);
    });

    it('meets the bar but kyc is not approved: updates the existing record to unverified without syncing sessions', async () => {
      hoisted.profileRepo.findOne.mockResolvedValue(fullProfile);
      hoisted.skillServiceRepo.findOne.mockResolvedValue({ id: 'skill-1', skillTag: ['engine'] });
      hoisted.kycRepo.findOne.mockResolvedValue({
        id: 'kyc-1',
        selfiePath: 'path',
        status: KycStatus.PENDING,
      });
      hoisted.verifyProfileRepo.findOne.mockResolvedValue({
        id: 'verify-profile-1',
        verified: false,
      });

      const result = await service.ensureVerificationRecord('mechanic-1');

      expect(hoisted.verifyProfileRepo.update).toHaveBeenCalledWith('verify-profile-1', {
        verified: false,
      });
      expect(hoisted.setProfileVerifiedForAllActive).not.toHaveBeenCalled();
      expect(result).toBe(false);
    });

    it('meets the bar with an existing verify-profile record and kyc approved: updates it to verified', async () => {
      hoisted.profileRepo.findOne.mockResolvedValue(fullProfile);
      hoisted.skillServiceRepo.findOne.mockResolvedValue({ id: 'skill-1', skillTag: ['engine'] });
      hoisted.kycRepo.findOne.mockResolvedValue({
        id: 'kyc-1',
        workVideoPath: 'path',
        status: KycStatus.APPROVED,
      });
      hoisted.verifyProfileRepo.findOne.mockResolvedValue({
        id: 'verify-profile-1',
        verified: false,
      });

      const result = await service.ensureVerificationRecord('mechanic-1');

      expect(hoisted.verifyProfileRepo.update).toHaveBeenCalledWith('verify-profile-1', {
        verified: true,
      });
      expect(hoisted.setProfileVerifiedForAllActive).toHaveBeenCalledWith('mechanic-1');
      expect(result).toBe(true);
    });

    it('recognizes nationalIdPath alone as satisfying the kyc bar', async () => {
      hoisted.profileRepo.findOne.mockResolvedValue(fullProfile);
      hoisted.skillServiceRepo.findOne.mockResolvedValue({ id: 'skill-1', skillTag: ['engine'] });
      hoisted.kycRepo.findOne.mockResolvedValue({
        id: 'kyc-1',
        nationalIdPath: 'path',
        status: KycStatus.APPROVED,
      });

      const result = await service.ensureVerificationRecord('mechanic-1');

      expect(result).toBe(true);
    });
  });

  describe('setOnlineStatus', () => {
    it('updates the mechanic row and returns the new status', async () => {
      const result = await service.setOnlineStatus('mechanic-1', 'online');

      expect(hoisted.mechanicRepo.update).toHaveBeenCalledWith(
        { id: 'mechanic-1' },
        { status: 'online' },
      );
      expect(result).toBe('online');
    });

    it('sets the mechanic back to offline', async () => {
      const result = await service.setOnlineStatus('mechanic-1', 'offline');

      expect(hoisted.mechanicRepo.update).toHaveBeenCalledWith(
        { id: 'mechanic-1' },
        { status: 'offline' },
      );
      expect(result).toBe('offline');
    });

    it('propagates a rejection from the repository update call', async () => {
      hoisted.mechanicRepo.update.mockRejectedValueOnce(new Error('db down'));

      await expect(service.setOnlineStatus('mechanic-1', 'online')).rejects.toThrow('db down');
    });
  });
});
