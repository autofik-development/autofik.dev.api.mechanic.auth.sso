import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { MoreThan, Repository } from 'typeorm';
import { AppDataSource, getRedisClient } from '../config';
import { Mechanic, MechanicVerifyToken } from '../entities';
import { TokenStatus } from '../enum';

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const LOCAL_TZ_OFFSET_MS = 7 * 60 * 60 * 1000;

export function formatLocalTimestamp(date: Date): string {
  return new Date(date.getTime() + LOCAL_TZ_OFFSET_MS).toISOString().replace('T', ' ').slice(0, 19);
}

export const ACCESS_TOKEN_REVOKED = 'revoked';
const ACCESS_TOKEN_REVOKED_FALLBACK_TTL = 3660;

function accessTokenKey(accessToken: string): string {
  return `session:at:${crypto.createHash('sha256').update(accessToken).digest('hex')}`;
}

function sessionAtPointerKey(sessionId: string): string {
  return `session:sid:${sessionId}`;
}

function withTimeout<T>(promise: Promise<T>, ms = 300): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error('redis timeout')), ms).unref?.(),
    ),
  ]);
}

export async function bindAccessTokenToSession(
  accessToken: string,
  sessionId: string,
  ttlSeconds: number,
): Promise<void> {
  const atKey = accessTokenKey(accessToken);
  const ttl = ttlSeconds + 60;
  try {
    const redis = getRedisClient();
    await withTimeout(
      Promise.all([
        redis.set(atKey, sessionId, 'EX', ttl),
        redis.set(sessionAtPointerKey(sessionId), atKey, 'EX', ttl),
      ]),
    );
  } catch (error) {
    console.warn('Failed to bind access token to session', {
      error,
      accessToken,
      sessionId,
    });
  }
}

export async function markAccessTokenRevoked(
  accessToken: string,
  ttlSeconds?: number,
): Promise<void> {
  let ttl = ttlSeconds;
  if (!ttl) {
    const exp = (jwt.decode(accessToken) as { exp?: number } | null)?.exp;
    const remaining = exp ? exp - Math.ceil(Date.now() / 1000) : 0;
    ttl = remaining > 0 ? remaining + 60 : 35 * 60;
  }
  try {
    await withTimeout(
      getRedisClient().set(accessTokenKey(accessToken), ACCESS_TOKEN_REVOKED, 'EX', ttl),
    );
  } catch (error) {
    console.warn('Failed to mark access token as revoked', {
      error,
      accessToken,
    });
  }
}

export async function resolveAccessTokenSession(accessToken: string): Promise<string | null> {
  try {
    return await withTimeout(getRedisClient().get(accessTokenKey(accessToken)));
  } catch {
    return null;
  }
}

export async function revokeBoundAccessToken(sessionId: string): Promise<void> {
  try {
    const redis = getRedisClient();
    const pointer = sessionAtPointerKey(sessionId);
    const atKey = await withTimeout(redis.get(pointer));
    if (!atKey) return;
    const remaining = await withTimeout(redis.ttl(atKey));
    const ttl = remaining > 0 ? remaining : ACCESS_TOKEN_REVOKED_FALLBACK_TTL;
    await withTimeout(redis.set(atKey, ACCESS_TOKEN_REVOKED, 'EX', ttl));
    await withTimeout(redis.del(pointer));
  } catch (err) {
    console.warn('[revokeBoundAccessToken] Failed to revoke superseded access token', {
      err,
      sessionId,
    });
  }
}

export interface AccessTokenPayload {
  sub: string;
  deviceId: string;
  role: string;
  sessionId: string;
}

export interface IssuedTokens {
  accessToken: string;
  accessTokenExpiresAt: string;
  sessionId: string;
  sessionExpiresAt: string;
}

export class MechanicSessionServiceUtiles {
  private repo: Repository<MechanicVerifyToken>;
  private mechanicRepo: Repository<Mechanic>;

  constructor() {
    this.repo = AppDataSource.getRepository(MechanicVerifyToken);
    this.mechanicRepo = AppDataSource.getRepository(Mechanic);
  }

