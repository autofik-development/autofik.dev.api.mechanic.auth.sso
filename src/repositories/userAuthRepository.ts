import { Repository } from 'typeorm';
import { AppDataSource } from '../config';
import { AuthIdentity } from '../entities';
import { AuthProvider } from '../enum';
export class UserAuthRepository {
  private repo: Repository<AuthIdentity>;

  constructor() {
    this.repo = AppDataSource.getRepository(AuthIdentity);
  }

  async findByProvider(provider: AuthProvider, providerUserId: string) {
    return await this.repo.findOne({
      where: { provider, providerUserId },
      relations: { user: true },
    });
  }

  async findByUserId(userId: string) {
    return await this.repo.find({ where: { userId } });
  }

  async create(mapping: Partial<AuthIdentity>) {
    const entity = this.repo.create(mapping);
    return await this.repo.save(entity);
  }

  async createOrUpdate(
    provider: AuthProvider,
    providerUserId: string,
    data: Partial<AuthIdentity>,
  ) {
    const existing = await this.findByProvider(provider, providerUserId);
    if (existing) {
      await this.repo.update(existing.id, { ...data });
      return await this.findByProvider(provider, providerUserId);
    }

    return await this.create({ provider, providerUserId, ...data });
  }

  async linkToUser(provider: AuthProvider, providerUserId: string, userId: string) {
    return await this.createOrUpdate(provider, providerUserId, { userId });
  }
}
