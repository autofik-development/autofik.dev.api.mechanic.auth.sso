import { Repository } from 'typeorm';
import { AppDataSource } from '../config';
import { MechanicLocation } from '../entities';

export type MechanicLocationUpdate = {
  latitude: number;
  longitude: number;
  address?: string;
};

export class MechanicLocationService {
  private locationRepository: Repository<MechanicLocation>;

  constructor() {
    this.locationRepository = AppDataSource.getRepository(MechanicLocation);
  }

  async getLocation(mechanicId: string): Promise<MechanicLocation | null> {
    return await this.locationRepository.findOne({ where: { mechanicId } });
  }

  async updateLocation(
    mechanicId: string,
    { latitude, longitude, address }: MechanicLocationUpdate,
  ): Promise<MechanicLocation> {
    const location = {
      type: 'Point' as const,
      coordinates: [longitude, latitude] as [number, number],
    };
    const existing = await this.locationRepository.findOne({ where: { mechanicId } });

    if (existing) {
      existing.location = location;
      if (address !== undefined) existing.address = address;
      return await this.locationRepository.save(existing);
    }

    const created = this.locationRepository.create({ mechanicId, location, address });
    return await this.locationRepository.save(created);
  }
}
