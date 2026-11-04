import { Request, Response } from 'express';
import { UserVehicleService, UserService } from '../services';
import { AuthError, ErrorCodeUtiles, SessionServiceUtiles, ApiResponse } from '../utils';

export class UserVehicleController {
  private vehicleService = new UserVehicleService();
  private userService = new UserService();
  private sessionService = new SessionServiceUtiles();

  constructor() {
    this.listVehicles = this.listVehicles.bind(this);
    this.getVehicle = this.getVehicle.bind(this);
    this.createVehicle = this.createVehicle.bind(this);
    this.updateVehicle = this.updateVehicle.bind(this);
    this.deleteVehicle = this.deleteVehicle.bind(this);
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

  private formatVehicle(vehicle: Record<string, any> | null) {
    if (!vehicle) return null;
    const OFFSET_MS = 7 * 60 * 60 * 1000;
    const fmt = (d: Date | string | null | undefined) => {
      if (!d) return null;
      const date = d instanceof Date ? d : new Date(d);
      if (isNaN(date.getTime())) return null;
      return new Date(date.getTime() + OFFSET_MS).toISOString().replace('T', ' ').slice(0, 19);
    };
    const { ...rest } = vehicle;
    return { ...rest, createdAt: fmt(rest.createdAt), updatedAt: fmt(rest.updatedAt) };
  }

  private parseFuelType(value: unknown): string | undefined {
    if (typeof value === 'string') {
      return value;
    }
    return undefined;
  }

  private parseBoolean(value: unknown): boolean | undefined {
    if (typeof value === 'boolean') return value;
    if (typeof value === 'string') {
      const normalized = value.trim().toLowerCase();
      if (normalized === 'true') return true;
      if (normalized === 'false') return false;
    }
    return undefined;
  }

  async listVehicles(req: Request, res: Response) {
    const state = 'user_vehicle_list';
    try {
      const auth = req.auth;
      if (!auth)
        return ApiResponse.failure(
          res,
          ErrorCodeUtiles.INVALID_TOKEN.message,
          ErrorCodeUtiles.INVALID_TOKEN.code,
          401,
          state,
        );
      const vehicles = await this.vehicleService.listVehicles(auth.sub);
      return ApiResponse.success(
        res,
        { vehicles: vehicles.map((v) => this.formatVehicle(v)) },
        'Vehicles retrieved successfully',
        'VEHICLE_LIST_SUCCESS',
        200,
        state,
      );
    } catch (err) {
      return this.handleError(res, err, state);
    }
  }

  async getVehicle(req: Request, res: Response) {
    const state = 'user_vehicle_get';
    try {
      const auth = req.auth;
      if (!auth)
        return ApiResponse.failure(
          res,
          ErrorCodeUtiles.INVALID_TOKEN.message,
          ErrorCodeUtiles.INVALID_TOKEN.code,
          401,
          state,
        );
      const vehicle = await this.vehicleService.getVehicle(String(req.params.id), auth.sub);
      return ApiResponse.success(
        res,
        { vehicle: this.formatVehicle(vehicle) },
        'Vehicle retrieved successfully',
        'VEHICLE_GET_SUCCESS',
        200,
        state,
      );
    } catch (err) {
      return this.handleError(res, err, state);
    }
  }

  async createVehicle(req: Request, res: Response) {
    const state = 'user_vehicle_create';
    try {
      const auth = req.auth;
      if (!auth)
        return ApiResponse.failure(
          res,
          ErrorCodeUtiles.INVALID_TOKEN.message,
          ErrorCodeUtiles.INVALID_TOKEN.code,
          401,
          state,
        );
      const { carBrand, carModel, carModelYear, fuelType, licensePlate, isActive } = req.body || {};
      const uploadedFile = (req as any).file as Express.Multer.File | undefined;

      let image: string | undefined;
      if (uploadedFile) {
        try {
          image = await this.vehicleService.uploadNewVehicleImage(
            auth.sub,
            uploadedFile.buffer,
            uploadedFile.mimetype,
            uploadedFile.originalname,
          );
        } catch (uploadErr) {
          console.error('[createVehicle] Minio upload failed:', uploadErr);
          return ApiResponse.error(
            res,
            uploadErr instanceof Error ? uploadErr.message : 'Failed to upload vehicle image',
            'UPLOAD_ERROR',
            500,
            undefined,
            state,
          );
        }
      }

      const vehicle = await this.vehicleService.createVehicle(auth.sub, {
        carBrand: carBrand ? String(carBrand) : undefined,
        carModel: carModel ? String(carModel) : undefined,
        carModelYear: carModelYear ? String(carModelYear) : undefined,
        fuelType: this.parseFuelType(fuelType),
        licensePlate: licensePlate ? String(licensePlate) : undefined,
        image,
        isActive: this.parseBoolean(isActive),
      });

      const isNowVerified = await this.userService.ensureVerificationRecord(auth.sub);
      if (isNowVerified) {
        await this.sessionService.updateProfileVerify(auth.sessionId, true);
      } else {
        await this.sessionService.updateProfileVerify(auth.sessionId, false);
      }

      return ApiResponse.success(
        res,
        { vehicle: this.formatVehicle(vehicle) },
        'Vehicle created successfully',
        'VEHICLE_CREATE_SUCCESS',
        201,
        state,
      );
    } catch (err) {
      return this.handleError(res, err, state);
    }
  }

  async updateVehicle(req: Request, res: Response) {
    const state = 'user_vehicle_update';
    try {
      const auth = req.auth;
      if (!auth)
        return ApiResponse.failure(
          res,
          ErrorCodeUtiles.INVALID_TOKEN.message,
          ErrorCodeUtiles.INVALID_TOKEN.code,
          401,
          state,
        );
      const { carBrand, carModel, carModelYear, fuelType, licensePlate, isActive } = req.body || {};
      const uploadedFile = (req as any).file as Express.Multer.File | undefined;
      const vehicleId = String(req.params.id);

      let image: string | undefined;
      if (uploadedFile) {
        try {
          image = await this.vehicleService.replaceVehicleImage(
            vehicleId,
            auth.sub,
            uploadedFile.buffer,
            uploadedFile.mimetype,
            uploadedFile.originalname,
          );
        } catch (uploadErr) {
          if (uploadErr instanceof AuthError) {
            return this.handleError(res, uploadErr, state);
          }
          console.error('[updateVehicle] Minio upload failed:', uploadErr);
          return ApiResponse.error(
            res,
            uploadErr instanceof Error ? uploadErr.message : 'Failed to upload vehicle image',
            'UPLOAD_ERROR',
            500,
            undefined,
            state,
          );
        }
      }

      const vehicle = await this.vehicleService.updateVehicle(vehicleId, auth.sub, {
        carBrand: carBrand ? String(carBrand) : undefined,
        carModel: carModel ? String(carModel) : undefined,
        carModelYear: carModelYear ? String(carModelYear) : undefined,
        fuelType: this.parseFuelType(fuelType),
        licensePlate: licensePlate ? String(licensePlate) : undefined,
        image,
        isActive: this.parseBoolean(isActive),
      });
      return ApiResponse.success(
        res,
        { vehicle: this.formatVehicle(vehicle) },
        'Vehicle updated successfully',
        'VEHICLE_UPDATE_SUCCESS',
        200,
        state,
      );
    } catch (err) {
      return this.handleError(res, err, state);
    }
  }

  async deleteVehicle(req: Request, res: Response) {
    const state = 'user_vehicle_delete';
    try {
      const auth = req.auth;
      if (!auth)
        return ApiResponse.failure(
          res,
          ErrorCodeUtiles.INVALID_TOKEN.message,
          ErrorCodeUtiles.INVALID_TOKEN.code,
          401,
          state,
        );
      await this.vehicleService.deleteVehicle(String(req.params.id), auth.sub);

      const isNowVerified = await this.userService.ensureVerificationRecord(auth.sub);
      await this.sessionService.updateProfileVerify(auth.sessionId, isNowVerified);

      res.status(204).end();
      return;
    } catch (err) {
      return this.handleError(res, err, state);
    }
  }
}
