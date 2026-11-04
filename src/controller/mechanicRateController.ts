import { Request, Response } from 'express';
import { MechanicRateService } from '../services';
import { AuthError, ErrorCodeUtiles, ApiResponse } from '../utils';

export class MechanicRateController {
  private rateService = new MechanicRateService();

  constructor() {
    this.rateMechanic = this.rateMechanic.bind(this);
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

  async rateMechanic(req: Request, res: Response) {
    const state = 'mechanic_rate_create';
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

      const { mechanic_id, sos_id, score, comment } = req.body || {};

      if (!mechanic_id || typeof mechanic_id !== 'string') {
        return ApiResponse.failure(res, 'mechanic_id is required', 'VALIDATION_ERROR', 400, state);
      }

      if (!sos_id || typeof sos_id !== 'string') {
        return ApiResponse.failure(res, 'sos_id is required', 'VALIDATION_ERROR', 400, state);
      }

      const numericScore = Number(score);
      if (!Number.isInteger(numericScore) || numericScore < 1 || numericScore > 5) {
        return ApiResponse.failure(
          res,
          'score must be an integer between 1 and 5',
          'VALIDATION_ERROR',
          400,
          state,
        );
      }

      const rate = await this.rateService.rateMechanic({
        mechanicId: mechanic_id,
        userId: auth.sub,
        sosId: sos_id,
        score: numericScore,
        comment: comment ? String(comment) : undefined,
      });

      return ApiResponse.success(
        res,
        {
          mechanicId: rate.mechanicId,
          ratingAvg: rate.ratingAvg,
          ratingCount: rate.ratingCount,
        },
        'Mechanic rated successfully',
        'MECHANIC_RATE_SUCCESS',
        201,
        state,
      );
    } catch (err) {
      return this.handleError(res, err, state);
    }
  }
}
