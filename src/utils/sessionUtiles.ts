import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { getRedisClient } from '../config';

// Display timezone for user-facing timestamps. UTC+7 (Indochina Time) matches
// the OTP and profile timestamps elsewhere in the API.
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
// matches any live session for the mechanic and would resurrect the token.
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
// Our own logout flows delete the mechanic's Authentik sessions, which makes
// Authentik POST a back-channel logout_token right back at us. Without this
// flag that notification would revoke ALL of the mechanic's local sessions,
// silently turning per-device logout into logout-everywhere. The flag marks
// "we caused this" for a short window so the handler can ignore the echo.
//
// The window is a tradeoff: an admin-initiated termination arriving inside it
// is swallowed, and an Authentik retry landing after it escalates a
// per-device logout. 30s comfortably covers Authentik's immediate delivery
// while keeping the blind spot for real admin actions negligible.

const BCL_SUPPRESS_TTL_SECONDS = 30;

function bclSuppressKey(mechanicId: string): string {
  return `bcl:suppress:${mechanicId}`;
}

export async function suppressBackchannelLogout(
  mechanicId: string,
  ttlSeconds = BCL_SUPPRESS_TTL_SECONDS,
): Promise<void> {
  try {
    await withTimeout(getRedisClient().set(bclSuppressKey(mechanicId), '1', 'EX', ttlSeconds));
  } catch {
    // best-effort
  }
}

export async function isBackchannelLogoutSuppressed(mechanicId: string): Promise<boolean> {
  try {
    return (await withTimeout(getRedisClient().get(bclSuppressKey(mechanicId)))) !== null;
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
