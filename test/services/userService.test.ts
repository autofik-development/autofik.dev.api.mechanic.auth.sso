import { beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({
  mockUserRepo: {
    findOne: vi.fn(async (): Promise<unknown> => null),
    create: vi.fn((x: unknown) => x),
    save: vi.fn(async (x: unknown) => x),
    update: vi.fn(async () => undefined),
  },
  mockProfileRepo: {
    findOne: vi.fn(async (): Promise<unknown> => null),
    create: vi.fn((x: unknown) => x),
    save: vi.fn(async (x: unknown) => x),
  },
  mockVehicleRepo: {
    count: vi.fn(async () => 0),
  },
  mockVerifyProfileRepo: {
    findOne: vi.fn(async (): Promise<unknown> => null),
    update: vi.fn(async () => undefined),
    upsert: vi.fn(async () => undefined),
  },
  mockMinioClient: {
    parseObjectKey: vi.fn(),
    deleteProfileImage: vi.fn(async () => undefined),
    uploadProfileImage: vi.fn(async () => ({ url: 'https://minio.example/new-image.jpg' })),
  },
  // Dispatches to the correct mock repo based on the entity class passed to
  // AppDataSource.getRepository(...), mirroring UserService's constructor.
  mockGetRepository: vi.fn((entity: { name?: string }) => {
    switch (entity?.name) {
      case 'UserProfile':
        return hoisted.mockProfileRepo;
      case 'Vehicle':
        return hoisted.mockVehicleRepo;
      case 'VerifyProfile':
        return hoisted.mockVerifyProfileRepo;
      case 'User':
      default:
        return hoisted.mockUserRepo;
    }
  }),
}));

vi.mock('../../src/config', () => ({
  AppDataSource: { getRepository: hoisted.mockGetRepository },
  getMinioClient: () => hoisted.mockMinioClient,
}));

import { LoginType, Role, UserStatus } from '../../src/enum';
import { UserService } from '../../src/services/userService';

const USER_ID = 'user-abc';

