import { beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({
  mechanicRepo: {
    findOne: vi.fn(async (): Promise<any> => null),
  },
  kycRepo: {
    findOne: vi.fn(async (): Promise<any> => null),
    create: vi.fn((x: unknown) => ({ ...(x as Record<string, unknown>) })),
    save: vi.fn(async (x: Record<string, unknown>) => ({ id: 'kyc-1', ...x })),
  },
  minioClient: {
    parseObjectKey: vi.fn((url: string) => {
      const match = url.match(/\/bucket\/(.+)$/);
      return match ? { key: match[1] } : null;
    }),
    deleteKycDocument: vi.fn(async () => undefined),
    uploadKycDocument: vi.fn(async () => ({
      key: 'kyc/selfie/mechanic-1/123.jpg',
      url: 'https://minio.local/bucket/kyc/selfie/mechanic-1/123.jpg',
      bucket: 'bucket',
      size: 10,
      contentType: 'image/jpeg',
    })),
  },
}));

vi.mock('../../src/config', () => ({
  AppDataSource: {
    getRepository: vi.fn((entity: { name: string }) => {
      switch (entity.name) {
        case 'Mechanic':
          return hoisted.mechanicRepo;
        case 'MechanicKyc':
          return hoisted.kycRepo;
        default:
          throw new Error(`Unexpected entity requested: ${entity.name}`);
      }
    }),
  },
  getMinioClient: vi.fn(() => hoisted.minioClient),
}));

import { MechanicVerifyDocumentService } from '../../src/services/mechanicVerifyDocumentService';
import { AuthError } from '../../src/utils';
import { KycStatus } from '../../src/enum';

