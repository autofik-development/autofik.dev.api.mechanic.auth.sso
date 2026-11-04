import { beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({
  mockRepo: {
    findOne: vi.fn(async (): Promise<any> => null),
    create: vi.fn((x: unknown) => x),
    save: vi.fn(async (x: unknown) => ({ id: 'device-1', ...(x as Record<string, unknown>) })),
  },
}));

vi.mock('../../src/config', () => ({
  AppDataSource: { getRepository: vi.fn(() => hoisted.mockRepo) },
}));

import { MechanicDeviceService } from '../../src/services/mechanicDeviceService';
import { DeviceStatus } from '../../src/enum';

const MECHANIC_ID = 'mechanic-abc';
const CLIENT_DEVICE_ID = 'device-client-1';

describe('MechanicDeviceService', () => {
  let service: MechanicDeviceService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new MechanicDeviceService();
  });

  describe('findOrCreate', () => {
    it('creates a new device with full info when none exists', async () => {
      hoisted.mockRepo.findOne.mockResolvedValue(null);
      hoisted.mockRepo.save.mockResolvedValue({
        id: 'device-new',
        mechanicId: MECHANIC_ID,
        clientDeviceId: CLIENT_DEVICE_ID,
        mechanicAgent: 'ua-string',
        lastIp: '1.2.3.4',
        status: DeviceStatus.ACTIVE,
      });

      const result = await service.findOrCreate(MECHANIC_ID, CLIENT_DEVICE_ID, {
        userAgent: 'ua-string',
        ip: '1.2.3.4',
      });

      expect(hoisted.mockRepo.findOne).toHaveBeenCalledWith({
        where: { mechanicId: MECHANIC_ID, clientDeviceId: CLIENT_DEVICE_ID },
      });
      expect(hoisted.mockRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          mechanicId: MECHANIC_ID,
          clientDeviceId: CLIENT_DEVICE_ID,
          mechanicAgent: 'ua-string',
          lastIp: '1.2.3.4',
          status: DeviceStatus.ACTIVE,
        }),
      );
      expect(hoisted.mockRepo.save).toHaveBeenCalled();
      expect(result.id).toBe('device-new');
    });

    it('creates a new device with no info supplied', async () => {
      hoisted.mockRepo.findOne.mockResolvedValue(null);
      hoisted.mockRepo.save.mockResolvedValue({ id: 'device-bare' });

      await service.findOrCreate(MECHANIC_ID, CLIENT_DEVICE_ID);

      expect(hoisted.mockRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          mechanicId: MECHANIC_ID,
          clientDeviceId: CLIENT_DEVICE_ID,
          mechanicAgent: undefined,
          lastIp: undefined,
        }),
      );
    });

    it('reactivates and updates an existing device with new userAgent/ip', async () => {
      const existing: any = {
        id: 'device-existing',
        mechanicId: MECHANIC_ID,
        clientDeviceId: CLIENT_DEVICE_ID,
        status: 'inactive',
        mechanicAgent: 'old-ua',
        lastIp: 'old-ip',
      };
      hoisted.mockRepo.findOne.mockResolvedValue(existing);
      hoisted.mockRepo.save.mockImplementation(async (x: any) => x);

      const result = await service.findOrCreate(MECHANIC_ID, CLIENT_DEVICE_ID, {
        userAgent: 'new-ua',
        ip: 'new-ip',
      });

      expect(result.status).toBe(DeviceStatus.ACTIVE);
      expect(result.mechanicAgent).toBe('new-ua');
      expect(result.lastIp).toBe('new-ip');
      expect(result.lastSeenAt).toBeInstanceOf(Date);
      expect(hoisted.mockRepo.create).not.toHaveBeenCalled();
    });

    it('reactivates an existing device without overwriting userAgent/ip when info is absent', async () => {
      const existing: any = {
        id: 'device-existing',
        mechanicId: MECHANIC_ID,
        clientDeviceId: CLIENT_DEVICE_ID,
        status: 'inactive',
        mechanicAgent: 'old-ua',
        lastIp: 'old-ip',
      };
      hoisted.mockRepo.findOne.mockResolvedValue(existing);
      hoisted.mockRepo.save.mockImplementation(async (x: any) => x);

      const result = await service.findOrCreate(MECHANIC_ID, CLIENT_DEVICE_ID);

      expect(result.status).toBe(DeviceStatus.ACTIVE);
      expect(result.mechanicAgent).toBe('old-ua');
      expect(result.lastIp).toBe('old-ip');
    });

    it('reactivates an existing device when info is present but userAgent/ip are empty', async () => {
      const existing: any = {
        id: 'device-existing',
        mechanicId: MECHANIC_ID,
        clientDeviceId: CLIENT_DEVICE_ID,
        status: 'inactive',
        mechanicAgent: 'old-ua',
        lastIp: 'old-ip',
      };
      hoisted.mockRepo.findOne.mockResolvedValue(existing);
      hoisted.mockRepo.save.mockImplementation(async (x: any) => x);

      const result = await service.findOrCreate(MECHANIC_ID, CLIENT_DEVICE_ID, {});

      expect(result.mechanicAgent).toBe('old-ua');
      expect(result.lastIp).toBe('old-ip');
    });
  });
});
