import { Repository } from 'typeorm';
import { AppDataSource } from '../config';
import { MechanicDevice } from '../entities';
import { DeviceStatus } from '../enum';
import { DeviceInfo } from './types';

export class MechanicDeviceService {
  private repo: Repository<MechanicDevice>;

  constructor() {
    this.repo = AppDataSource.getRepository(MechanicDevice);
  }

  async findOrCreate(
    mechanicId: string,
    clientDeviceId: string,
    info?: DeviceInfo,
  ): Promise<MechanicDevice> {
    const existing = await this.repo.findOne({ where: { mechanicId, clientDeviceId } });

    if (existing) {
      existing.status = DeviceStatus.ACTIVE;
      existing.lastSeenAt = new Date();
      if (info?.userAgent) existing.mechanicAgent = info.userAgent;
      if (info?.ip) existing.lastIp = info.ip;
      return await this.repo.save(existing);
    }

    const device = this.repo.create({
      mechanicId,
      clientDeviceId,
      mechanicAgent: info?.userAgent,
      lastIp: info?.ip,
      status: DeviceStatus.ACTIVE,
      lastSeenAt: new Date(),
    });

    return await this.repo.save(device);
  }
}
