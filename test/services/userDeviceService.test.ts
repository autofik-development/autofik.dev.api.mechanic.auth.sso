import { beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({
  mockRepo: {
    findOne: vi.fn(async (): Promise<unknown> => null),
    create: vi.fn((x: unknown) => x),
    save: vi.fn(async (x: unknown) => x),
  },
}));

vi.mock('../../src/config', () => ({
  AppDataSource: { getRepository: vi.fn(() => hoisted.mockRepo) },
}));

import { DeviceStatus } from '../../src/enum';
import { UserDeviceService } from '../../src/services/userDeviceService';

const USER_ID = 'user-abc';
const CLIENT_DEVICE_ID = 'device-abc';

describe('UserDeviceService', () => {
  let service: UserDeviceService;

  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.mockRepo.create.mockImplementation((x: unknown) => x);
    hoisted.mockRepo.save.mockImplementation(async (x: unknown) => x);
    service = new UserDeviceService();
  });

  describe('findOrCreate — existing device', () => {
    it('reactivates the device, refreshes lastSeen, and updates both userAgent and lastIp when supplied', async () => {
      const existing = {
        id: 'device-1',
        userId: USER_ID,
        clientDeviceId: CLIENT_DEVICE_ID,
        status: DeviceStatus.REVOKED,
        userAgent: 'old-agent',
        lastIp: '1.1.1.1',
      };
      hoisted.mockRepo.findOne.mockResolvedValue(existing);

      const result = await service.findOrCreate(USER_ID, CLIENT_DEVICE_ID, {
        userAgent: 'new-agent',
        ip: '2.2.2.2',
      });

      expect(hoisted.mockRepo.findOne).toHaveBeenCalledWith({
        where: { userId: USER_ID, clientDeviceId: CLIENT_DEVICE_ID },
      });
      expect(existing.status).toBe(DeviceStatus.ACTIVE);
      expect(existing.userAgent).toBe('new-agent');
      expect(existing.lastIp).toBe('2.2.2.2');
      expect(hoisted.mockRepo.save).toHaveBeenCalledWith(existing);
      expect(hoisted.mockRepo.create).not.toHaveBeenCalled();
      expect(result).toBe(existing);
    });

    it('leaves userAgent and lastIp untouched when no info is supplied', async () => {
      const existing = {
        id: 'device-1',
        userId: USER_ID,
        clientDeviceId: CLIENT_DEVICE_ID,
        status: DeviceStatus.REVOKED,
        userAgent: 'old-agent',
        lastIp: '1.1.1.1',
      };
      hoisted.mockRepo.findOne.mockResolvedValue(existing);

      await service.findOrCreate(USER_ID, CLIENT_DEVICE_ID);

      expect(existing.status).toBe(DeviceStatus.ACTIVE);
      expect(existing.userAgent).toBe('old-agent');
      expect(existing.lastIp).toBe('1.1.1.1');
    });

    it('updates only userAgent when ip is not supplied', async () => {
      const existing = {
        id: 'device-1',
        userId: USER_ID,
        clientDeviceId: CLIENT_DEVICE_ID,
        status: DeviceStatus.REVOKED,
        userAgent: 'old-agent',
        lastIp: '1.1.1.1',
      };
      hoisted.mockRepo.findOne.mockResolvedValue(existing);

      await service.findOrCreate(USER_ID, CLIENT_DEVICE_ID, { userAgent: 'new-agent' });

      expect(existing.userAgent).toBe('new-agent');
      expect(existing.lastIp).toBe('1.1.1.1');
    });

    it('updates only lastIp when userAgent is not supplied', async () => {
      const existing = {
        id: 'device-1',
        userId: USER_ID,
        clientDeviceId: CLIENT_DEVICE_ID,
        status: DeviceStatus.REVOKED,
        userAgent: 'old-agent',
        lastIp: '1.1.1.1',
      };
      hoisted.mockRepo.findOne.mockResolvedValue(existing);

      await service.findOrCreate(USER_ID, CLIENT_DEVICE_ID, { ip: '2.2.2.2' });

      expect(existing.userAgent).toBe('old-agent');
      expect(existing.lastIp).toBe('2.2.2.2');
    });

    it('bumps lastSeen to a new Date on every reactivation', async () => {
      const existing = {
        id: 'device-1',
        userId: USER_ID,
        clientDeviceId: CLIENT_DEVICE_ID,
        status: DeviceStatus.ACTIVE,
        lastSeen: new Date('2020-01-01T00:00:00.000Z'),
      };
      hoisted.mockRepo.findOne.mockResolvedValue(existing);

      const before = Date.now();
      await service.findOrCreate(USER_ID, CLIENT_DEVICE_ID);

      expect(existing.lastSeen.getTime()).toBeGreaterThanOrEqual(before);
    });
  });

  describe('findOrCreate — no existing device', () => {
    it('creates and saves a new active device with the provided info', async () => {
      hoisted.mockRepo.findOne.mockResolvedValue(null);
      hoisted.mockRepo.save.mockResolvedValue({
        id: 'new-device',
        userId: USER_ID,
        clientDeviceId: CLIENT_DEVICE_ID,
        status: DeviceStatus.ACTIVE,
      });

      const result = await service.findOrCreate(USER_ID, CLIENT_DEVICE_ID, {
        userAgent: 'agent-x',
        ip: '3.3.3.3',
      });

      expect(hoisted.mockRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: USER_ID,
          clientDeviceId: CLIENT_DEVICE_ID,
          userAgent: 'agent-x',
          lastIp: '3.3.3.3',
          status: DeviceStatus.ACTIVE,
          lastSeen: expect.any(Date),
        }),
      );
      expect(hoisted.mockRepo.save).toHaveBeenCalled();
      expect(result.id).toBe('new-device');
    });

    it('creates a new device with undefined userAgent/lastIp when no info is supplied', async () => {
      hoisted.mockRepo.findOne.mockResolvedValue(null);

      await service.findOrCreate(USER_ID, CLIENT_DEVICE_ID);

      expect(hoisted.mockRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: USER_ID,
          clientDeviceId: CLIENT_DEVICE_ID,
          userAgent: undefined,
          lastIp: undefined,
          status: DeviceStatus.ACTIVE,
        }),
      );
    });
  });
});
