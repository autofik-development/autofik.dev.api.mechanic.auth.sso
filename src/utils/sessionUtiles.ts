import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { MoreThan, Repository } from 'typeorm';
import { AppDataSource, getRedisClient } from '../config';
import { User, VerifyToken } from '../entities';
import { TokenStatus } from '../enum';

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

// Display timezone for user-facing timestamps. UTC+7 (Indochina Time) matches
// the OTP, profile, and vehicle timestamps elsewhere in the API.
const LOCAL_TZ_OFFSET_MS = 7 * 60 * 60 * 1000;

// Wire format for token/session expiry timestamps ("YYYY-MM-DD HH:mm:ss" in
// UTC+7, no suffix) — documented in openapi.yaml; change both together.
export function formatLocalTimestamp(date: Date): string {
  return new Date(date.getTime() + LOCAL_TZ_OFFSET_MS).toISOString().replace('T', ' ').slice(0, 19);
}

// ── Access-token → session binding ──────────────────────────────────────────
// JWT verification in requireAuth is stateless, so on its own an access token
// stays usable until expiry even after its session is revoked. These Redis
// mappings tie each issued token to the exact session that minted it, letting
// the middleware reject a token the moment its session dies (logout) or it is
// superseded (profile-update rotation). All operations are best-effort with a
// short timeout: if Redis is unavailable the middleware falls back to the
// legacy any-live-session check instead of failing auth entirely.

export const ACCESS_TOKEN_REVOKED = 'revoked';

// Only used when a binding key carries no usable TTL. Matches Authentik's
// current 1h access-token lifetime plus a minute of margin; the normal path
// derives the real value from the key itself.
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
    // Forward: AT hash → sessionId (used by requireAuth)
    // Reverse: sessionId → AT key (used by issueTokens to revoke the old AT on re-login)
    await withTimeout(
      Promise.all([
        redis.set(atKey, sessionId, 'EX', ttl),
        redis.set(sessionAtPointerKey(sessionId), atKey, 'EX', ttl),
      ]),
    );
  } catch {
    // best-effort — middleware falls back to the legacy session check
  }
}

export async function markAccessTokenRevoked(
  accessToken: string,
  ttlSeconds?: number,
): Promise<void> {
  // The mark must outlive the token's signature validity, or a revoked token
  // comes back to life once the Redis key expires. Authentik token lifetime
  // is IdP-configured (currently 1h), so derive the TTL from the token's own
  // exp claim; 35 minutes is only the fallback for undecodable tokens.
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
  } catch {
    // best-effort
  }
}

export async function resolveAccessTokenSession(accessToken: string): Promise<string | null> {
  try {
    return await withTimeout(getRedisClient().get(accessTokenKey(accessToken)));
  } catch {
    return null;
  }
}

// Kills the access token currently bound to `sessionId`, reached via the
// reverse pointer so the caller never needs the token value. Used wherever a
// session mints a replacement token — refresh and re-login — because the
// superseded token is otherwise still signature-valid and still bound to a
// live session, so requireAuth would keep honouring it until its own exp.
//
// Must run BEFORE bindAccessTokenToSession: the pointer holds one key, and
// binding overwrites it. Called after, this would revoke the new token.
//
// The old key is set to the revoked sentinel rather than deleted — a missing
// binding drops requireAuth into its legacy preferred_username fallback, which
// matches any live session for the user and would resurrect the token.
//
// The sentinel has to outlive the token it revokes, or the token comes back
// once the key expires. This function never sees the token value (only its
// hash), so it cannot read the `exp` claim the way markAccessTokenRevoked does.
// Instead it inherits the binding key's own remaining TTL: bindAccessTokenToSession
// created it with the token's lifetime + 60s, so it already encodes the answer
// and stays correct if the IdP's configured token validity ever changes.
export async function revokeBoundAccessToken(sessionId: string): Promise<void> {
  try {
    const redis = getRedisClient();
    const pointer = sessionAtPointerKey(sessionId);
    const atKey = await withTimeout(redis.get(pointer));
    if (!atKey) return;
    // Negative means no TTL (-1) or already gone (-2); fall back to the 1h-token
    // assumption rather than writing a key that never expires.
    const remaining = await withTimeout(redis.ttl(atKey));
    const ttl = remaining > 0 ? remaining : ACCESS_TOKEN_REVOKED_FALLBACK_TTL;
    await withTimeout(redis.set(atKey, ACCESS_TOKEN_REVOKED, 'EX', ttl));
    await withTimeout(redis.del(pointer));
  } catch (err) {
    // Best-effort: the session-row status/existence check in requireAuth still
    // covers logout and re-login, so only the refresh overlap widens. Logged
    // because this is the one path where silence means a token that should be
    // dead is still live.
    console.warn('[revokeBoundAccessToken] Failed to revoke superseded access token', {
      err,
      sessionId,
    });
  }
}

