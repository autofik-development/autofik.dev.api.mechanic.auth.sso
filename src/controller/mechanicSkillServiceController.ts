import { Request, Response } from 'express';
import {
  MechanicSkillServiceService,
  MechanicProfileService,
  MechanicSessionServiceUtiles,
} from '../services';
import { AuthError, ApiResponse } from '../utils';

export class MechanicSkillServiceController {
  private skillService = new MechanicSkillServiceService();
  private profileService = new MechanicProfileService();
  private sessionService = new MechanicSessionServiceUtiles();

  constructor() {
    this.updateSkillService = this.updateSkillService.bind(this);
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

  async updateSkillService(req: Request, res: Response) {
    const state = 'mechanic_skill_service_update';
    try {
      const auth = req.auth;

      const { skill_tag, vehicle_specializations, service_radius_km } = req.body || {};

      const updates: Record<string, unknown> = {};

      if (Array.isArray(skill_tag)) {
        updates.skillTag = skill_tag.map((item: unknown) => String(item));
      }

      if (Array.isArray(vehicle_specializations)) {
        updates.vehicleSpecializations = vehicle_specializations.map((item: unknown) =>
          String(item),
        );
      }

      if (typeof service_radius_km === 'number' && service_radius_km >= 0) {
        updates.serviceRadiusKm = service_radius_km;
      }

      await this.skillService.updateSkillService(auth!.sub, updates);

      const isNowVerified = await this.profileService.ensureVerificationRecord(auth!.sub);
      await this.sessionService.updateProfileVerify(auth!.sessionId, isNowVerified);

      return ApiResponse.success(
        res,
        undefined,
        'Skill service updated successfully',
        'SKILL_SERVICE_UPDATE_SUCCESS',
        200,
        state,
      );
    } catch (err) {
      return this.handleError(res, err, state);
    }
  }
}
