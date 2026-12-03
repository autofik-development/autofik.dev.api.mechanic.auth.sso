import { Request, Response } from 'express';
import {
  MechanicProfileService,
  MechanicSessionServiceUtiles,
  MechanicSkillServiceService,
  MechanicRateService,
} from '../services';
import {
  AuthError,
  ErrorCodeUtiles,
  ApiResponse,
  NAME_RE,
  EMAIL_RE,
  setEndUserAttributes,
} from '../utils';

export class MechanicProfileController {
  private profileService = new MechanicProfileService();
  private sessionService = new MechanicSessionServiceUtiles();
  private skillService = new MechanicSkillServiceService();
  private rateService = new MechanicRateService();

  constructor() {
    this.getProfile = this.getProfile.bind(this);
    this.updateProfile = this.updateProfile.bind(this);
    this.updateProfileImage = this.updateProfileImage.bind(this);
    this.updateOnlineStatus = this.updateOnlineStatus.bind(this);
    this.listMechanics = this.listMechanics.bind(this);
  }

  private formatProfile(profile: Record<string, any> | null) {
    if (!profile) return null;
    const { createdAt: _createdAt, updatedAt: _updatedAt, ...rest } = profile;
    return rest;
  }

  private formatSkillService(skillService: Record<string, any> | null) {
    if (!skillService) return null;
    const {
      mechanicId: _mechanicId,
      createdAt: _createdAt,
      updatedAt: _updatedAt,
      vehicleSpecializations: _vehicleSpecializations,
      ...rest
    } = skillService;
    return rest;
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

  async getProfile(req: Request, res: Response) {
    const state = 'mechanic_profile_get';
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
      setEndUserAttributes('mechanic', auth.sub);

      const [mechanic, profile, skillService, rate, verificationReady] = await Promise.all([
        req.authMechanic ?? this.profileService.findById(auth.sub),
        this.profileService.getProfile(auth.sub),
        this.skillService.getSkillService(auth.sub),
        this.rateService.getRate(auth.sub),
        this.profileService.isVerificationReady(auth.sub),
      ]);

      if (!mechanic) {
        return ApiResponse.failure(res, 'Mechanic not found', 'MECHANIC_NOT_FOUND', 404, state);
      }

      const serviceCode = (req.headers?.['service-code'] as string | undefined)?.trim();
      if (serviceCode && mechanic.serviceCode && mechanic.serviceCode !== serviceCode) {
        const { message, code, statusCode } = ErrorCodeUtiles.INVALID_SERVICE_CODE;
        return ApiResponse.failure(res, message, code, statusCode, state);
      }

      if (!verificationReady) {
        return ApiResponse.failure(res, 'profile not complete', 'unauthorized', 401, state);
      }

      return ApiResponse.success(
        res,
        {
          mechanic: {
            uuid: mechanic.id,
            mechanicId: mechanic.mechanicId,
            phoneNumber: mechanic.phoneNumber,
            role: mechanic.role,
            mechanicType: mechanic.mechanicType,
            status: mechanic.status,
            referralCode: mechanic.referralCode,
            serviceCode: mechanic.serviceCode,
            profile: this.formatProfile(profile),
            skillService: this.formatSkillService(skillService),
            avgRate: rate?.ratingAvg ?? null,
          },
        },
        'Profile retrieved successfully',
        'PROFILE_GET_SUCCESS',
        200,
        state,
      );
    } catch (err) {
      return this.handleError(res, err, state);
    }
  }

