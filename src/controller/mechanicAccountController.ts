import { Request, Response } from 'express';
import { MechanicAccountService } from '../services';
import { AuthError, ErrorCodeUtiles, ApiResponse } from '../utils';

// Matches the length of deleted_mechanic.reason.
const MAX_REASON_LENGTH = 500;

export class MechanicAccountController {
  private accountService = new MechanicAccountService();

  constructor() {
    this.getAccountAge = this.getAccountAge.bind(this);
    this.deleteAccount = this.deleteAccount.bind(this);
  }

  private handleError(res: Response, err: unknown, state: string) {
    if (err instanceof AuthError) {
      return ApiResponse.failure(res, err.message, err.code, err.statusCode, state, err.data);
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

  getAccountAge(req: Request, res: Response) {
    const state = 'mechanic_account_age';
    try {
      const mechanic = req.authMechanic;
      if (!mechanic) {
        const { message, code } = ErrorCodeUtiles.INVALID_TOKEN;
        return ApiResponse.failure(res, message, code, 401, state);
      }

      return ApiResponse.success(
        res,
        this.accountService.getAccountAge(mechanic),
        'Account age retrieved successfully',
        'ACCOUNT_AGE_SUCCESS',
        200,
        state,
      );
    } catch (err) {
      return this.handleError(res, err, state);
    }
  }

  async deleteAccount(req: Request, res: Response) {
    const state = 'mechanic_account_delete';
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

      const { reason } = req.body || {};
      const trimmed = typeof reason === 'string' ? reason.trim() : '';

      if (!trimmed) {
        return ApiResponse.failure(res, 'reason is required', 'VALIDATION_ERROR', 400, state);
      }

      // Count code points, as Postgres does for varchar(n).
      if ([...trimmed].length > MAX_REASON_LENGTH) {
        return ApiResponse.failure(
          res,
          'reason must be at most 500 characters',
          'VALIDATION_ERROR',
          400,
          state,
        );
      }

      await this.accountService.deleteAccount(auth.sub, trimmed);

      return ApiResponse.success(
        res,
        undefined,
        'Account deleted successfully',
        'ACCOUNT_DELETE_SUCCESS',
        200,
        state,
      );
    } catch (err) {
      return this.handleError(res, err, state);
    }
  }
}
