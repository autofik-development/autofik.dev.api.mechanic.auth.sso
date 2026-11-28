import { Request, Response } from 'express';
import {
  MechanicVerifyTokenService,
  MechanicVerifyTokenResponse,
} from '../services/mechanicVerifyTokenService';
import { MechanicService } from '../services/mechanicService';
import { ApiResponse, ErrorCodeUtiles, setEndUserAttributes } from '../utils';

export class MechanicVerifyTokenController {
  private verifyTokenService = new MechanicVerifyTokenService();
  private mechanicService = new MechanicService();

  constructor() {
    this.list = this.list.bind(this);
  }

  async list(req: Request, res: Response) {
    const state = 'mechanic_verify_token_list';
    try {
      const mechanicId = req.auth?.sub;
      if (!mechanicId) {
        return ApiResponse.failure(res, 'Unauthorized', 'UNAUTHORIZED', 401, state);
      }
      setEndUserAttributes('mechanic', mechanicId);
      const serviceCode = (req.headers['service-code'] as string | undefined)?.trim();
      const mechanic =
        req.authMechanic ?? (await this.mechanicService.findById(String(mechanicId)));
      if (mechanic?.serviceCode && mechanic.serviceCode !== serviceCode) {
        const { message, code, statusCode } = ErrorCodeUtiles.INVALID_SERVICE_CODE;
        return ApiResponse.failure(res, message, code, statusCode, state);
      }
      const tokens = await this.verifyTokenService.findByMechanicId(String(mechanicId));
      const data = this.verifyTokenService.toResponseList(tokens).map((t) => ({
        ...t,
        mechanicId: mechanic?.mechanicId,
        serviceCode: mechanic?.serviceCode ?? serviceCode,
      }));
      if (!data.length) {
        return ApiResponse.failure(res, 'Verify token not found', 'NOT_FOUND', 404, state);
      }
      const incomplete = data.find((t) => !t.otpVerify || !t.profileVerify);
      if (incomplete) {
        return ApiResponse.failure(
          res,
          'mechanic not complete profile',
          'unauthorized',
          401,
          state,
        );
      }
      const appVersion = req.headers['appversion'];
      const service =
        typeof appVersion === 'string' &&
        appVersion === process.env.APP_VERSION &&
        appVersion.length > 0
          ? { name: 'sos', appVersion, appRelease: 'true' as const }
          : undefined;
      return ApiResponse.success<MechanicVerifyTokenResponse[]>(
        res,
        data,
        'Verify tokens retrieved successfully',
        'VERIFY_TOKEN_LIST_SUCCESS',
        200,
        state,
        service,
      );
    } catch (err) {
      return ApiResponse.error(
        res,
        err instanceof Error ? err.message : 'Internal server error',
        'INTERNAL_SERVER_ERROR',
        500,
        undefined,
        state,
      );
    }
  }
}
