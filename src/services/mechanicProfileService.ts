import crypto from 'crypto';
import { Repository } from 'typeorm';
import { AppDataSource, getMinioClient } from '../config';
import {
  Mechanic,
  MechanicProfile,
  MechanicVerifyProfile,
  MechanicSkillService,
  MechanicKyc,
} from '../entities';
import { KycStatus } from '../enum';
import { MechanicSessionServiceUtiles } from './mechanicSessionService';

export type MechanicProfileUpdate = Partial<
  Pick<MechanicProfile, 'fullName' | 'email' | 'profileImage' | 'dob'>
>;

export class MechanicProfileService {
  private mechanicRepository: Repository<Mechanic>;
  private profileRepository: Repository<MechanicProfile>;
  private verifyProfileRepository: Repository<MechanicVerifyProfile>;
  private skillServiceRepository: Repository<MechanicSkillService>;
  private kycRepository: Repository<MechanicKyc>;
  private sessionService: MechanicSessionServiceUtiles;

  constructor() {
    this.mechanicRepository = AppDataSource.getRepository(Mechanic);
    this.profileRepository = AppDataSource.getRepository(MechanicProfile);
    this.verifyProfileRepository = AppDataSource.getRepository(MechanicVerifyProfile);
    this.skillServiceRepository = AppDataSource.getRepository(MechanicSkillService);
    this.kycRepository = AppDataSource.getRepository(MechanicKyc);
    this.sessionService = new MechanicSessionServiceUtiles();
  }

  async findById(id: string): Promise<Mechanic | null> {
    return await this.mechanicRepository.findOne({
      where: { id },
      relations: { profile: true },
    });
  }

  // Admin/gateway triage list — profile, kyc status and the overall verified
  // flag together, so a caller can tell at a glance whether a mechanic is
  // ready for review/approval without a second round trip per mechanic.
  async listAll(): Promise<Mechanic[]> {
    return await this.mechanicRepository.find({
      relations: { profile: true, kyc: true, verifyProfiles: true },
      order: { createdAt: 'DESC' },
    });
  }

  async getProfile(mechanicId: string): Promise<MechanicProfile | null> {
    return await this.profileRepository.findOne({ where: { mechanicId } });
  }

  async setOnlineStatus(
    mechanicId: string,
    onlineStatus: 'online' | 'offline',
  ): Promise<'online' | 'offline'> {
    await this.mechanicRepository.update({ id: mechanicId }, { status: onlineStatus });
    return onlineStatus;
  }

  async updateProfile(
    mechanicId: string,
    updates: MechanicProfileUpdate,
  ): Promise<MechanicProfile> {
    const existing = await this.profileRepository.findOne({ where: { mechanicId } });

    if (existing) {
      Object.assign(existing, updates);
      return await this.profileRepository.save(existing);
    }

    const created = this.profileRepository.create({
      mechanicId,
      mechanicProfileId: await this.generateMechanicProfileId(),
      ...updates,
    });
    return await this.profileRepository.save(created);
  }

  // Random 8-digit public identifier. Regenerates on collision so it can
  // never duplicate an existing profile's mechanicProfileId.
  private async generateMechanicProfileId(): Promise<string> {
    let candidate: string;
    let exists: MechanicProfile | null;
    do {
      candidate = String(crypto.randomInt(0, 100000000)).padStart(8, '0');
      exists = await this.profileRepository.findOne({ where: { mechanicProfileId: candidate } });
    } while (exists);
    return candidate;
  }

  async uploadProfileImage(
    mechanicId: string,
    fileBuffer: Buffer,
    contentType: string,
    originalName: string,
  ): Promise<string> {
    const minioClient = getMinioClient();
    const existingProfile = await this.profileRepository.findOne({ where: { mechanicId } });

    if (existingProfile?.profileImage) {
      const parsed = minioClient.parseObjectKey(existingProfile.profileImage);
      if (parsed) {
        try {
          await minioClient.deleteProfileImage(parsed.key);
        } catch {
          console.error(
            `[MechanicProfileService] Failed to delete old profile image for mechanic ${mechanicId}:`,
            parsed.key,
          );
        }
      }
    }

    const uploadResult = await minioClient.uploadProfileImage(
      mechanicId,
      fileBuffer,
      contentType,
      originalName,
    );
    return uploadResult.url;
  }

