import { Repository } from 'typeorm';
import { AppDataSource } from '../config';
import { Vehicle } from '../entities';

export class UserVehicleRepository {
  private repo: Repository<Vehicle>;

  constructor() {
    this.repo = AppDataSource.getRepository(Vehicle);
  }

  async findByUserId(userId: string): Promise<Vehicle[]> {
    return await this.repo.find({ where: { userId }, order: { createdAt: 'DESC' } });
  }

  async findById(id: string): Promise<Vehicle | null> {
    return await this.repo.findOne({ where: { id } });
  }

  async create(data: Partial<Vehicle>): Promise<Vehicle> {
    const entity = this.repo.create(data);
    return await this.repo.save(entity);
  }

  async update(id: string, data: Partial<Vehicle>): Promise<void> {
    await this.repo.update(id, data);
  }

  async delete(id: string): Promise<void> {
    await this.repo.delete(id);
  }
}
