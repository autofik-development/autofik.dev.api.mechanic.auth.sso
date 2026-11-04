import { beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({
  mockRepo: {
    find: vi.fn(async (): Promise<unknown[]> => []),
    findOne: vi.fn(async (): Promise<unknown> => null),
    create: vi.fn((x: unknown) => x),
    save: vi.fn(async (x: unknown) => ({ id: 'vehicle-1', ...(x as Record<string, unknown>) })),
    update: vi.fn(async () => undefined),
    delete: vi.fn(async () => undefined),
  },
  mockMinioClient: {
    parseObjectKey: vi.fn(),
    deleteVehicleImage: vi.fn(async () => undefined),
    uploadVehicleImage: vi.fn(async () => ({ url: 'https://minio.example/new-vehicle-image.jpg' })),
  },
}));

vi.mock('../../src/config', () => ({
  AppDataSource: { getRepository: vi.fn(() => hoisted.mockRepo) },
  getMinioClient: () => hoisted.mockMinioClient,
}));

import { UserVehicleService } from '../../src/services/userVehicleService';

const USER_ID = 'user-abc';
const OTHER_USER_ID = 'user-xyz';
const VEHICLE_ID = 'vehicle-1';

const mockVehicle = {
  id: VEHICLE_ID,
  userId: USER_ID,
  carBrand: 'Toyota',
  carModel: 'Camry',
  carModelYear: '2022',
  fuelType: 'petrol' as const,
  createdAt: new Date(),
  updatedAt: new Date(),
};

