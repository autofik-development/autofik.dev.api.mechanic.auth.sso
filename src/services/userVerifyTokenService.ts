import { AppDataSource } from '../config';
import { VerifyToken } from '../entities';

export interface VerifyTokenResponse {
  uuid: string;
  deviceId: string;
  otpVerify: boolean;
  profileVerify: boolean;
  TokenStatus: string;
  isLogout: boolean;
  role?: string;
  serviceCode?: string;
  userId?: string;
}

export class UserVerifyTokenService {
  private repo = AppDataSource.getRepository(VerifyToken);

  async findById(id: string): Promise<VerifyToken | null> {
    return await this.repo.findOne({
      where: { id },
      relations: { user: true },
    });
  }

  async findByUserId(userId: string): Promise<VerifyToken[]> {
    return await this.repo.find({
      where: { userId },
    });
  }

  async findAll(): Promise<VerifyToken[]> {
    return await this.repo.find({ relations: { user: true } });
  }

  toResponse(token: VerifyToken | null): VerifyTokenResponse | null {
    if (!token) return null;
    return {
      uuid: token.userId,
      deviceId: token.deviceId,
      otpVerify: token.otpVerify,
      profileVerify: token.profileVerify,
      TokenStatus: token.status,
      isLogout: token.isLogout,
      role: token.user?.role,
    };
  }

  toResponseList(tokens: VerifyToken[]): VerifyTokenResponse[] {
    return tokens.map((t) => ({
      uuid: t.userId,
      deviceId: t.deviceId,
      otpVerify: t.otpVerify,
      profileVerify: t.profileVerify,
      TokenStatus: t.status,
      isLogout: t.isLogout,
      role: t.user?.role,
    }));
  }
}