  async updateProfile(req: Request, res: Response) {
    const state = 'mechanic_profile_update';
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

      const { fullName, email, dob } = req.body || {};

      if (fullName && !NAME_RE.test(String(fullName))) {
        return ApiResponse.failure(
          res,
          'fullName must not contain numbers',
          'VALIDATION_ERROR',
          400,
          state,
        );
      }

      if (email && !EMAIL_RE.test(String(email))) {
        return ApiResponse.failure(
          res,
          'email must be a valid email address',
          'VALIDATION_ERROR',
          400,
          state,
        );
      }

      const uploadedFile = (req as any).file as Express.Multer.File | undefined;

      let profileImage: string | undefined;

      if (uploadedFile) {
        try {
          profileImage = await this.profileService.uploadProfileImage(
            auth.sub,
            uploadedFile.buffer,
            uploadedFile.mimetype,
            uploadedFile.originalname,
          );
        } catch (uploadErr) {
          console.error('[updateProfile] Minio upload failed:', uploadErr);
          return ApiResponse.error(
            res,
            uploadErr instanceof Error ? uploadErr.message : 'Failed to upload profile image',
            'UPLOAD_ERROR',
            500,
            undefined,
            state,
          );
        }
      }

      const updates: Record<string, unknown> = {};
      if (fullName) updates.fullName = String(fullName);
      if (profileImage) updates.profileImage = profileImage;
      if (email) updates.email = String(email);
      if (dob) updates.dob = String(dob);

      await this.profileService.updateProfile(auth.sub, updates);

      const isNowVerified = await this.profileService.ensureVerificationRecord(auth.sub);
      await this.sessionService.updateProfileVerify(auth.sessionId, isNowVerified);

      return ApiResponse.success(
        res,
        undefined,
        'Profile updated successfully',
        'PROFILE_UPDATE_SUCCESS',
        200,
        state,
      );
    } catch (err) {
      return this.handleError(res, err, state);
    }
  }

  async updateProfileImage(req: Request, res: Response) {
    const state = 'mechanic_profile_image_update';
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

      const uploadedFile = (req as any).file as Express.Multer.File | undefined;

      if (!uploadedFile) {
        return ApiResponse.failure(res, 'image file is required', 'VALIDATION_ERROR', 400, state);
      }

      try {
        const profileImage = await this.profileService.uploadProfileImage(
          auth.sub,
          uploadedFile.buffer,
          uploadedFile.mimetype,
          uploadedFile.originalname,
        );

        await this.profileService.updateProfile(auth.sub, { profileImage });

        const isNowVerified = await this.profileService.ensureVerificationRecord(auth.sub);
        await this.sessionService.updateProfileVerify(auth.sessionId, isNowVerified);

        return ApiResponse.success(
          res,
          undefined,
          'Profile image updated successfully',
          'PROFILE_IMAGE_UPDATE_SUCCESS',
          200,
          state,
        );
      } catch (uploadErr) {
        console.error('[updateProfileImage] Minio upload failed:', uploadErr);
        return ApiResponse.error(
          res,
          uploadErr instanceof Error ? uploadErr.message : 'Failed to upload profile image',
          'UPLOAD_ERROR',
          500,
          undefined,
          state,
        );
      }
    } catch (err) {
      return this.handleError(res, err, state);
    }
  }

  async updateOnlineStatus(req: Request, res: Response) {
    const state = 'mechanic_online_status_update';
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

      const { onlineStatus } = req.body || {};

      if (onlineStatus !== 'online' && onlineStatus !== 'offline') {
        return ApiResponse.failure(
          res,
          "onlineStatus must be 'online' or 'offline'",
          'VALIDATION_ERROR',
          400,
          state,
        );
      }

      await this.profileService.setOnlineStatus(auth.sub, onlineStatus);

      return ApiResponse.success(
        res,
        { onlineStatus },
        'Online status updated successfully',
        'ONLINE_STATUS_UPDATE_SUCCESS',
        200,
        state,
      );
    } catch (err) {
      return this.handleError(res, err, state);
    }
  }

  // Admin/gateway triage list of all mechanics. No app-level auth on this
  // route — it must stay internal-only, never exposed publicly.
  async listMechanics(req: Request, res: Response) {
    const state = 'mechanic_list_all';
    try {
      const mechanics = await this.profileService.listAll();

      const data = mechanics.map((mechanic) => ({
        uuid: mechanic.id,
        mechanicId: mechanic.mechanicId,
        phoneNumber: mechanic.phoneNumber,
        role: mechanic.role,
        mechanicType: mechanic.mechanicType,
        status: mechanic.status,
        referralCode: mechanic.referralCode,
        profile: this.formatProfile(mechanic.profile ?? null),
        kycStatus: mechanic.kyc?.status ?? null,
        verified: mechanic.verifyProfiles?.[0]?.verified ?? false,
      }));

      return ApiResponse.success(
        res,
        { mechanics: data },
        'Mechanics retrieved successfully',
        'MECHANIC_LIST_SUCCESS',
        200,
        state,
      );
    } catch (err) {
      return this.handleError(res, err, state);
    }
  }
}