describe('UserVehicleService', () => {
  let service: UserVehicleService;

  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.mockMinioClient.uploadVehicleImage.mockResolvedValue({
      url: 'https://minio.example/new-vehicle-image.jpg',
    });
    service = new UserVehicleService();
  });

  describe('listVehicles', () => {
    it('returns all vehicles for the authenticated user', async () => {
      hoisted.mockRepo.find.mockResolvedValue([mockVehicle]);

      const result = await service.listVehicles(USER_ID);

      expect(result).toHaveLength(1);
      expect(result[0].id).toBe(VEHICLE_ID);
      expect(hoisted.mockRepo.find).toHaveBeenCalledWith({
        where: { userId: USER_ID },
        order: { createdAt: 'DESC' },
      });
    });

    it('returns an empty array when the user has no vehicles', async () => {
      hoisted.mockRepo.find.mockResolvedValue([]);

      const result = await service.listVehicles(USER_ID);

      expect(result).toEqual([]);
    });
  });

  describe('getVehicle', () => {
    it('returns the vehicle when it exists and belongs to the user', async () => {
      hoisted.mockRepo.findOne.mockResolvedValue(mockVehicle);

      const result = await service.getVehicle(VEHICLE_ID, USER_ID);

      expect(result.id).toBe(VEHICLE_ID);
      expect(result.userId).toBe(USER_ID);
    });

    it('throws VEHICLE_NOT_FOUND (404) when the vehicle does not exist', async () => {
      hoisted.mockRepo.findOne.mockResolvedValue(null);

      await expect(service.getVehicle('no-such-id', USER_ID)).rejects.toMatchObject({
        code: 'VEHICLE_NOT_FOUND',
        statusCode: 404,
      });
    });

    it('throws VEHICLE_FORBIDDEN (403) when the vehicle belongs to a different user', async () => {
      hoisted.mockRepo.findOne.mockResolvedValue({ ...mockVehicle, userId: OTHER_USER_ID });

      await expect(service.getVehicle(VEHICLE_ID, USER_ID)).rejects.toMatchObject({
        code: 'VEHICLE_FORBIDDEN',
        statusCode: 403,
      });
    });
  });

  describe('createVehicle', () => {
    it('creates a vehicle with the correct userId and all provided fields', async () => {
      hoisted.mockRepo.save.mockResolvedValue({
        id: 'new-vehicle',
        userId: USER_ID,
        carBrand: 'Honda',
        fuelType: 'hybrid',
      });

      const result = await service.createVehicle(USER_ID, {
        carBrand: 'Honda',
        carModel: 'Accord',
        carModelYear: '2023',
        fuelType: 'hybrid' as any,
      });

      expect(hoisted.mockRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ userId: USER_ID, carBrand: 'Honda', fuelType: 'hybrid' }),
      );
      expect(hoisted.mockRepo.save).toHaveBeenCalled();
      expect(result.userId).toBe(USER_ID);
    });

    it('creates a vehicle with no optional fields', async () => {
      hoisted.mockRepo.save.mockResolvedValue({ id: 'bare-vehicle', userId: USER_ID });

      await service.createVehicle(USER_ID, {});

      expect(hoisted.mockRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ userId: USER_ID }),
      );
    });
  });

  describe('updateVehicle', () => {
    it('updates the vehicle and returns the refreshed record', async () => {
      const updated = { ...mockVehicle, carModelYear: '2024' };
      hoisted.mockRepo.findOne
        .mockResolvedValueOnce(mockVehicle)
        .mockResolvedValueOnce(updated);

      const result = await service.updateVehicle(VEHICLE_ID, USER_ID, {
        carModelYear: '2024',
      });

      expect(hoisted.mockRepo.update).toHaveBeenCalledWith(VEHICLE_ID, { carModelYear: '2024' });
      expect(result.carModelYear).toBe('2024');
    });

    it('throws VEHICLE_NOT_FOUND when updating a non-existent vehicle', async () => {
      hoisted.mockRepo.findOne.mockResolvedValue(null);

      await expect(
        service.updateVehicle('ghost-id', USER_ID, { carBrand: 'Ford' }),
      ).rejects.toMatchObject({ code: 'VEHICLE_NOT_FOUND', statusCode: 404 });

      expect(hoisted.mockRepo.update).not.toHaveBeenCalled();
    });

    it("throws VEHICLE_FORBIDDEN when updating another user's vehicle", async () => {
      hoisted.mockRepo.findOne.mockResolvedValue({ ...mockVehicle, userId: OTHER_USER_ID });

      await expect(
        service.updateVehicle(VEHICLE_ID, USER_ID, { carBrand: 'Ford' }),
      ).rejects.toMatchObject({ code: 'VEHICLE_FORBIDDEN', statusCode: 403 });

      expect(hoisted.mockRepo.update).not.toHaveBeenCalled();
    });
  });

  describe('deleteVehicle', () => {
    it('deletes the vehicle when it exists and belongs to the user', async () => {
      hoisted.mockRepo.findOne.mockResolvedValue(mockVehicle);

      await service.deleteVehicle(VEHICLE_ID, USER_ID);

      expect(hoisted.mockRepo.delete).toHaveBeenCalledWith(VEHICLE_ID);
    });

    it('throws VEHICLE_NOT_FOUND when deleting a non-existent vehicle', async () => {
      hoisted.mockRepo.findOne.mockResolvedValue(null);

      await expect(service.deleteVehicle('ghost-id', USER_ID)).rejects.toMatchObject({
        code: 'VEHICLE_NOT_FOUND',
        statusCode: 404,
      });

      expect(hoisted.mockRepo.delete).not.toHaveBeenCalled();
    });

    it("throws VEHICLE_FORBIDDEN when deleting another user's vehicle", async () => {
      hoisted.mockRepo.findOne.mockResolvedValue({ ...mockVehicle, userId: OTHER_USER_ID });

      await expect(service.deleteVehicle(VEHICLE_ID, USER_ID)).rejects.toMatchObject({
        code: 'VEHICLE_FORBIDDEN',
        statusCode: 403,
      });

      expect(hoisted.mockRepo.delete).not.toHaveBeenCalled();
    });
  });

  describe('uploadNewVehicleImage', () => {
    it('uploads via minio and returns the resulting URL', async () => {
      const buffer = Buffer.from('fake-image');

      const url = await service.uploadNewVehicleImage(USER_ID, buffer, 'image/png', 'a.png');

      expect(hoisted.mockMinioClient.uploadVehicleImage).toHaveBeenCalledWith(
        USER_ID,
        buffer,
        'image/png',
        'a.png',
      );
      expect(url).toBe('https://minio.example/new-vehicle-image.jpg');
    });
  });

  describe('replaceVehicleImage', () => {
    it('deletes the previous image and uploads the replacement', async () => {
      hoisted.mockRepo.findOne.mockResolvedValue({ ...mockVehicle, image: 'https://old/img.jpg' });
      hoisted.mockMinioClient.parseObjectKey.mockReturnValue({ key: 'vehicles/old.jpg' });
      const buffer = Buffer.from('fake-image');

      const url = await service.replaceVehicleImage(
        VEHICLE_ID,
        USER_ID,
        buffer,
        'image/png',
        'b.png',
      );

      expect(hoisted.mockMinioClient.deleteVehicleImage).toHaveBeenCalledWith('vehicles/old.jpg');
      expect(hoisted.mockMinioClient.uploadVehicleImage).toHaveBeenCalledWith(
        USER_ID,
        buffer,
        'image/png',
        'b.png',
      );
      expect(url).toBe('https://minio.example/new-vehicle-image.jpg');
    });

    it('uploads without attempting a delete when there is no previous image', async () => {
      hoisted.mockRepo.findOne.mockResolvedValue({ ...mockVehicle, image: undefined });
      const buffer = Buffer.from('fake-image');

      await service.replaceVehicleImage(VEHICLE_ID, USER_ID, buffer, 'image/png', 'b.png');

      expect(hoisted.mockMinioClient.deleteVehicleImage).not.toHaveBeenCalled();
      expect(hoisted.mockMinioClient.uploadVehicleImage).toHaveBeenCalled();
    });

    it('continues uploading even when deleting the old image fails', async () => {
      hoisted.mockRepo.findOne.mockResolvedValue({ ...mockVehicle, image: 'https://old/img.jpg' });
      hoisted.mockMinioClient.parseObjectKey.mockReturnValue({ key: 'vehicles/old.jpg' });
      hoisted.mockMinioClient.deleteVehicleImage.mockRejectedValueOnce(new Error('delete failed'));
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const buffer = Buffer.from('fake-image');

      const url = await service.replaceVehicleImage(
        VEHICLE_ID,
        USER_ID,
        buffer,
        'image/png',
        'b.png',
      );

      expect(url).toBe('https://minio.example/new-vehicle-image.jpg');
      errSpy.mockRestore();
    });

    it('throws VEHICLE_NOT_FOUND when replacing the image of a non-existent vehicle', async () => {
      hoisted.mockRepo.findOne.mockResolvedValue(null);
      const buffer = Buffer.from('fake-image');

      await expect(
        service.replaceVehicleImage('ghost-id', USER_ID, buffer, 'image/png', 'b.png'),
      ).rejects.toMatchObject({ code: 'VEHICLE_NOT_FOUND', statusCode: 404 });
      expect(hoisted.mockMinioClient.uploadVehicleImage).not.toHaveBeenCalled();
    });

    it("throws VEHICLE_FORBIDDEN when replacing another user's vehicle image", async () => {
      hoisted.mockRepo.findOne.mockResolvedValue({ ...mockVehicle, userId: OTHER_USER_ID });
      const buffer = Buffer.from('fake-image');

      await expect(
        service.replaceVehicleImage(VEHICLE_ID, USER_ID, buffer, 'image/png', 'b.png'),
      ).rejects.toMatchObject({ code: 'VEHICLE_FORBIDDEN', statusCode: 403 });
      expect(hoisted.mockMinioClient.uploadVehicleImage).not.toHaveBeenCalled();
    });
  });
});
