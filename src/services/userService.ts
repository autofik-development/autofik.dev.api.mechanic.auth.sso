import crypto from 'crypto';
import { Repository } from 'typeorm';
import { AppDataSource, getMinioClient } from '../config';
import { User, UserProfile, Vehicle, VerifyProfile } from '../entities';
import { LoginType, Role, UserStatus } from '../enum';

export type UserProfileUpdate = Partial<
  Pick<UserProfile, 'username' | 'profileImage' | 'gender' | 'dob'>
>;

export class UserService {
  private userRepository: Repository<User>;
  private profileRepository: Repository<UserProfile>;
  private vehicleRepository: Repository<Vehicle>;
  private verifyProfileRepository: Repository<VerifyProfile>;

  constructor() {
    this.userRepository = AppDataSource.getRepository(User);
    this.profileRepository = AppDataSource.getRepository(UserProfile);
    this.vehicleRepository = AppDataSource.getRepository(Vehicle);
    this.verifyProfileRepository = AppDataSource.getRepository(VerifyProfile);
  }

  async findByPhone(phoneNumber: string): Promise<User | null> {
    return await this.userRepository.findOne({
      where: { phoneNumber },
      relations: { profile: true },
    });
  }

  async findById(id: string): Promise<User | null> {
    return await this.userRepository.findOne({
      where: { id },
      relations: { profile: true },
    });
  }

  async findByAuthentikSub(authentikSub: string): Promise<User | null> {
    return await this.userRepository.findOne({ where: { authentikSub } });
  }

  async createWithPhone(phoneNumber: string, loginType: LoginType): Promise<User> {
    const user = this.userRepository.create({
      phoneNumber,
      loginType,
      role: Role.USER,
      userStatus: UserStatus.PENDING,
      referralCode: this.generateReferralCode(),
      userId: await this.generateUserId(),
    });

    return await this.userRepository.save(user);
  }

  private generateReferralCode(): string {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    const part1 = Array.from(crypto.randomBytes(3))
      .map((b) => chars[b % chars.length])
      .join('');
    const part2 = String(crypto.randomInt(0, 10000)).padStart(4, '0');
    return `USC-${part1}-${part2}`;
  }

  // Random 8-digit public identifier. Regenerates on collision so it can
  // never duplicate an existing user's userId.
  private async generateUserId(): Promise<string> {
    let candidate: string;
    let exists: User | null;
    do {
      candidate = String(crypto.randomInt(0, 100000000)).padStart(8, '0');
      exists = await this.userRepository.findOne({ where: { userId: candidate } });
    } while (exists);
    return candidate;
  }

  async updateLoginType(id: string, loginType: LoginType): Promise<void> {
    await this.userRepository.update(id, { loginType });
  }

  async updateAuthentikId(id: string, authentikUserId: string): Promise<void> {
    await this.userRepository.update(id, { authentikUserId });
  }

  async updateLastLogin(id: string): Promise<void> {
    await this.userRepository.update(id, { lastLogin: new Date() });
  }

  async updateServiceCode(id: string, serviceCode?: string): Promise<void> {
    if (!serviceCode) return;
    await this.userRepository.update(id, { serviceCode });
  }

  async updateProfile(userId: string, updates: UserProfileUpdate): Promise<UserProfile> {
    const existing = await this.profileRepository.findOne({ where: { userId } });

    if (existing) {
      Object.assign(existing, updates);
      return await this.profileRepository.save(existing);
    }

    const created = this.profileRepository.create({
      userId,
      userProfileId: await this.generateUserProfileId(),
      ...updates,
    });
    return await this.profileRepository.save(created);
  }

  // Random 8-digit public identifier. Regenerates on collision so it can
  // never duplicate an existing profile's userProfileId.
  private async generateUserProfileId(): Promise<string> {
    let candidate: string;
    let exists: UserProfile | null;
    do {
      candidate = String(crypto.randomInt(0, 100000000)).padStart(8, '0');
      exists = await this.profileRepository.findOne({ where: { userProfileId: candidate } });
    } while (exists);
    return candidate;
  }

