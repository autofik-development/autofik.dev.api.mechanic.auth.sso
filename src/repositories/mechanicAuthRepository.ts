import { Repository } from 'typeorm';
import { AppDataSource } from '../config';
import { MechanicAuthIdentity } from '../entities';
import { AuthProvider } from '../enum';

export class MechanicAuthRepository {
  private repo: Repository<MechanicAuthIdentity>;

  constructor() {
    this.repo = AppDataSource.getRepository(MechanicAuthIdentity);
  }

  async findByProvider(provider: AuthProvider, providerUserId: string) {
    return await this.repo.findOne({
      where: { provider, providerUserId },
      relations: { mechanic: true },
    });
  }

  async findByMechanicId(mechanicId: string) {
    return await this.repo.find({ where: { mechanicId } });
  }

  async create(mapping: Partial<MechanicAuthIdentity>) {
    const entity = this.repo.create(mapping);
    return await this.repo.save(entity);
  }

  async createOrUpdate(
    provider: AuthProvider,
    providerUserId: string,
    data: Partial<MechanicAuthIdentity>,
  ) {
    const existing = await this.findByProvider(provider, providerUserId);
    if (existing) {
      await this.repo.update(existing.id, { ...data });
      return await this.findByProvider(provider, providerUserId);
    }

    return await this.create({ provider, providerUserId, ...data });
  }

  async linkToMechanic(provider: AuthProvider, providerUserId: string, mechanicId: string) {
    return await this.createOrUpdate(provider, providerUserId, { mechanicId });
  }
}
