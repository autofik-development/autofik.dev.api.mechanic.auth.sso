import { AppDataSource } from '../config';
import { MechanicVerifyToken } from '../entities';

export interface MechanicVerifyTokenResponse {
  uuid: string;
  deviceId: string;
  otpVerify: boolean;
  profileVerify: boolean;
  TokenStatus: string;
  isLogout: boolean;
  role?: string;
  serviceCode?: string;
  mechanicId?: string;
}

export class MechanicVerifyTokenService {
  private repo = AppDataSource.getRepository(MechanicVerifyToken);

  async findById(id: string): Promise<MechanicVerifyToken | null> {
    return await this.repo.findOne({
      where: { id },
      relations: { mechanic: true },
    });
  }

  async findByMechanicId(mechanicId: string): Promise<MechanicVerifyToken[]> {
    return await this.repo.find({
      where: { mechanicId },
    });
  }

  toResponse(token: MechanicVerifyToken | null): MechanicVerifyTokenResponse | null {
    if (!token) return null;
    return {
      uuid: token.mechanicId,
      deviceId: token.deviceId,
      otpVerify: token.otpVerified,
      profileVerify: token.profileVerified,
      TokenStatus: token.status,
      isLogout: token.isLogout,
      role: token.mechanic?.role,
    };
  }

  toResponseList(tokens: MechanicVerifyToken[]): MechanicVerifyTokenResponse[] {
    return tokens.map((t) => ({
      uuid: t.mechanicId,
      deviceId: t.deviceId,
      otpVerify: t.otpVerified,
      profileVerify: t.profileVerified,
      TokenStatus: t.status,
      isLogout: t.isLogout,
      role: t.mechanic?.role,
    }));
  }
}
