import { Request, Response } from 'express';
import {
  MechanicVerifyDocumentService,
  MechanicProfileService,
  MechanicSessionServiceUtiles,
  MechanicNotificationService,
  MechanicKycTelegramBotService,
} from '../services';
import { KycStatus } from '../enum';
import { AuthError, ApiResponse, ErrorCodeUtiles } from '../utils';

export class MechanicVerifyDocumentController {
  private verifyDocumentService = new MechanicVerifyDocumentService();
  private profileService = new MechanicProfileService();
  private sessionService = new MechanicSessionServiceUtiles();
  private notificationService = new MechanicNotificationService();
  private kycTelegramBotService = new MechanicKycTelegramBotService();

  constructor() {
    this.updateVerifyDocument = this.updateVerifyDocument.bind(this);
    this.updateVerifyDocumentStatus = this.updateVerifyDocumentStatus.bind(this);
    this.getVerifyDocument = this.getVerifyDocument.bind(this);
  }

  private handleError(res: Response, err: unknown, state: string) {
    if (err instanceof AuthError) {
      return ApiResponse.failure(res, err.message, err.code, err.statusCode, state);
    }
    console.error(err);
    return ApiResponse.error(
      res,
      err instanceof Error ? err.message : 'Internal server error',
      'INTERNAL_SERVER_ERROR',
      500,
      undefined,
      state,
    );
  }

  private resolveDocumentType(type: string): 'selfie' | 'work-video' | 'national-id' | null {
    if (type === 'selfie' || type === 'work-video' || type === 'national-id') {
      return type;
    }
    return null;
  }

  private async processFile(
    mechanicId: string,
    file: Express.Multer.File,
    type: 'selfie' | 'work-video' | 'national-id',
  ): Promise<{ type: string; path: string } | null> {
    try {
      const filePath = await this.verifyDocumentService.uploadDocument(
        mechanicId,
        file.buffer,
        file.mimetype,
        file.originalname,
        type,
      );

      await this.verifyDocumentService.updateVerifyDocument(mechanicId, type, filePath);

      return { type, path: filePath };
    } catch (uploadErr) {
      console.error(`[updateVerifyDocument] Upload failed for ${type}:`, uploadErr);
      return null;
    }
  }

  async updateVerifyDocument(req: Request, res: Response) {
    const state = 'mechanic_verify_document_update';
    try {
      const auth = req.auth;

      const files = (req as any).files as Record<string, Express.Multer.File[]> | undefined;

      if (!files || Object.keys(files).length === 0) {
        return ApiResponse.failure(
          res,
          'At least one file is required',
          'VALIDATION_ERROR',
          400,
          state,
        );
      }

      const allowedFields = ['selfie', 'work-video', 'national-id'];
      const uploadPromises: Promise<{ type: string; path: string } | null>[] = [];

      for (const field of allowedFields) {
        const fieldFiles = files[field];
        if (fieldFiles && fieldFiles.length > 0) {
          const type = this.resolveDocumentType(field);
          if (type) {
            uploadPromises.push(this.processFile(auth!.sub, fieldFiles[0], type));
          }
        }
      }

      if (uploadPromises.length === 0) {
        return ApiResponse.failure(
          res,
          'No valid files provided. Allowed fields: selfie, work-video, national-id',
          'VALIDATION_ERROR',
          400,
          state,
        );
      }

      const results = await Promise.all(uploadPromises);
      const uploaded = results.filter((r): r is { type: string; path: string } => r !== null);

      if (uploaded.length === 0) {
        return ApiResponse.error(
          res,
          'Failed to upload all documents',
          'UPLOAD_ERROR',
          500,
          undefined,
          state,
        );
      }

      const isNowVerified = await this.profileService.ensureVerificationRecord(auth!.sub);
      await this.sessionService.updateProfileVerify(auth!.sessionId, isNowVerified);

      const mechanic = await this.resolveMechanicForKycNotification(auth!.sub);

      void this.kycTelegramBotService.notifyKycSubmission({
        mechanicId: mechanic?.mechanicId || req.authMechanic?.mechanicId || auth!.sub,
        mechanicName: mechanic?.profile?.fullName || 'Not provided',
        mechanicPhoneNumber:
          mechanic?.phoneNumber || req.authMechanic?.phoneNumber || 'Not provided',
        documentTypes: uploaded.map(({ type }) => type),
      });

      return ApiResponse.success(
        res,
        uploaded,
        'Verify documents updated successfully',
        'VERIFY_DOCUMENT_UPDATE_SUCCESS',
        200,
        state,
      );
    } catch (err) {
      return this.handleError(res, err, state);
    }
  }

