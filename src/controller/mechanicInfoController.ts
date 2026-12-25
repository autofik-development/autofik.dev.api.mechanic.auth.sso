import { Request, Response } from 'express';
import {
  MechanicProfileService,
  MechanicSkillServiceService,
  MechanicVerifyDocumentService,
  MechanicRateService,
} from '../services';
import { KycStatus } from '../enum';
import { ErrorCodeUtiles, ApiResponse } from '../utils';

export class MechanicInfoController {
  private profileService = new MechanicProfileService();
  private skillService = new MechanicSkillServiceService();
  private verifyDocumentService = new MechanicVerifyDocumentService();
  private rateService = new MechanicRateService();

  constructor() {
    this.info = this.info.bind(this);
  }

  private formatProfile(profile: Record<string, any> | null) {
    if (!profile) return null;
    const {
      mechanicId: _mechanicId,
      createdAt: _createdAt,
      updatedAt: _updatedAt,
      ...rest
    } = profile;
    return rest;
  }

  private formatSkillService(skillService: Record<string, any> | null) {
    if (!skillService) return null;
    const {
      mechanicId: _mechanicId,
      createdAt: _createdAt,
      updatedAt: _updatedAt,
      ...rest
    } = skillService;
    return rest;
  }

  private formatVerifyDocument(verifyDocument: Record<string, any> | null) {
    if (!verifyDocument) return null;
    const {
      mechanicId: _mechanicId,
      createdAt: _createdAt,
      updatedAt: _updatedAt,
      ...rest
    } = verifyDocument;
    return rest;
  }

  private getState(verifyDocument: Record<string, any> | null) {
    if (verifyDocument?.status === KycStatus.PENDING) return 'in_review';
    if (verifyDocument?.status === KycStatus.APPROVED) return 'login';
    return null;
  }

  private handleError(res: Response, err: unknown, state: string) {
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

  async info(req: Request, res: Response) {
    const state = 'mechanic_info_get';
    try {
      const auth = req.auth;

      if (!auth) {
        return ApiResponse.failure(
          res,
          ErrorCodeUtiles.INVALID_TOKEN.message,
          ErrorCodeUtiles.INVALID_TOKEN.code,
          401,
          state,
        );
      }

      const [mechanic, profile, skillService, verifyDocument, rate] = await Promise.all([
        this.profileService.findById(auth.sub),
        this.profileService.getProfile(auth.sub),
        this.skillService.getSkillService(auth.sub),
        this.verifyDocumentService.getKyc(auth.sub),
        this.rateService.getRate(auth.sub),
      ]);

      if (!mechanic) {
        return ApiResponse.failure(res, 'Mechanic not found', 'MECHANIC_NOT_FOUND', 404, state);
      }

      const avgRate = rate?.ratingAvg ?? null;
      return ApiResponse.success(
        res,
        {
          mechanic: {
            id: mechanic.id,
            phoneNumber: mechanic.phoneNumber,
            role: mechanic.role,
            mechanicType: mechanic.mechanicType,
            status: mechanic.status,
            referralCode: mechanic.referralCode,
            state: this.getState(verifyDocument),
            profile: this.formatProfile(profile),
            skillService: this.formatSkillService(skillService),
            verifyDocument: this.formatVerifyDocument(verifyDocument),
            avgRate,
            rate: rate ? { ratingAvg: avgRate, ratingCount: rate.ratingCount } : null,
          },
        },
        'Profile verified successfully',
        'PROFILE_VERIFY_SUCCESS',
        200,
        state,
      );
    } catch (err) {
      return this.handleError(res, err, state);
    }
  }
}