// ── Authentik access-token row tracking ─────────────────────────────────────
// An OAuth2 refresh grant mints a new access token without removing the old
// one, so Authentik's token list grows by one row per refresh. Deleting the old
// row needs its primary key, and nothing in the token response carries it — so
// each mint records the pk it produced against its session, and the next
// refresh deletes what the previous one recorded.
//
// Kept in Redis rather than on the session row: it is disposable bookkeeping
// that should expire with the token it names, not schema. A pk is an opaque
// row id, not a credential, so this stores no secret.

function sessionTokenPkKey(sessionId: string): string {
  return `session:atpk:${sessionId}`;
}

export async function rememberAuthentikTokenPk(
  sessionId: string,
  pk: number,
  ttlSeconds: number,
): Promise<void> {
  try {
    await withTimeout(
      getRedisClient().set(sessionTokenPkKey(sessionId), String(pk), 'EX', ttlSeconds + 60),
    );
  } catch {
    // best-effort — a forgotten pk costs one stale row in Authentik, nothing more
  }
}

// Reads and clears in one step: a pk is only ever consumed to delete its row,
// and leaving it behind would risk a later refresh deleting an already-deleted
// pk that Authentik may since have reassigned.
export async function takeAuthentikTokenPk(sessionId: string): Promise<number | null> {
  try {
    const redis = getRedisClient();
    const key = sessionTokenPkKey(sessionId);
    const raw = await withTimeout(redis.get(key));
    if (!raw) return null;
    await withTimeout(redis.del(key));
    const pk = Number(raw);
    return Number.isInteger(pk) ? pk : null;
  } catch {
    return null;
  }
}

// ── Back-channel logout self-suppression ────────────────────────────────────
// Our own logout flows delete the user's Authentik sessions, which makes
// Authentik POST a back-channel logout_token right back at us. Without this
// flag that notification would revoke ALL of the user's local sessions,
// silently turning per-device logout into logout-everywhere. The flag marks
// "we caused this" for a short window so the handler can ignore the echo.
//
// The window is a tradeoff: an admin-initiated termination arriving inside it
// is swallowed, and an Authentik retry landing after it escalates a
// per-device logout. 30s comfortably covers Authentik's immediate delivery
// while keeping the blind spot for real admin actions negligible.

const BCL_SUPPRESS_TTL_SECONDS = 30;

function bclSuppressKey(userId: string): string {
  return `bcl:suppress:${userId}`;
}

export async function suppressBackchannelLogout(
  userId: string,
  ttlSeconds = BCL_SUPPRESS_TTL_SECONDS,
): Promise<void> {
  try {
    await withTimeout(getRedisClient().set(bclSuppressKey(userId), '1', 'EX', ttlSeconds));
  } catch {
    // best-effort
  }
}