  private async resolveMechanicForKycNotification(mechanicId: string) {
    try {
      return await this.profileService.findById(mechanicId);
    } catch (err) {
      console.error('[updateVerifyDocument] Unable to load mechanic notification details:', err);
      return null;
    }
  }

  // Sets a mechanic's KYC status from an upstream caller's value (e.g. an
  // admin gateway sending `approved`/`rejected`). No app-level auth on this
  // route — it must stay internal-only, never exposed publicly.
  async updateVerifyDocumentStatus(req: Request, res: Response) {
    const state = 'mechanic_verify_document_status_update';
    try {
      const { mechanicId, status } = req.body || {};

      if (!mechanicId) {
        return ApiResponse.failure(res, 'mechanicId is required', 'VALIDATION_ERROR', 400, state);
      }

      if (status !== KycStatus.APPROVED && status !== KycStatus.REJECTED) {
        return ApiResponse.failure(
          res,
          "status must be 'approved' or 'rejected'",
          'VALIDATION_ERROR',
          400,
          state,
        );
      }

      const { mechanic, kyc, previousStatus } = await this.verifyDocumentService.updateKycStatus(
        String(mechanicId),
        status,
      );
      const verified = await this.profileService.ensureVerificationRecord(mechanic.id);

      // Push the decision to the mechanic's app only when it changed, so a
      // repeated approve/reject doesn't notify twice. Not awaited, and it
      // never throws: a push problem must not fail the review.
      if (previousStatus !== kyc.status) {
        void this.notificationService.notifyKycStatus(mechanic.id, kyc.status);
      }

      return ApiResponse.success(
        res,
        { mechanicId: mechanic.mechanicId, status: kyc.status, verified },
        'Verify document status updated successfully',
        'VERIFY_DOCUMENT_STATUS_UPDATE_SUCCESS',
        200,
        state,
      );
    } catch (err) {
      return this.handleError(res, err, state);
    }
  }

  // Admin/gateway lookup of a single mechanic's submitted KYC documents, to
  // review before approving/rejecting. No app-level auth on this route — it
  // must stay internal-only, never exposed publicly. Takes the public
  // mechanicId (8-digit), not the internal uuid, matching
  // updateVerifyDocumentStatus.
  async getVerifyDocument(req: Request, res: Response) {
    const state = 'mechanic_verify_document_get';
    try {
      const mechanicId = String(req.params.mechanicId || '');
      if (!mechanicId) {
        return ApiResponse.failure(res, 'mechanicId is required', 'VALIDATION_ERROR', 400, state);
      }

      const mechanic = await this.verifyDocumentService.findByMechanicId(mechanicId);
      if (!mechanic) {
        return ApiResponse.failure(
          res,
          ErrorCodeUtiles.MECHANIC_NOT_FOUND.message,
          ErrorCodeUtiles.MECHANIC_NOT_FOUND.code,
          ErrorCodeUtiles.MECHANIC_NOT_FOUND.statusCode,
          state,
        );
      }

      const kyc = await this.verifyDocumentService.getKyc(mechanic.id);
      if (!kyc) {
        return ApiResponse.failure(
          res,
          ErrorCodeUtiles.KYC_NOT_FOUND.message,
          ErrorCodeUtiles.KYC_NOT_FOUND.code,
          ErrorCodeUtiles.KYC_NOT_FOUND.statusCode,
          state,
        );
      }

      return ApiResponse.success(
        res,
        {
          mechanicId: mechanic.mechanicId,
          selfiePath: kyc.selfiePath,
          workVideoPath: kyc.workVideoPath,
          nationalIdPath: kyc.nationalIdPath,
          status: kyc.status,
        },
        'Verify documents retrieved successfully',
        'VERIFY_DOCUMENT_GET_SUCCESS',
        200,
        state,
      );
    } catch (err) {
      return this.handleError(res, err, state);
    }
  }
}