  async countVehicles(userId: string): Promise<number> {
    return await this.vehicleRepository.count({ where: { userId } });
  }

  async getProfile(userId: string): Promise<UserProfile | null> {
    return await this.profileRepository.findOne({ where: { userId } });
  }

  // The profile-setup step alone: a named profile with an image. Independent
  // of vehicles, so callers can tell "hasn't started the profile step" apart
  // from "finished the profile step but still owes a vehicle".
  private meetsProfileBar(profile: UserProfile | null): boolean {
    return Boolean(profile?.id && profile.username && profile.profileImage);
  }

  // The single definition of "profile complete": a named profile with an image,
  // plus at least one vehicle. Both callers below share it so the read-only
  // check and the record writer can never drift apart.
  private meetsVerificationBar(profile: UserProfile | null, vehicleCount: number): boolean {
    return this.meetsProfileBar(profile) && vehicleCount > 0;
  }

  // Profile step only (no vehicle requirement) — used to decide whether a
  // returning user should be sent back to profile setup ('register') or is
  // past it and just owes a vehicle ('resume_onboarding').
  async isProfileCompleted(userId: string): Promise<boolean> {
    const profile = await this.profileRepository.findOne({ where: { userId } });
    return this.meetsProfileBar(profile);
  }

  async isProfileAndVehicleVerified(userId: string): Promise<boolean> {
    const [profile, vehicleCount] = await Promise.all([
      this.profileRepository.findOne({ where: { userId } }),
      this.countVehicles(userId),
    ]);
    return this.meetsVerificationBar(profile, vehicleCount);
  }

  async ensureVerificationRecord(userId: string): Promise<boolean> {
    const [profile, vehicleCount] = await Promise.all([
      this.profileRepository.findOne({ where: { userId } }),
      this.countVehicles(userId),
    ]);

    if (!this.meetsVerificationBar(profile, vehicleCount)) {
      // A user who drops below the bar (last vehicle deleted, image removed)
      // must not keep a verified record or an active status.
      const existing = await this.verifyProfileRepository.findOne({ where: { userId } });
      if (existing?.verified) {
        await this.verifyProfileRepository.update(existing.id, { verified: false });
        await this.userRepository.update(userId, { userStatus: UserStatus.PENDING });
      }
      return false;
    }

    await this.verifyProfileRepository.upsert(
      { userId, userProfileId: profile!.id, verified: true },
      { conflictPaths: ['userId'] },
    );
    await this.userRepository.update(userId, { userStatus: UserStatus.ACTIVE });
    return true;
  }

  async uploadProfileImage(
    userId: string,
    fileBuffer: Buffer,
    contentType: string,
    originalName: string,
  ): Promise<string> {
    const minioClient = getMinioClient();
    const existingProfile = await this.profileRepository.findOne({ where: { userId } });

    if (existingProfile?.profileImage) {
      const parsed = minioClient.parseObjectKey(existingProfile.profileImage);
      if (parsed) {
        try {
          await minioClient.deleteProfileImage(parsed.key);
        } catch {
          console.error(
            `[UserService] Failed to delete old profile image for user ${userId}:`,
            parsed.key,
          );
        }
      }
    }

    const uploadResult = await minioClient.uploadProfileImage(
      userId,
      fileBuffer,
      contentType,
      originalName,
    );
    return uploadResult.url;
  }

  async deleteProfileImage(userId: string): Promise<void> {
    const minioClient = getMinioClient();
    const existingProfile = await this.profileRepository.findOne({ where: { userId } });

    if (existingProfile?.profileImage) {
      const parsed = minioClient.parseObjectKey(existingProfile.profileImage);
      if (parsed) {
        try {
          await minioClient.deleteProfileImage(parsed.key);
        } catch {
          console.error(
            `[UserService] Failed to delete profile image for user ${userId}:`,
            parsed.key,
          );
        }
      }

      existingProfile.profileImage = undefined as unknown as string;
      await this.profileRepository.save(existingProfile);
    }
  }
}