  private meetsProfileBar(profile: MechanicProfile | null): boolean {
    return Boolean(profile?.id && profile.fullName && profile.profileImage);
  }

  private async getVerificationRequirements(profile: MechanicProfile | null) {
    if (!this.meetsProfileBar(profile)) {
      return { hasSkillService: false, hasKyc: false, kycStatus: undefined };
    }

    const [skillService, kyc] = await Promise.all([
      this.skillServiceRepository.findOne({ where: { mechanicId: profile!.mechanicId } }),
      this.kycRepository.findOne({ where: { mechanicId: profile!.mechanicId } }),
    ]);

    return {
      hasSkillService: Boolean(
        skillService?.id &&
        Array.isArray(skillService.skillTag) &&
        skillService.skillTag.length > 0,
      ),
      hasKyc: Boolean(kyc?.id && (kyc.selfiePath || kyc.workVideoPath || kyc.nationalIdPath)),
      kycStatus: kyc?.status,
    };
  }

  private async meetsVerificationBar(profile: MechanicProfile | null): Promise<boolean> {
    const { hasSkillService, hasKyc } = await this.getVerificationRequirements(profile);
    return hasSkillService && hasKyc;
  }

  // Profile step only (no skill-service/verify-document requirement) — used
  // to decide whether a returning mechanic should be sent back to profile
  // setup ('register') or is past it and just owes skill-service and
  // verify-document ('resume_onboarding').
  async isProfileCompleted(mechanicId: string): Promise<boolean> {
    const profile = await this.profileRepository.findOne({ where: { mechanicId } });
    return this.meetsProfileBar(profile);
  }

  async isSkillServiceCompleted(mechanicId: string): Promise<boolean> {
    const profile = await this.profileRepository.findOne({ where: { mechanicId } });
    const { hasSkillService } = await this.getVerificationRequirements(profile);
    return hasSkillService;
  }

  async isVerificationReady(mechanicId: string): Promise<boolean> {
    const profile = await this.profileRepository.findOne({ where: { mechanicId } });
    const { hasSkillService, hasKyc, kycStatus } = await this.getVerificationRequirements(profile);
    return hasSkillService && hasKyc && kycStatus === KycStatus.APPROVED;
  }

  async getKycReviewState(mechanicId: string): Promise<KycStatus | null> {
    const kyc = await this.kycRepository.findOne({ where: { mechanicId } });
    const hasUploadedDocument = Boolean(
      kyc?.selfiePath || kyc?.workVideoPath || kyc?.nationalIdPath,
    );
    return hasUploadedDocument ? (kyc?.status ?? null) : null;
  }

  async ensureVerificationRecord(mechanicId: string): Promise<boolean> {
    const profile = await this.profileRepository.findOne({ where: { mechanicId } });

    if (!(await this.meetsVerificationBar(profile))) {
      const existing = await this.verifyProfileRepository.findOne({ where: { mechanicId } });
      if (existing?.verified) {
        await this.verifyProfileRepository.update(existing.id, { verified: false });
      }
      return false;
    }

    const kyc = await this.kycRepository.findOne({ where: { mechanicId } });
    const isKycApproved = kyc?.status === KycStatus.APPROVED;

    const existing = await this.verifyProfileRepository.findOne({ where: { mechanicId } });
    if (existing) {
      await this.verifyProfileRepository.update(existing.id, { verified: isKycApproved });
    } else {
      await this.verifyProfileRepository.save(
        this.verifyProfileRepository.create({
          mechanicId,
          mechanicProfileId: profile!.id,
          verified: isKycApproved,
        }),
      );
    }

    if (isKycApproved) {
      await this.sessionService.setProfileVerifiedForAllActive(mechanicId);
    }

    return isKycApproved;
  }
}
