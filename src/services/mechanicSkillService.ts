import { Repository } from 'typeorm';
import { AppDataSource } from '../config';
import { MechanicSkillService } from '../entities';

export type MechanicSkillServiceUpdate = Partial<
  Pick<MechanicSkillService, 'skillTag' | 'vehicleSpecializations' | 'serviceRadiusKm'>
>;

export class MechanicSkillServiceService {
  private skillServiceRepository: Repository<MechanicSkillService>;

  constructor() {
    this.skillServiceRepository = AppDataSource.getRepository(MechanicSkillService);
  }

  async findByMechanicId(mechanicId: string): Promise<MechanicSkillService | null> {
    return await this.skillServiceRepository.findOne({
      where: { mechanicId },
      relations: { mechanic: true },
    });
  }

  async getSkillService(mechanicId: string): Promise<MechanicSkillService | null> {
    return await this.skillServiceRepository.findOne({ where: { mechanicId } });
  }

  async updateSkillService(
    mechanicId: string,
    updates: MechanicSkillServiceUpdate,
  ): Promise<MechanicSkillService> {
    const existing = await this.skillServiceRepository.findOne({ where: { mechanicId } });

    if (existing) {
      Object.assign(existing, updates);
      return await this.skillServiceRepository.save(existing);
    }

    const created = this.skillServiceRepository.create({ mechanicId, ...updates });
    return await this.skillServiceRepository.save(created);
  }
}
