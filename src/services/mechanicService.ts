import crypto from 'crypto';
import { Repository } from 'typeorm';
import { AppDataSource } from '../config';
import { Mechanic, MechanicProfile, GarageProfile } from '../entities';
import { LoginType, Role, MechanicType } from '../enum';

export class MechanicService {
  private mechanicRepository: Repository<Mechanic>;
  private profileRepository: Repository<MechanicProfile>;

  constructor() {
    this.mechanicRepository = AppDataSource.getRepository(Mechanic);
    this.profileRepository = AppDataSource.getRepository(MechanicProfile);
  }

  async findByPhone(phoneNumber: string): Promise<Mechanic | null> {
    return await this.mechanicRepository.findOne({
      where: { phoneNumber },
      relations: { profile: true },
    });
  }

  async findById(id: string): Promise<Mechanic | null> {
    return await this.mechanicRepository.findOne({
      where: { id },
      relations: { profile: true },
    });
  }

  async createWithPhone(
    phoneNumber: string,
    loginType: LoginType,
    mechanicType: MechanicType = MechanicType.FREELANCE,
  ): Promise<Mechanic> {
    const mechanic = this.mechanicRepository.create({
      phoneNumber,
      loginType,
      role: Role.MECHANIC,
      referralCode: this.generateReferralCode(),
      mechanicType,
      mechanicId: await this.generateMechanicId(),
    });

    return await this.mechanicRepository.save(mechanic);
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
  // never duplicate an existing mechanic's mechanicId.
  private async generateMechanicId(): Promise<string> {
    let candidate: string;
    let exists: Mechanic | null;
    do {
      candidate = String(crypto.randomInt(0, 100000000)).padStart(8, '0');
      exists = await this.mechanicRepository.findOne({ where: { mechanicId: candidate } });
    } while (exists);
    return candidate;
  }

  async createFreelanceProfile(mechanicId: string): Promise<MechanicProfile> {
    const profile = this.profileRepository.create({
      mechanicId,
      mechanicProfileId: await this.generateMechanicProfileId(),
    });

    return await this.profileRepository.save(profile);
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

  async updateLoginType(id: string, loginType: LoginType): Promise<void> {
    await this.mechanicRepository.update(id, { loginType });
  }

  async updateAuthentikId(id: string, authentikUserId: string): Promise<void> {
    await this.mechanicRepository.update(id, { authentikUserId });
  }

  async updateLastLogin(id: string): Promise<void> {
    await this.mechanicRepository.update(id, { lastLoginAt: new Date() });
  }

  async updateServiceCode(id: string, serviceCode?: string): Promise<void> {
    if (!serviceCode) return;
    await this.mechanicRepository.update(id, { serviceCode });
  }

  async getProfile(mechanicId: string): Promise<MechanicProfile | null> {
    return await this.profileRepository.findOne({ where: { mechanicId } });
  }

  async findGarageByCode(garageCode: string): Promise<GarageProfile | null> {
    return await AppDataSource.getRepository(GarageProfile).findOne({
      where: { garageCode },
    });
  }

  async linkToGarage(mechanicId: string, garageId: string): Promise<void> {
    await this.mechanicRepository.update(mechanicId, { garageId });
  }
}