  async issueTokens(
    mechanic: Mechanic,
    deviceId: string,
    oauthRefreshToken: string,
    authentikToken: string,
    opts?: { profileVerify?: boolean; expiresIn?: number; authentikSessionUuid?: string },
  ): Promise<IssuedTokens> {
    try {
      const old = await this.repo.find({ where: { mechanicId: mechanic.id, deviceId } });
      await Promise.all(old.map((s) => revokeBoundAccessToken(s.id)));
    } catch (err) {
      console.warn('[issueTokens] Failed to revoke old access token on re-login (best-effort)', {
        err,
        mechanicId: mechanic.id,
        deviceId,
      });
    }
    await this.repo.delete({ mechanicId: mechanic.id, deviceId });

    let claims: { sub?: string; sid?: string } | null = null;
    try {
      claims = jwt.decode(authentikToken) as { sub?: string; sid?: string } | null;
    } catch (err) {
      console.warn(
        '[issueTokens] Failed to decode Authentik token for sid/sub capture (best-effort)',
        { err },
      );
    }

    const record = this.repo.create({ mechanicId: mechanic.id, deviceId });
    record.refreshToken = oauthRefreshToken;
    record.authentikSid = claims?.sid ?? null;
    record.authentikSessionUuid = opts?.authentikSessionUuid ?? null;
    record.otpVerified = true;
    record.profileVerified = opts?.profileVerify ?? false;
    record.status =
      record.otpVerified && record.profileVerified ? TokenStatus.SUCCESS : TokenStatus.UNAUTH;
    record.expiresAt = new Date(Date.now() + SESSION_TTL_MS);

    const saved = await this.repo.save(record);

    const expiresInSeconds = opts?.expiresIn ?? 30 * 60;
    await bindAccessTokenToSession(authentikToken, saved.id, expiresInSeconds);

    return {
      accessToken: authentikToken,
      accessTokenExpiresAt: formatLocalTimestamp(new Date(Date.now() + expiresInSeconds * 1000)),
      sessionId: saved.id,
      sessionExpiresAt: formatLocalTimestamp(record.expiresAt as Date),
    };
  }

  async findByMechanicAndDevice(
    mechanicId: string,
    deviceId: string,
  ): Promise<MechanicVerifyToken | null> {
    return await this.repo.findOne({ where: { mechanicId, deviceId } });
  }

  async findByAuthentikSid(authentikSid: string): Promise<MechanicVerifyToken | null> {
    return await this.repo.findOne({ where: { authentikSid } });
  }

  async findById(sessionId: string): Promise<MechanicVerifyToken | null> {
    return await this.repo.findOne({
      where: { id: sessionId, status: TokenStatus.SUCCESS, expiresAt: MoreThan(new Date()) },
      relations: { mechanic: true },
    });
  }

  async setProfileVerified(sessionId: string): Promise<void> {
    await this.repo.update(sessionId, { profileVerified: true });
    await this.reapplyStatus(sessionId);
  }

  async updateProfileVerify(sessionId: string, profileVerified: boolean): Promise<void> {
    await this.repo.update(sessionId, { profileVerified });
    await this.reapplyStatus(sessionId);
  }

  private async reapplyStatus(sessionId: string): Promise<void> {
    const current = await this.repo.findOne({ where: { id: sessionId } });
    if (!current) return;
    const next =
      current.otpVerified && current.profileVerified ? TokenStatus.SUCCESS : TokenStatus.UNAUTH;
    if (current.status !== next) {
      await this.repo.update(sessionId, { status: next });
    }
  }

  async updateRefreshToken(sessionId: string, newRefreshToken: string): Promise<void> {
    await this.repo.update(sessionId, { refreshToken: newRefreshToken });
  }

  async syncAuthentikSid(sessionId: string, accessToken: string): Promise<void> {
    let sid: string | undefined;
    try {
      sid = (jwt.decode(accessToken) as { sid?: string } | null)?.sid;
    } catch {
      return;
    }
    if (sid) {
      await this.repo.update(sessionId, { authentikSid: sid });
    }
  }

  async extendExpiry(sessionId: string): Promise<Date> {
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
    await this.repo.update(sessionId, { expiresAt });
    return expiresAt;
  }

  async revoke(sessionId: string): Promise<void> {
    await this.repo.update(sessionId, {
      status: TokenStatus.UNAUTH,
      refreshToken: null,
      isLogout: true,
    });
  }

  async revokeAllForMechanic(mechanicId: string): Promise<void> {
    await this.repo.update(
      { mechanicId, status: TokenStatus.SUCCESS },
      { status: TokenStatus.UNAUTH, refreshToken: null, isLogout: true },
    );
  }

  async setProfileVerifiedForAllActive(mechanicId: string): Promise<void> {
    await this.repo.update({ mechanicId }, { profileVerified: true, status: TokenStatus.SUCCESS });
  }
}