describe('UserService', () => {
  let service: UserService;

  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.mockUserRepo.findOne.mockResolvedValue(null);
    hoisted.mockUserRepo.create.mockImplementation((x: unknown) => x);
    hoisted.mockUserRepo.save.mockImplementation(async (x: unknown) => x);
    hoisted.mockProfileRepo.create.mockImplementation((x: unknown) => x);
    hoisted.mockProfileRepo.save.mockImplementation(async (x: unknown) => x);
    hoisted.mockMinioClient.uploadProfileImage.mockResolvedValue({
      url: 'https://minio.example/new-image.jpg',
    });
    service = new UserService();
  });

  describe('findByPhone', () => {
    it('looks up the user by phone number with the profile relation', async () => {
      hoisted.mockUserRepo.findOne.mockResolvedValue({ id: USER_ID, phoneNumber: '+15551234567' });

      const result = await service.findByPhone('+15551234567');

      expect(hoisted.mockUserRepo.findOne).toHaveBeenCalledWith({
        where: { phoneNumber: '+15551234567' },
        relations: { profile: true },
      });
      expect(result?.id).toBe(USER_ID);
    });

    it('returns null when no user matches', async () => {
      hoisted.mockUserRepo.findOne.mockResolvedValue(null);

      const result = await service.findByPhone('+19998887777');

      expect(result).toBeNull();
    });
  });

  describe('findById', () => {
    it('looks up the user by id with the profile relation', async () => {
      hoisted.mockUserRepo.findOne.mockResolvedValue({ id: USER_ID });

      const result = await service.findById(USER_ID);

      expect(hoisted.mockUserRepo.findOne).toHaveBeenCalledWith({
        where: { id: USER_ID },
        relations: { profile: true },
      });
      expect(result?.id).toBe(USER_ID);
    });
  });

  describe('findByAuthentikSub', () => {
    it('looks up the user by authentikSub', async () => {
      hoisted.mockUserRepo.findOne.mockResolvedValue({ id: USER_ID, authentikSub: 'sub-1' });

      const result = await service.findByAuthentikSub('sub-1');

      expect(hoisted.mockUserRepo.findOne).toHaveBeenCalledWith({ where: { authentikSub: 'sub-1' } });
      expect(result?.authentikSub).toBe('sub-1');
    });
  });

  describe('createWithPhone', () => {
    it('creates a pending user with a generated referral code and saves it', async () => {
      hoisted.mockUserRepo.save.mockImplementation(async (x: unknown) => ({ id: USER_ID, ...(x as object) }));

      const result = await service.createWithPhone('+15551234567', LoginType.PHONE);

      expect(hoisted.mockUserRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          phoneNumber: '+15551234567',
          loginType: LoginType.PHONE,
          role: Role.USER,
          userStatus: UserStatus.PENDING,
          referralCode: expect.stringMatching(/^USC-[A-Z0-9]{3}-\d{4}$/),
          userId: expect.stringMatching(/^\d{8}$/),
        }),
      );
      expect(hoisted.mockUserRepo.save).toHaveBeenCalled();
      expect(result.id).toBe(USER_ID);
    });

    it('regenerates the userId when the first candidate is already taken', async () => {
      hoisted.mockUserRepo.findOne
        .mockResolvedValueOnce({ id: 'other-user' })
        .mockResolvedValueOnce(null);

      await service.createWithPhone('+15551234567', LoginType.PHONE);

      expect(hoisted.mockUserRepo.findOne).toHaveBeenCalledTimes(2);
      const created = hoisted.mockUserRepo.create.mock.calls[0][0] as Record<string, unknown>;
      expect(created.userId).toMatch(/^\d{8}$/);
    });
  });

  describe('updateLoginType', () => {
    it('updates the user login type', async () => {
      await service.updateLoginType(USER_ID, LoginType.TELEGRAM);

      expect(hoisted.mockUserRepo.update).toHaveBeenCalledWith(USER_ID, {
        loginType: LoginType.TELEGRAM,
      });
    });
  });

  describe('updateAuthentikId', () => {
    it('updates the authentikUserId', async () => {
      await service.updateAuthentikId(USER_ID, 'authentik-pk-1');

      expect(hoisted.mockUserRepo.update).toHaveBeenCalledWith(USER_ID, {
        authentikUserId: 'authentik-pk-1',
      });
    });
  });

  describe('updateLastLogin', () => {
    it('updates lastLogin to a new Date', async () => {
      await service.updateLastLogin(USER_ID);

      expect(hoisted.mockUserRepo.update).toHaveBeenCalledWith(USER_ID, {
        lastLogin: expect.any(Date),
      });
    });
  });

  describe('updateProfile', () => {
    it('merges updates into an existing profile and saves it', async () => {
      const existing = { id: 'profile-1', userId: USER_ID, username: 'old-name' };
      hoisted.mockProfileRepo.findOne.mockResolvedValue(existing);

      const result = await service.updateProfile(USER_ID, { username: 'new-name' });

      expect(hoisted.mockProfileRepo.create).not.toHaveBeenCalled();
      expect(hoisted.mockProfileRepo.save).toHaveBeenCalledWith(existing);
      expect((result as { username: string }).username).toBe('new-name');
    });

    it('creates a new profile when none exists', async () => {
      hoisted.mockProfileRepo.findOne.mockResolvedValue(null);

      await service.updateProfile(USER_ID, { username: 'brand-new' });

      expect(hoisted.mockProfileRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: USER_ID,
          username: 'brand-new',
          userProfileId: expect.stringMatching(/^\d{8}$/),
        }),
      );
      expect(hoisted.mockProfileRepo.save).toHaveBeenCalled();
    });

    it('regenerates the userProfileId when the first candidate is already taken', async () => {
      hoisted.mockProfileRepo.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 'other-profile' })
        .mockResolvedValueOnce(null);

      await service.updateProfile(USER_ID, { username: 'brand-new' });

      const created = hoisted.mockProfileRepo.create.mock.calls[0][0] as Record<string, unknown>;
      expect(created.userProfileId).toMatch(/^\d{8}$/);
    });
  });

  describe('countVehicles', () => {
    it('counts vehicles owned by the user', async () => {
      hoisted.mockVehicleRepo.count.mockResolvedValue(3);

      const result = await service.countVehicles(USER_ID);

      expect(hoisted.mockVehicleRepo.count).toHaveBeenCalledWith({ where: { userId: USER_ID } });
      expect(result).toBe(3);
    });
  });

  describe('getProfile', () => {
    it('returns the profile for the user', async () => {
      hoisted.mockProfileRepo.findOne.mockResolvedValue({ id: 'profile-1', userId: USER_ID });

      const result = await service.getProfile(USER_ID);

      expect(hoisted.mockProfileRepo.findOne).toHaveBeenCalledWith({ where: { userId: USER_ID } });
      expect(result?.id).toBe('profile-1');
    });

    it('returns null when the user has no profile', async () => {
      hoisted.mockProfileRepo.findOne.mockResolvedValue(null);

      const result = await service.getProfile(USER_ID);

      expect(result).toBeNull();
    });
  });

  describe('isProfileCompleted', () => {
    it('returns true when the profile has a username and an image, regardless of vehicles', async () => {
      hoisted.mockProfileRepo.findOne.mockResolvedValue({
        id: 'profile-1',
        username: 'john',
        profileImage: 'img.jpg',
      });

      expect(await service.isProfileCompleted(USER_ID)).toBe(true);
      expect(hoisted.mockVehicleRepo.count).not.toHaveBeenCalled();
    });

    it('returns false when there is no profile at all', async () => {
      hoisted.mockProfileRepo.findOne.mockResolvedValue(null);

      expect(await service.isProfileCompleted(USER_ID)).toBe(false);
    });

    it('returns false when the profile has no username', async () => {
      hoisted.mockProfileRepo.findOne.mockResolvedValue({
        id: 'profile-1',
        username: undefined,
        profileImage: 'img.jpg',
      });

      expect(await service.isProfileCompleted(USER_ID)).toBe(false);
    });

    it('returns false when the profile has no image', async () => {
      hoisted.mockProfileRepo.findOne.mockResolvedValue({
        id: 'profile-1',
        username: 'john',
        profileImage: undefined,
      });

      expect(await service.isProfileCompleted(USER_ID)).toBe(false);
    });
  });

  describe('isProfileAndVehicleVerified', () => {
    it('returns true when the profile is complete and at least one vehicle exists', async () => {
      hoisted.mockProfileRepo.findOne.mockResolvedValue({
        id: 'profile-1',
        username: 'john',
        profileImage: 'img.jpg',
      });
      hoisted.mockVehicleRepo.count.mockResolvedValue(1);

      expect(await service.isProfileAndVehicleVerified(USER_ID)).toBe(true);
    });

    it('returns false when there is no profile at all', async () => {
      hoisted.mockProfileRepo.findOne.mockResolvedValue(null);
      hoisted.mockVehicleRepo.count.mockResolvedValue(1);

      expect(await service.isProfileAndVehicleVerified(USER_ID)).toBe(false);
    });

    it('returns false when the profile has no username', async () => {
      hoisted.mockProfileRepo.findOne.mockResolvedValue({
        id: 'profile-1',
        username: undefined,
        profileImage: 'img.jpg',
      });
      hoisted.mockVehicleRepo.count.mockResolvedValue(1);

      expect(await service.isProfileAndVehicleVerified(USER_ID)).toBe(false);
    });

    it('returns false when the profile has no image', async () => {
      hoisted.mockProfileRepo.findOne.mockResolvedValue({
        id: 'profile-1',
        username: 'john',
        profileImage: undefined,
      });
      hoisted.mockVehicleRepo.count.mockResolvedValue(1);

      expect(await service.isProfileAndVehicleVerified(USER_ID)).toBe(false);
    });

    it('returns false when the profile is complete but the user has no vehicles', async () => {
      hoisted.mockProfileRepo.findOne.mockResolvedValue({
        id: 'profile-1',
        username: 'john',
        profileImage: 'img.jpg',
      });
      hoisted.mockVehicleRepo.count.mockResolvedValue(0);

      expect(await service.isProfileAndVehicleVerified(USER_ID)).toBe(false);
    });
  });

  describe('ensureVerificationRecord', () => {
    it('upserts a verified record and marks the user ACTIVE when the bar is met', async () => {
      hoisted.mockProfileRepo.findOne.mockResolvedValue({
        id: 'profile-1',
        username: 'john',
        profileImage: 'img.jpg',
      });
      hoisted.mockVehicleRepo.count.mockResolvedValue(1);

      const result = await service.ensureVerificationRecord(USER_ID);

      expect(hoisted.mockVerifyProfileRepo.upsert).toHaveBeenCalledWith(
        { userId: USER_ID, userProfileId: 'profile-1', verified: true },
        { conflictPaths: ['userId'] },
      );
      expect(hoisted.mockUserRepo.update).toHaveBeenCalledWith(USER_ID, {
        userStatus: UserStatus.ACTIVE,
      });
      expect(result).toBe(true);
    });

    it('downgrades an existing verified record and sets the user PENDING when the bar is no longer met', async () => {
      hoisted.mockProfileRepo.findOne.mockResolvedValue(null);
      hoisted.mockVehicleRepo.count.mockResolvedValue(0);
      hoisted.mockVerifyProfileRepo.findOne.mockResolvedValue({ id: 'vp-1', verified: true });

      const result = await service.ensureVerificationRecord(USER_ID);

      expect(hoisted.mockVerifyProfileRepo.update).toHaveBeenCalledWith('vp-1', { verified: false });
      expect(hoisted.mockUserRepo.update).toHaveBeenCalledWith(USER_ID, {
        userStatus: UserStatus.PENDING,
      });
      expect(hoisted.mockVerifyProfileRepo.upsert).not.toHaveBeenCalled();
      expect(result).toBe(false);
    });

    it('does not write anything when the bar is unmet and there is no existing record', async () => {
      hoisted.mockProfileRepo.findOne.mockResolvedValue(null);
      hoisted.mockVehicleRepo.count.mockResolvedValue(0);
      hoisted.mockVerifyProfileRepo.findOne.mockResolvedValue(null);

      const result = await service.ensureVerificationRecord(USER_ID);

      expect(hoisted.mockVerifyProfileRepo.update).not.toHaveBeenCalled();
      expect(hoisted.mockUserRepo.update).not.toHaveBeenCalled();
      expect(result).toBe(false);
    });

    it('does not write anything when the bar is unmet and the existing record is already unverified', async () => {
      hoisted.mockProfileRepo.findOne.mockResolvedValue(null);
      hoisted.mockVehicleRepo.count.mockResolvedValue(0);
      hoisted.mockVerifyProfileRepo.findOne.mockResolvedValue({ id: 'vp-1', verified: false });

      const result = await service.ensureVerificationRecord(USER_ID);

      expect(hoisted.mockVerifyProfileRepo.update).not.toHaveBeenCalled();
      expect(hoisted.mockUserRepo.update).not.toHaveBeenCalled();
      expect(result).toBe(false);
    });
  });

  describe('uploadProfileImage', () => {
    const fileBuffer = Buffer.from('image-bytes');

    it('uploads the new image directly when there is no existing profile', async () => {
      hoisted.mockProfileRepo.findOne.mockResolvedValue(null);

      const url = await service.uploadProfileImage(USER_ID, fileBuffer, 'image/png', 'a.png');

      expect(hoisted.mockMinioClient.parseObjectKey).not.toHaveBeenCalled();
      expect(hoisted.mockMinioClient.deleteProfileImage).not.toHaveBeenCalled();
      expect(hoisted.mockMinioClient.uploadProfileImage).toHaveBeenCalledWith(
        USER_ID,
        fileBuffer,
        'image/png',
        'a.png',
      );
      expect(url).toBe('https://minio.example/new-image.jpg');
    });

    it('uploads directly when the existing profile has no profileImage', async () => {
      hoisted.mockProfileRepo.findOne.mockResolvedValue({ id: 'profile-1', profileImage: undefined });

      await service.uploadProfileImage(USER_ID, fileBuffer, 'image/png', 'a.png');

      expect(hoisted.mockMinioClient.parseObjectKey).not.toHaveBeenCalled();
      expect(hoisted.mockMinioClient.deleteProfileImage).not.toHaveBeenCalled();
    });

    it('skips deletion when the old image URL cannot be parsed', async () => {
      hoisted.mockProfileRepo.findOne.mockResolvedValue({
        id: 'profile-1',
        profileImage: 'unparseable-url',
      });
      hoisted.mockMinioClient.parseObjectKey.mockReturnValue(null);

      await service.uploadProfileImage(USER_ID, fileBuffer, 'image/png', 'a.png');

      expect(hoisted.mockMinioClient.parseObjectKey).toHaveBeenCalledWith('unparseable-url');
      expect(hoisted.mockMinioClient.deleteProfileImage).not.toHaveBeenCalled();
      expect(hoisted.mockMinioClient.uploadProfileImage).toHaveBeenCalled();
    });

    it('deletes the old image before uploading the new one when it can be parsed', async () => {
      hoisted.mockProfileRepo.findOne.mockResolvedValue({
        id: 'profile-1',
        profileImage: 'https://minio.example/old-image.jpg',
      });
      hoisted.mockMinioClient.parseObjectKey.mockReturnValue({ key: 'old-key' });

      await service.uploadProfileImage(USER_ID, fileBuffer, 'image/png', 'a.png');

      expect(hoisted.mockMinioClient.deleteProfileImage).toHaveBeenCalledWith('old-key');
      expect(hoisted.mockMinioClient.uploadProfileImage).toHaveBeenCalled();
    });

    it('swallows a delete failure, logs it, and still uploads the new image', async () => {
      hoisted.mockProfileRepo.findOne.mockResolvedValue({
        id: 'profile-1',
        profileImage: 'https://minio.example/old-image.jpg',
      });
      hoisted.mockMinioClient.parseObjectKey.mockReturnValue({ key: 'old-key' });
      hoisted.mockMinioClient.deleteProfileImage.mockRejectedValueOnce(new Error('minio down'));
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      const url = await service.uploadProfileImage(USER_ID, fileBuffer, 'image/png', 'a.png');

      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining(`user ${USER_ID}`),
        'old-key',
      );
      expect(hoisted.mockMinioClient.uploadProfileImage).toHaveBeenCalled();
      expect(url).toBe('https://minio.example/new-image.jpg');
      errorSpy.mockRestore();
    });
  });

  describe('deleteProfileImage', () => {
    it('does nothing when there is no existing profile', async () => {
      hoisted.mockProfileRepo.findOne.mockResolvedValue(null);

      await service.deleteProfileImage(USER_ID);

      expect(hoisted.mockMinioClient.parseObjectKey).not.toHaveBeenCalled();
      expect(hoisted.mockProfileRepo.save).not.toHaveBeenCalled();
    });

    it('does nothing when the existing profile has no profileImage', async () => {
      hoisted.mockProfileRepo.findOne.mockResolvedValue({ id: 'profile-1', profileImage: undefined });

      await service.deleteProfileImage(USER_ID);

      expect(hoisted.mockMinioClient.parseObjectKey).not.toHaveBeenCalled();
      expect(hoisted.mockProfileRepo.save).not.toHaveBeenCalled();
    });

    it('clears the profileImage and saves even when the URL cannot be parsed', async () => {
      const existing = { id: 'profile-1', profileImage: 'unparseable-url' };
      hoisted.mockProfileRepo.findOne.mockResolvedValue(existing);
      hoisted.mockMinioClient.parseObjectKey.mockReturnValue(null);

      await service.deleteProfileImage(USER_ID);

      expect(hoisted.mockMinioClient.deleteProfileImage).not.toHaveBeenCalled();
      expect(existing.profileImage).toBeUndefined();
      expect(hoisted.mockProfileRepo.save).toHaveBeenCalledWith(existing);
    });

    it('deletes the object at Minio, clears profileImage, and saves', async () => {
      const existing = { id: 'profile-1', profileImage: 'https://minio.example/old-image.jpg' };
      hoisted.mockProfileRepo.findOne.mockResolvedValue(existing);
      hoisted.mockMinioClient.parseObjectKey.mockReturnValue({ key: 'old-key' });

      await service.deleteProfileImage(USER_ID);

      expect(hoisted.mockMinioClient.deleteProfileImage).toHaveBeenCalledWith('old-key');
      expect(existing.profileImage).toBeUndefined();
      expect(hoisted.mockProfileRepo.save).toHaveBeenCalledWith(existing);
    });

    it('swallows a delete failure, logs it, and still clears profileImage and saves', async () => {
      const existing = { id: 'profile-1', profileImage: 'https://minio.example/old-image.jpg' };
      hoisted.mockProfileRepo.findOne.mockResolvedValue(existing);
      hoisted.mockMinioClient.parseObjectKey.mockReturnValue({ key: 'old-key' });
      hoisted.mockMinioClient.deleteProfileImage.mockRejectedValueOnce(new Error('minio down'));
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      await service.deleteProfileImage(USER_ID);

      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining(`user ${USER_ID}`),
        'old-key',
      );
      expect(existing.profileImage).toBeUndefined();
      expect(hoisted.mockProfileRepo.save).toHaveBeenCalledWith(existing);
      errorSpy.mockRestore();
    });
  });
});