describe('MechanicVerifyDocumentService', () => {
  let service: MechanicVerifyDocumentService;
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.mechanicRepo.findOne.mockResolvedValue(null);
    hoisted.kycRepo.findOne.mockResolvedValue(null);
    hoisted.kycRepo.create.mockImplementation((x: unknown) => ({
      ...(x as Record<string, unknown>),
    }));
    hoisted.kycRepo.save.mockImplementation(async (x: Record<string, unknown>) => ({
      id: 'kyc-1',
      ...x,
    }));
    hoisted.minioClient.parseObjectKey.mockImplementation((url: string) => {
      const match = url.match(/\/bucket\/(.+)$/);
      return match ? { key: match[1] } : null;
    });
    hoisted.minioClient.deleteKycDocument.mockResolvedValue(undefined);
    hoisted.minioClient.uploadKycDocument.mockResolvedValue({
      key: 'kyc/selfie/mechanic-1/123.jpg',
      url: 'https://minio.local/bucket/kyc/selfie/mechanic-1/123.jpg',
      bucket: 'bucket',
      size: 10,
      contentType: 'image/jpeg',
    });
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    service = new MechanicVerifyDocumentService();
  });

  describe('findById', () => {
    it('returns the mechanic with the kyc relation when found', async () => {
      const mechanic = { id: 'mechanic-1', kyc: { id: 'kyc-1' } };
      hoisted.mechanicRepo.findOne.mockResolvedValue(mechanic);

      const result = await service.findById('mechanic-1');

      expect(hoisted.mechanicRepo.findOne).toHaveBeenCalledWith({
        where: { id: 'mechanic-1' },
        relations: { kyc: true },
      });
      expect(result).toEqual(mechanic);
    });

    it('returns null when no mechanic matches the id', async () => {
      const result = await service.findById('missing-id');
      expect(result).toBeNull();
    });
  });

  describe('findByMechanicId', () => {
    it('resolves a mechanic by the public mechanicId', async () => {
      const mechanic = { id: 'mechanic-uuid-1', mechanicId: '87654321' };
      hoisted.mechanicRepo.findOne.mockResolvedValue(mechanic);

      const result = await service.findByMechanicId('87654321');

      expect(hoisted.mechanicRepo.findOne).toHaveBeenCalledWith({
        where: { mechanicId: '87654321' },
      });
      expect(result).toEqual(mechanic);
    });

    it('returns null when no mechanic has that public mechanicId', async () => {
      const result = await service.findByMechanicId('00000000');
      expect(result).toBeNull();
    });
  });

  describe('getKyc', () => {
    it('returns the kyc record for the mechanic', async () => {
      const kyc = { id: 'kyc-1', mechanicId: 'mechanic-1' };
      hoisted.kycRepo.findOne.mockResolvedValue(kyc);

      const result = await service.getKyc('mechanic-1');

      expect(hoisted.kycRepo.findOne).toHaveBeenCalledWith({ where: { mechanicId: 'mechanic-1' } });
      expect(result).toEqual(kyc);
    });

    it('returns null when the mechanic has no kyc record', async () => {
      const result = await service.getKyc('mechanic-1');
      expect(result).toBeNull();
    });
  });

  describe('updateVerifyDocument', () => {
    it('creates a new kyc record with the selfiePath when none exists', async () => {
      hoisted.kycRepo.findOne.mockResolvedValue(null);

      const result = await service.updateVerifyDocument(
        'mechanic-1',
        'selfie',
        '/bucket/kyc/selfie/mechanic-1/new.jpg',
      );

      expect(hoisted.kycRepo.create).toHaveBeenCalledWith({ mechanicId: 'mechanic-1' });
      expect(hoisted.kycRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          mechanicId: 'mechanic-1',
          selfiePath: '/bucket/kyc/selfie/mechanic-1/new.jpg',
        }),
      );
      expect(result.selfiePath).toBe('/bucket/kyc/selfie/mechanic-1/new.jpg');
    });

    it('creates a new kyc record with the workVideoPath when none exists', async () => {
      hoisted.kycRepo.findOne.mockResolvedValue(null);

      await service.updateVerifyDocument(
        'mechanic-1',
        'work-video',
        '/bucket/kyc/work-video/mechanic-1/new.mp4',
      );

      expect(hoisted.kycRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ workVideoPath: '/bucket/kyc/work-video/mechanic-1/new.mp4' }),
      );
    });

    it('creates a new kyc record with the nationalIdPath when none exists', async () => {
      hoisted.kycRepo.findOne.mockResolvedValue(null);

      await service.updateVerifyDocument(
        'mechanic-1',
        'national-id',
        '/bucket/kyc/national-id/mechanic-1/new.jpg',
      );

      expect(hoisted.kycRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ nationalIdPath: '/bucket/kyc/national-id/mechanic-1/new.jpg' }),
      );
    });

    it('replaces the selfiePath on an existing record and deletes the old file', async () => {
      const existing = {
        id: 'kyc-1',
        mechanicId: 'mechanic-1',
        selfiePath: '/bucket/kyc/selfie/mechanic-1/old.jpg',
      };
      hoisted.kycRepo.findOne.mockResolvedValue(existing);

      const result = await service.updateVerifyDocument(
        'mechanic-1',
        'selfie',
        '/bucket/kyc/selfie/mechanic-1/new.jpg',
      );

      expect(hoisted.minioClient.deleteKycDocument).toHaveBeenCalledWith(
        'kyc/selfie/mechanic-1/old.jpg',
      );
      expect(hoisted.kycRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ selfiePath: '/bucket/kyc/selfie/mechanic-1/new.jpg' }),
      );
      expect(result.selfiePath).toBe('/bucket/kyc/selfie/mechanic-1/new.jpg');
    });

    it('replaces the workVideoPath on an existing record', async () => {
      const existing = {
        id: 'kyc-1',
        mechanicId: 'mechanic-1',
        workVideoPath: '/bucket/kyc/work-video/mechanic-1/old.mp4',
      };
      hoisted.kycRepo.findOne.mockResolvedValue(existing);

      await service.updateVerifyDocument(
        'mechanic-1',
        'work-video',
        '/bucket/kyc/work-video/mechanic-1/new.mp4',
      );

      expect(hoisted.kycRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ workVideoPath: '/bucket/kyc/work-video/mechanic-1/new.mp4' }),
      );
    });

    it('replaces the nationalIdPath on an existing record', async () => {
      const existing = {
        id: 'kyc-1',
        mechanicId: 'mechanic-1',
        nationalIdPath: '/bucket/kyc/national-id/mechanic-1/old.jpg',
      };
      hoisted.kycRepo.findOne.mockResolvedValue(existing);

      await service.updateVerifyDocument(
        'mechanic-1',
        'national-id',
        '/bucket/kyc/national-id/mechanic-1/new.jpg',
      );

      expect(hoisted.kycRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ nationalIdPath: '/bucket/kyc/national-id/mechanic-1/new.jpg' }),
      );
    });

    it('does not attempt to delete anything when the existing path is absent', async () => {
      const existing = { id: 'kyc-1', mechanicId: 'mechanic-1', selfiePath: null };
      hoisted.kycRepo.findOne.mockResolvedValue(existing);

      await service.updateVerifyDocument(
        'mechanic-1',
        'selfie',
        '/bucket/kyc/selfie/mechanic-1/new.jpg',
      );

      expect(hoisted.minioClient.deleteKycDocument).not.toHaveBeenCalled();
    });

    it('skips deletion when the existing path cannot be parsed into an object key', async () => {
      const existing = {
        id: 'kyc-1',
        mechanicId: 'mechanic-1',
        selfiePath: 'not-a-recognizable-url',
      };
      hoisted.kycRepo.findOne.mockResolvedValue(existing);
      hoisted.minioClient.parseObjectKey.mockReturnValue(null);

      await service.updateVerifyDocument(
        'mechanic-1',
        'selfie',
        '/bucket/kyc/selfie/mechanic-1/new.jpg',
      );

      expect(hoisted.minioClient.deleteKycDocument).not.toHaveBeenCalled();
    });

    it('swallows a delete failure for the old document and logs it', async () => {
      const existing = {
        id: 'kyc-1',
        mechanicId: 'mechanic-1',
        selfiePath: '/bucket/kyc/selfie/mechanic-1/old.jpg',
      };
      hoisted.kycRepo.findOne.mockResolvedValue(existing);
      hoisted.minioClient.deleteKycDocument.mockRejectedValueOnce(new Error('minio down'));

      await expect(
        service.updateVerifyDocument('mechanic-1', 'selfie', '/bucket/kyc/selfie/mechanic-1/new.jpg'),
      ).resolves.toBeDefined();

      expect(consoleErrorSpy).toHaveBeenCalled();
    });
  });

  describe('updateKycStatus', () => {
    const mechanic = { id: 'mechanic-uuid-1', mechanicId: '87654321' };

    it('resolves the mechanic by public mechanicId, sets status to approved and saves', async () => {
      hoisted.mechanicRepo.findOne.mockResolvedValue(mechanic);
      const existing = { id: 'kyc-1', mechanicId: 'mechanic-uuid-1', status: KycStatus.PENDING };
      hoisted.kycRepo.findOne.mockResolvedValue(existing);

      const result = await service.updateKycStatus('87654321', KycStatus.APPROVED);

      expect(hoisted.mechanicRepo.findOne).toHaveBeenCalledWith({
        where: { mechanicId: '87654321' },
      });
      expect(hoisted.kycRepo.findOne).toHaveBeenCalledWith({
        where: { mechanicId: 'mechanic-uuid-1' },
      });
      expect(hoisted.kycRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ mechanicId: 'mechanic-uuid-1', status: KycStatus.APPROVED }),
      );
      expect(result.mechanic).toEqual(mechanic);
      expect(result.kyc.status).toBe(KycStatus.APPROVED);
      expect(result.previousStatus).toBe(KycStatus.PENDING);
    });

    it('returns the replaced status even when it equals the new one', async () => {
      hoisted.mechanicRepo.findOne.mockResolvedValue(mechanic);
      const existing = { id: 'kyc-1', mechanicId: 'mechanic-uuid-1', status: KycStatus.APPROVED };
      hoisted.kycRepo.findOne.mockResolvedValue(existing);

      const result = await service.updateKycStatus('87654321', KycStatus.APPROVED);

      expect(result.previousStatus).toBe(KycStatus.APPROVED);
      expect(result.kyc.status).toBe(KycStatus.APPROVED);
    });

    it('sets the status to rejected and saves', async () => {
      hoisted.mechanicRepo.findOne.mockResolvedValue(mechanic);
      const existing = { id: 'kyc-1', mechanicId: 'mechanic-uuid-1', status: KycStatus.PENDING };
      hoisted.kycRepo.findOne.mockResolvedValue(existing);

      const result = await service.updateKycStatus('87654321', KycStatus.REJECTED);

      expect(hoisted.kycRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ status: KycStatus.REJECTED }),
      );
      expect(result.kyc.status).toBe(KycStatus.REJECTED);
    });

    it('throws MECHANIC_NOT_FOUND when no mechanic matches the public mechanicId', async () => {
      hoisted.mechanicRepo.findOne.mockResolvedValue(null);

      await expect(
        service.updateKycStatus('87654321', KycStatus.APPROVED),
      ).rejects.toMatchObject({
        code: 'MECHANIC_NOT_FOUND',
        statusCode: 404,
        message: 'Mechanic not found',
      });
      expect(hoisted.kycRepo.findOne).not.toHaveBeenCalled();
      expect(hoisted.kycRepo.save).not.toHaveBeenCalled();
    });

    it('throws KYC_NOT_FOUND when the mechanic has no kyc record', async () => {
      hoisted.mechanicRepo.findOne.mockResolvedValue(mechanic);
      hoisted.kycRepo.findOne.mockResolvedValue(null);

      await expect(
        service.updateKycStatus('87654321', KycStatus.APPROVED),
      ).rejects.toMatchObject({
        code: 'KYC_NOT_FOUND',
        statusCode: 404,
        message: 'Verify documents not found for this mechanic',
      });
      expect(hoisted.kycRepo.save).not.toHaveBeenCalled();
    });

    it('throws an AuthError instance when not found', async () => {
      hoisted.mechanicRepo.findOne.mockResolvedValue(mechanic);
      hoisted.kycRepo.findOne.mockResolvedValue(null);

      await expect(
        service.updateKycStatus('87654321', KycStatus.APPROVED),
      ).rejects.toBeInstanceOf(AuthError);
    });
  });

  describe('uploadDocument', () => {
    it('uploads via the minio client and returns the public url', async () => {
      const result = await service.uploadDocument(
        'mechanic-1',
        Buffer.from('data'),
        'image/jpeg',
        'photo.jpg',
        'selfie',
      );

      expect(hoisted.minioClient.uploadKycDocument).toHaveBeenCalledWith(
        'mechanic-1',
        expect.any(Buffer),
        'image/jpeg',
        'photo.jpg',
        'selfie',
      );
      expect(result).toBe('https://minio.local/bucket/kyc/selfie/mechanic-1/123.jpg');
    });

    it('propagates an upload rejection from the minio client', async () => {
      hoisted.minioClient.uploadKycDocument.mockRejectedValueOnce(new Error('upload failed'));

      await expect(
        service.uploadDocument('mechanic-1', Buffer.from('data'), 'image/jpeg', 'photo.jpg', 'selfie'),
      ).rejects.toThrow('upload failed');
    });
  });
});
