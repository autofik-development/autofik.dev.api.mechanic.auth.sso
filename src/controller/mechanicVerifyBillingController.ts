import { Request, Response } from 'express';
import { TokenStatus } from '../enum';
import { MechanicService } from '../services/mechanicService';
import { MechanicVerifyTokenService } from '../services/mechanicVerifyTokenService';
import { ApiResponse, ErrorCodeUtiles, setEndUserAttributes } from '../utils';

export class MechanicVerifyBillingController {
  private verifyTokenService = new MechanicVerifyTokenService();
  private mechanicService = new MechanicService();

  constructor() {
    this.verifyToken = this.verifyToken.bind(this);
    this.profile = this.profile.bind(this);
  }

  async verifyToken(req: Request, res: Response): Promise<void> {
    const state = 'mechanic_verify_token';
    try {
      const mechanicId = req.auth?.sub;
      if (!mechanicId) {
        ApiResponse.failure(res, 'Unauthorized', 'UNAUTHORIZED', 401, state);
        return;
      }

      const auth = req.auth;
      setEndUserAttributes('mechanic', mechanicId);
      const mechanic =
        req.authMechanic ?? (await this.mechanicService.findById(String(mechanicId)));
      const serviceCode = (req.headers?.['service-code'] as string | undefined)?.trim();
      if (serviceCode && mechanic?.serviceCode && mechanic.serviceCode !== serviceCode) {
        const { message, code, statusCode } = ErrorCodeUtiles.INVALID_SERVICE_CODE;
        ApiResponse.failure(res, message, code, statusCode, state);
        return;
      }
      const token = auth?.sessionId ? await this.verifyTokenService.findById(auth.sessionId) : null;

      if (!mechanic || !token || token.mechanicId !== mechanicId || !token.otpVerified) {
        ApiResponse.failure(res, 'Unauthorized', 'UNAUTHORIZED', 401, state);
        return;
      }

      ApiResponse.success(
        res,
        [
          {
            uuid: mechanic.id,
            deviceId: token.deviceId,
            otpVerify: token.otpVerified,
            isLogout: token.isLogout,
            mechanicId: mechanic.mechanicId,
            role: mechanic.role,
            serviceCode: mechanic.serviceCode,
          },
        ],
        'Verify tokens billing successfully',
        'VERIFY_TOKEN_LIST_SUCCESS',
        200,
        state,
      );
    } catch (err) {
      ApiResponse.error(
        res,
        err instanceof Error ? err.message : 'Internal server error',
        'INTERNAL_SERVER_ERROR',
        500,
        undefined,
        state,
      );
    }
  }

  async profile(req: Request, res: Response): Promise<void> {
    const state = 'mechanic_profile_get';
    try {
      const mechanicId = req.auth?.sub;
      const sessionId = req.auth?.sessionId;
      if (!mechanicId || !sessionId) {
        ApiResponse.failure(res, 'Unauthorized', 'UNAUTHORIZED', 401, state);
        return;
      }

      setEndUserAttributes('mechanic', mechanicId);
      const mechanic =
        req.authMechanic ?? (await this.mechanicService.findById(String(mechanicId)));
      const serviceCode = (req.headers?.['service-code'] as string | undefined)?.trim();
      if (serviceCode && mechanic?.serviceCode && mechanic.serviceCode !== serviceCode) {
        const { message, code, statusCode } = ErrorCodeUtiles.INVALID_SERVICE_CODE;
        ApiResponse.failure(res, message, code, statusCode, state);
        return;
      }
      const token = await this.verifyTokenService.findById(sessionId);

      if (
        !mechanic ||
        !token ||
        token.mechanicId !== mechanicId ||
        !token.otpVerified ||
        token.status !== TokenStatus.SUCCESS ||
        !token.profileVerified
      ) {
        ApiResponse.failure(res, 'Unauthorized', 'UNAUTHORIZED', 401, state);
        return;
      }

      ApiResponse.success(
        res,
        {
          mechanic: {
            uuid: mechanic.id,
            mechanicId: mechanic.mechanicId,
            role: mechanic.role,
            mechanicType: mechanic.mechanicType,
            status: mechanic.status,
            serviceCode: mechanic.serviceCode,
            kyc: 'approve',
            profile: 'verify',
          },
        },
        'Profile retrieved successfully',
        'PROFILE_GET_SUCCESS',
        200,
        state,
      );
    } catch (err) {
      ApiResponse.error(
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
