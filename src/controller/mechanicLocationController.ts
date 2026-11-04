import { Request, Response } from 'express';
import { MechanicLocationService } from '../services';
import { AuthError, ApiResponse } from '../utils';

export class MechanicLocationController {
  private locationService = new MechanicLocationService();

  constructor() {
    this.updateLocation = this.updateLocation.bind(this);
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

  async updateLocation(req: Request, res: Response) {
    const state = 'mechanic_location_update';
    try {
      const auth = req.auth;
      const { latitude, longitude, address } = req.body || {};

      const isValidLatitude = typeof latitude === 'number' && latitude >= -90 && latitude <= 90;
      const isValidLongitude =
        typeof longitude === 'number' && longitude >= -180 && longitude <= 180;

      if (!isValidLatitude || !isValidLongitude) {
        return ApiResponse.failure(
          res,
          'A valid latitude (-90 to 90) and longitude (-180 to 180) are required',
          'INVALID_LOCATION',
          400,
          state,
        );
      }

      const updates: { latitude: number; longitude: number; address?: string } = {
        latitude,
        longitude,
      };

      if (typeof address === 'string') {
        updates.address = address;
      }

      await this.locationService.updateLocation(auth!.sub, updates);

      return ApiResponse.success(
        res,
        undefined,
        'Location updated successfully',
        'LOCATION_UPDATE_SUCCESS',
        200,
        state,
      );
    } catch (err) {
      return this.handleError(res, err, state);
    }
  }
}
