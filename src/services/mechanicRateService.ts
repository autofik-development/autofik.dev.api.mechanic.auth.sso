import { Repository } from 'typeorm';
import { AppDataSource } from '../config';
import { Mechanic, MechanicRate, MechanicRatingLog } from '../entities';
import { AuthError, ErrorCodeUtiles } from '../utils';

export type RateMechanicInput = {
  mechanicId: string;
  userId: string;
  sosId: string;
  score: number;
  comment?: string;
};

const UNIQUE_VIOLATION = '23505';

export class MechanicRateService {
  private mechanicRepository: Repository<Mechanic>;
  private rateRepository: Repository<MechanicRate>;
  private ratingLogRepository: Repository<MechanicRatingLog>;

  constructor() {
    this.mechanicRepository = AppDataSource.getRepository(Mechanic);
    this.rateRepository = AppDataSource.getRepository(MechanicRate);
    this.ratingLogRepository = AppDataSource.getRepository(MechanicRatingLog);
  }

  async getRate(mechanicId: string): Promise<MechanicRate | null> {
    return await this.rateRepository.findOne({ where: { mechanicId } });
  }

  async rateMechanic(input: RateMechanicInput): Promise<MechanicRate> {
    const { mechanicId, userId, sosId, score, comment } = input;

    const mechanic = await this.mechanicRepository.findOne({ where: { id: mechanicId } });
    if (!mechanic) {
      throw new AuthError(
        ErrorCodeUtiles.MECHANIC_NOT_FOUND.code,
        ErrorCodeUtiles.MECHANIC_NOT_FOUND.statusCode,
        ErrorCodeUtiles.MECHANIC_NOT_FOUND.message,
      );
    }

    const existingLog = await this.ratingLogRepository.findOne({ where: { userId, sosId } });
    if (existingLog) {
      throw new AuthError(
        ErrorCodeUtiles.ALREADY_RATED.code,
        ErrorCodeUtiles.ALREADY_RATED.statusCode,
        ErrorCodeUtiles.ALREADY_RATED.message,
      );
    }

    return await AppDataSource.transaction(async (manager) => {
      const logRepo = manager.getRepository(MechanicRatingLog);
      const rateRepo = manager.getRepository(MechanicRate);

      try {
        await logRepo.save(logRepo.create({ mechanicId, userId, sosId, score, comment }));
      } catch (err) {
        if (this.isUniqueViolation(err)) {
          throw new AuthError(
            ErrorCodeUtiles.ALREADY_RATED.code,
            ErrorCodeUtiles.ALREADY_RATED.statusCode,
            ErrorCodeUtiles.ALREADY_RATED.message,
          );
        }
        throw err;
      }

      const rate =
        (await rateRepo.findOne({ where: { mechanicId } })) ??
        rateRepo.create({
          mechanicId,
          ratingCount: 0,
        });

      const prevCount = rate.ratingCount;
      const prevAvg = prevCount > 0 ? (rate.ratingAvg ?? 0) : 0;
      const newCount = prevCount + 1;
      const newAvg = (prevAvg * prevCount + score) / newCount;

      rate.ratingCount = newCount;
      rate.ratingAvg = Math.round(newAvg * 100) / 100;

      return await rateRepo.save(rate);
    });
  }

  private isUniqueViolation(err: unknown): boolean {
    return (
      typeof err === 'object' &&
      err !== null &&
      (err as { code?: string }).code === UNIQUE_VIOLATION
    );
  }
}
