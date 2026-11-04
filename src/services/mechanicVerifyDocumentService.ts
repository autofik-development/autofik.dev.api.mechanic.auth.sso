import { Repository } from 'typeorm';
import { AppDataSource, getMinioClient } from '../config';
import { Mechanic, MechanicKyc } from '../entities';
import { KycStatus } from '../enum';
import { AuthError, ErrorCodeUtiles } from '../utils';

export class MechanicVerifyDocumentService {
  private kycRepository: Repository<MechanicKyc>;
  private mechanicRepository: Repository<Mechanic>;

  constructor() {
    this.kycRepository = AppDataSource.getRepository(MechanicKyc);
    this.mechanicRepository = AppDataSource.getRepository(Mechanic);
  }

  async findById(id: string): Promise<Mechanic | null> {
    return await this.mechanicRepository.findOne({
      where: { id },
      relations: { kyc: true },
    });
  }

  // Resolves the admin/gateway-facing public mechanicId (8-digit) to the
  // Mechanic row — MechanicKyc/MechanicProfile are keyed by the internal
  // uuid, not this public identifier.
  async findByMechanicId(mechanicId: string): Promise<Mechanic | null> {
    return await this.mechanicRepository.findOne({ where: { mechanicId } });
  }

  async getKyc(mechanicId: string): Promise<MechanicKyc | null> {
    return await this.kycRepository.findOne({ where: { mechanicId } });
  }

  private async deleteExistingPath(
    mechanicId: string,
    existingPath: string | undefined | null,
    folder: string,
  ): Promise<void> {
    if (!existingPath) return;
    const minioClient = getMinioClient();
    const parsed = minioClient.parseObjectKey(existingPath);
    if (parsed) {
      try {
        await minioClient.deleteKycDocument(parsed.key);
      } catch {
        console.error(
          `[MechanicVerifyDocumentService] Failed to delete old ${folder} for mechanic ${mechanicId}:`,
          parsed.key,
        );
      }
    }
  }

  async updateVerifyDocument(
    mechanicId: string,
    type: 'selfie' | 'work-video' | 'national-id',
    filePath: string,
  ): Promise<MechanicKyc> {
    const existing = await this.kycRepository.findOne({ where: { mechanicId } });

    if (existing) {
      if (type === 'selfie') {
        await this.deleteExistingPath(mechanicId, existing.selfiePath, type);
        existing.selfiePath = filePath;
      } else if (type === 'work-video') {
        await this.deleteExistingPath(mechanicId, existing.workVideoPath, type);
        existing.workVideoPath = filePath;
      } else {
        await this.deleteExistingPath(mechanicId, existing.nationalIdPath, type);
        existing.nationalIdPath = filePath;
      }
      return await this.kycRepository.save(existing);
    }

    const created = this.kycRepository.create({ mechanicId });
    if (type === 'selfie') {
      created.selfiePath = filePath;
    } else if (type === 'work-video') {
      created.workVideoPath = filePath;
    } else {
      created.nationalIdPath = filePath;
    }
    return await this.kycRepository.save(created);
  }

  // Sets the KYC review status directly from the caller's value (e.g.
  // 'approved'/'rejected' from an upstream admin gateway) — this endpoint has
  // no app-level auth, so it must only ever be reachable from a trusted
  // internal caller, never exposed publicly. Takes the public mechanicId
  // (8-digit), not the internal uuid, since that's what an admin/gateway
  // caller has on hand. Also returns the status it replaced, so the caller
  // can tell a real decision from a repeated one.
  async updateKycStatus(
    mechanicId: string,
    status: KycStatus,
  ): Promise<{ mechanic: Mechanic; kyc: MechanicKyc; previousStatus: KycStatus }> {
    const mechanic = await this.mechanicRepository.findOne({ where: { mechanicId } });

    if (!mechanic) {
      throw new AuthError(
        ErrorCodeUtiles.MECHANIC_NOT_FOUND.code,
        ErrorCodeUtiles.MECHANIC_NOT_FOUND.statusCode,
        ErrorCodeUtiles.MECHANIC_NOT_FOUND.message,
      );
    }

    const existing = await this.kycRepository.findOne({ where: { mechanicId: mechanic.id } });

    if (!existing) {
      throw new AuthError(
        ErrorCodeUtiles.KYC_NOT_FOUND.code,
        ErrorCodeUtiles.KYC_NOT_FOUND.statusCode,
        ErrorCodeUtiles.KYC_NOT_FOUND.message,
      );
    }

    const previousStatus = existing.status;
    existing.status = status;
    const kyc = await this.kycRepository.save(existing);
    return { mechanic, kyc, previousStatus };
  }

  async uploadDocument(
    mechanicId: string,
    fileBuffer: Buffer,
    contentType: string,
    originalName: string,
    folder: string,
  ): Promise<string> {
    const minioClient = getMinioClient();
    const uploadResult = await minioClient.uploadKycDocument(
      mechanicId,
      fileBuffer,
      contentType,
      originalName,
      folder,
    );
    return uploadResult.url;
  }
}
