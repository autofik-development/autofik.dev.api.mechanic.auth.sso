import { Request, Response } from 'express';
import { UserVerifyTokenService, VerifyTokenResponse } from '../services/userVerifyTokenService';
import { UserService } from '../services/userService';
import { ApiResponse, ErrorCodeUtiles, setEndUserAttributes } from '../utils';

export class VerifyTokenController {
  private verifyTokenService = new UserVerifyTokenService();
  private userService = new UserService();

  constructor() {
    this.list = this.list.bind(this);
  }

  async list(req: Request, res: Response) {
    const state = 'user_verify_token_list';
    try {
      const userId = req.auth?.sub;
      if (!userId) {
        return ApiResponse.failure(res, 'Unauthorized', 'UNAUTHORIZED', 401, state);
      }
      setEndUserAttributes('user', userId);
      const serviceCode = (req.headers['service-code'] as string | undefined)?.trim();
      const user = req.authUser ?? (await this.userService.findById(String(userId)));
      if (user?.serviceCode && user.serviceCode !== serviceCode) {
        const { message, code, statusCode } = ErrorCodeUtiles.INVALID_SERVICE_CODE;
        return ApiResponse.failure(res, message, code, statusCode, state);
      }
      const tokens = await this.verifyTokenService.findByUserId(String(userId));
      const data = this.verifyTokenService.toResponseList(tokens).map((t) => ({
        ...t,
        userId: user?.userId,
        serviceCode: user?.serviceCode ?? serviceCode,
      }));
      if (!data.length) {
        return ApiResponse.failure(res, 'Verify token not found', 'NOT_FOUND', 404, state);
      }
      const incomplete = data.find((t) => !t.otpVerify || !t.profileVerify);
      if (incomplete) {
        return ApiResponse.failure(res, 'user not complete profile', 'unauthorized', 401, state);
      }
      return ApiResponse.success<VerifyTokenResponse[]>(
        res,
        data,
        'Verify tokens retrieved successfully',
        'VERIFY_TOKEN_LIST_SUCCESS',
        200,
        state,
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