export async function isBackchannelLogoutSuppressed(userId: string): Promise<boolean> {
  try {
    return (await withTimeout(getRedisClient().get(bclSuppressKey(userId)))) !== null;
  } catch {
    return false;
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

export class SessionServiceUtiles {
  private repo: Repository<VerifyToken>;
  private userRepo: Repository<User>;

  constructor() {
    this.repo = AppDataSource.getRepository(VerifyToken);
    this.userRepo = AppDataSource.getRepository(User);
  }

  async issueTokens(
    user: User,
    deviceId: string,
    oauthRefreshToken: string,
    authentikToken: string,
    opts?: { profileVerify?: boolean; expiresIn?: number; authentikSessionUuid?: string },
  ): Promise<IssuedTokens> {
    // Revoke the bound access token of any session being replaced so the old
    // AT is rejected even via the legacy fallback when Redis was unavailable at
    // the moment of re-login. Best-effort: if Redis is down the forward binding
    // (AT hash → sessionId) will also be unresolvable, so the legacy fallback
    // is the only risk path — acceptable given the narrow Redis-down window.
    try {
      const old = await this.repo.find({ where: { userId: user.id, deviceId } });
      await Promise.all(old.map((s) => revokeBoundAccessToken(s.id)));
    } catch (err) {
      console.warn('[issueTokens] Failed to revoke old access token on re-login (best-effort)', {
        err,
        userId: user.id,
        deviceId,
      });
    }
    await this.repo.delete({ userId: user.id, deviceId });

    // Capture the OIDC claims from the freshly minted token. Back-channel
    // logout_tokens identify their target only by `sub` (hashed user id, not
    // queryable via the Authentik API) and `sid` (this login's Authentik
    // session) — storing both at issue time is the only reliable mapping.
    let claims: { sub?: string; sid?: string } | null = null;
    try {
      claims = jwt.decode(authentikToken) as { sub?: string; sid?: string } | null;
    } catch (err) {
      console.warn(
        '[issueTokens] Failed to decode Authentik token for sid/sub capture (best-effort)',
        { err },
      );
    }

    const record = this.repo.create({ userId: user.id, deviceId });
    record.refreshToken = oauthRefreshToken;
    record.authentikSid = claims?.sid ?? null;
    record.authentikSessionUuid = opts?.authentikSessionUuid ?? null;
    record.otpVerify = true;
    record.profileVerify = opts?.profileVerify ?? false;
    record.status =
      record.otpVerify && record.profileVerify ? TokenStatus.SUCCESS : TokenStatus.UNAUTH;
    record.expiresAt = new Date(Date.now() + SESSION_TTL_MS);

    const saved = await this.repo.save(record);

    if (claims?.sub && user.authentikSub !== claims.sub) {
      try {
        await this.userRepo.update(user.id, { authentikSub: claims.sub });
      } catch {
        // best-effort — back-channel logout falls back to a warn-and-skip
      }
    }

    const expiresInSeconds = opts?.expiresIn ?? 30 * 60;
    await bindAccessTokenToSession(authentikToken, saved.id, expiresInSeconds);

    return {
      accessToken: authentikToken,
      accessTokenExpiresAt: formatLocalTimestamp(new Date(Date.now() + expiresInSeconds * 1000)),
      sessionId: saved.id,
      sessionExpiresAt: formatLocalTimestamp(record.expiresAt as Date),
    };
  }

  async findByUserAndDevice(userId: string, deviceId: string): Promise<VerifyToken | null> {
    return await this.repo.findOne({ where: { userId, deviceId } });
  }

  // Deliberately unfiltered by status: callers must distinguish "sid belongs
  // to an already-revoked session" (stale notification — ignore) from "sid
  // never seen" (token predates sid capture — broader fallback applies).
  async findByAuthentikSid(authentikSid: string): Promise<VerifyToken | null> {
    return await this.repo.findOne({ where: { authentikSid } });
  }

  async findById(sessionId: string): Promise<VerifyToken | null> {
    return await this.repo.findOne({
      where: { id: sessionId, status: TokenStatus.SUCCESS, expiresAt: MoreThan(new Date()) },
      relations: { user: true },
    });
  }

  async setProfileVerified(sessionId: string): Promise<void> {
    await this.repo.update(sessionId, { profileVerify: true });
    await this.reapplyStatus(sessionId);
  }

  async updateProfileVerify(sessionId: string, profileVerify: boolean): Promise<void> {
    await this.repo.update(sessionId, { profileVerify });
    await this.reapplyStatus(sessionId);
  }

  private async reapplyStatus(sessionId: string): Promise<void> {
    const current = await this.repo.findOne({ where: { id: sessionId } });
    if (!current) return;
    const next =
      current.otpVerify && current.profileVerify ? TokenStatus.SUCCESS : TokenStatus.UNAUTH;
    if (current.status !== next) {
      await this.repo.update(sessionId, { status: next });
    }
  }

  async updateRefreshToken(sessionId: string, newRefreshToken: string): Promise<void> {
    await this.repo.update(sessionId, { refreshToken: newRefreshToken });
  }

  // Keeps verify_token.authentik_sid aligned with the newest access token for
  // this session. On refresh the sid is normally stable, but once the
  // underlying Authentik session self-expires a refreshed token can carry a
  // different sid — without this, a later back-channel notification would stop
  // matching by sid and fall back to user-wide revocation. Best-effort: a
  // decode failure leaves the stored sid unchanged.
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

  async revokeAllForUser(userId: string): Promise<void> {
    await this.repo.update(
      { userId, status: TokenStatus.SUCCESS },
      { status: TokenStatus.UNAUTH, refreshToken: null, isLogout: true },
    );
  }
}
