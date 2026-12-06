import { Request, Response } from 'express';
import { MechanicRateService } from '../services';
import { ApiResponse, AuthError, UUID_RE } from '../utils';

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
      const customerId = req.params.customerId;
      const { mechanicId, score, comment } = req.body || {};

      if (
        typeof customerId !== 'string' ||
        !UUID_RE.test(customerId) ||
        typeof mechanicId !== 'string' ||
        !UUID_RE.test(mechanicId)
      ) {
        return ApiResponse.failure(
          res,
          'Valid customerId and mechanicId are required',
          'VALIDATION_ERROR',
          400,
          state,
        );
      }

      if (!Number.isInteger(score) || score < 1 || score > 5) {
        return ApiResponse.failure(
          res,
          'score must be an integer from 1 to 5',
          'VALIDATION_ERROR',
          400,
          state,
        );
      }

      if (comment !== undefined && typeof comment !== 'string') {
        return ApiResponse.failure(res, 'comment must be a string', 'VALIDATION_ERROR', 400, state);
      }

      const rate = await this.rateService.rateMechanic({
        mechanicId,
        userId: customerId,
        score,
        ...(comment !== undefined ? { comment } : {}),
      });

      return ApiResponse.success(
        res,
        rate,
        'Rating submitted successfully',
        'MECHANIC_RATING_SUCCESS',
        201,
        state,
      );
    } catch (err) {
      return this.handleError(res, err, state);
    }
  }
}
