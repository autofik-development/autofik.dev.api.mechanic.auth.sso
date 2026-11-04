import { Repository } from 'typeorm';
import { AppDataSource } from '../config';
import { Device } from '../entities';
import { DeviceStatus } from '../enum';
import { DeviceInfo } from './types';

export class UserDeviceService {
  private repo: Repository<Device>;

  constructor() {
    this.repo = AppDataSource.getRepository(Device);
  }

  async findOrCreate(userId: string, clientDeviceId: string, info?: DeviceInfo): Promise<Device> {
    const existing = await this.repo.findOne({ where: { userId, clientDeviceId } });

    if (existing) {
      existing.status = DeviceStatus.ACTIVE;
      existing.lastSeen = new Date();
      if (info?.userAgent) existing.userAgent = info.userAgent;
      if (info?.ip) existing.lastIp = info.ip;
      return await this.repo.save(existing);
    }

    const device = this.repo.create({
      userId,
      clientDeviceId,
      userAgent: info?.userAgent,
      lastIp: info?.ip,
      status: DeviceStatus.ACTIVE,
      lastSeen: new Date(),
    });

    return await this.repo.save(device);
  }
}
