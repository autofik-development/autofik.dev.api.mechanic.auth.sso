import { Request, Response } from 'express';
import { UserService } from '../services';
import { ErrorCodeUtiles, ApiResponse } from '../utils';

export class UserInfoController {
  private userService = new UserService();

  constructor() {
    this.info = this.info.bind(this);
  }

  private formatProfile(profile: Record<string, any> | null) {
    if (!profile) return null;
    const OFFSET_MS = 7 * 60 * 60 * 1000;
    const fmt = (d: Date | string | null | undefined, dateOnly = false) => {
      if (!d) return null;
      const date = d instanceof Date ? d : new Date(d);
      if (isNaN(date.getTime())) return null;
      const local = new Date(date.getTime() + OFFSET_MS);
      if (dateOnly) return local.toISOString().slice(0, 10);
      return local.toISOString().replace('T', ' ').slice(0, 19);
    };
    const { ...rest } = profile;
    return {
      ...rest,
      dob: fmt(rest.dob, true),
      createdAt: fmt(rest.createdAt),
      updatedAt: fmt(rest.updatedAt),
    };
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
    const state = 'user_info_get';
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

      const [user, profile] = await Promise.all([
        this.userService.findById(auth.sub),
        this.userService.getProfile(auth.sub),
      ]);

      if (!user) {
        return ApiResponse.failure(res, 'User not found', 'USER_NOT_FOUND', 404, state);
      }

      return ApiResponse.success(
        res,
        {
          user: {
            id: user.id,
            phoneNumber: user.phoneNumber,
            role: user.role,
            referralCode: user.referralCode,
            userStatus: user.userStatus,
            profile: this.formatProfile(profile),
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
