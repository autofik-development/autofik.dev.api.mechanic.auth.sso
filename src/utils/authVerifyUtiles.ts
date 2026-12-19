import { createRemoteJWKSet, errors as joseErrors, jwtVerify, type JWTVerifyGetKey } from 'jose';
import type { Request } from 'express';
import { UUID_RE } from './errorsUtiles';

const baseUrl = (process.env.AUTHENTIK_URL || '').replace(/\/$/, '');
const slug = process.env.AUTHENTIK_MECHANIC_FREELAND_APP_SLUG || '';

// The gateway calls verify-token / profile on every request, so the hot path
// must not wait on Authentik. The key set is held in memory and refetched only
// when it goes stale or a token names a kid we have not seen (key rotation),
// and concurrent requests share a single in-flight fetch — jwks-rsa's per-kid
// cache and 10-per-minute rate limit turned bursts into timeouts and 401s.
const JWKS_OPTIONS = {
  timeoutDuration: 5_000, // fail fast instead of hanging the caller
  cooldownDuration: 30_000, // min gap between refetches triggered by unknown kids
  cacheMaxAge: 24 * 60 * 60 * 1000, // signing keys rarely rotate
};

// Tolerates small clock drift between this host and Authentik, which would
// otherwise reject freshly issued tokens intermittently.
const CLOCK_TOLERANCE_SECONDS = 30;

type RemoteJwks = ReturnType<typeof createRemoteJWKSet>;
let jwks: RemoteJwks | undefined;

// Built lazily so a missing AUTHENTIK_URL fails the request, not the import.
function getJwks(): RemoteJwks {
  jwks ??= createRemoteJWKSet(new URL(`${baseUrl}/application/o/${slug}/jwks/`), JWKS_OPTIONS);
  return jwks;
}

// Thrown when the token could not be checked because Authentik's key set was
// unreachable — not because the token is bad. Middleware answers 503 for
// this (callers may retry) and 401 for everything else (callers must not).
export class AuthKeysUnavailableError extends Error {
  constructor(cause: unknown) {
    super(
      `Authentik signing keys unavailable: ${cause instanceof Error ? cause.message : String(cause)}`,
    );
    this.name = 'AuthKeysUnavailableError';
  }
}

export function isAuthKeysUnavailable(err: unknown): err is AuthKeysUnavailableError {
  return err instanceof AuthKeysUnavailableError;
}

// Wraps key lookup so infrastructure failures are told apart from token
// failures. An unknown kid is the token's fault (forged, or from another
// app), so it stays a token error.
const resolveKey: JWTVerifyGetKey = async (header, input) => {
  try {
    return await getJwks()(header, input);
  } catch (err) {
    if (err instanceof joseErrors.JWKSNoMatchingKey) throw err;
    if (err instanceof joseErrors.JWKSMultipleMatchingKeys) throw err;
    throw new AuthKeysUnavailableError(err);
  }
};

// Fetches the key set once at startup so the first requests after a deploy
// do not all wait on Authentik. Never throws: if Authentik is down at boot,
// keys are fetched on first use instead.
export async function warmAuthentikJwks(): Promise<void> {
  try {
    await getJwks().reload();
  } catch (err) {
    console.warn(
      '[warmAuthentikJwks] could not preload Authentik signing keys:',
      err instanceof Error ? err.message : err,
    );
  }
}

export async function verifyAuthentikJwt(
  token: string,
  audience?: string,
  issuer?: string,
): Promise<Record<string, unknown>> {
  const { payload } = await jwtVerify(token, resolveKey, {
    issuer: issuer || `${baseUrl}/application/o/${slug}/`,
    audience: audience || process.env.AUTHENTIK_MECHANIC_FREELAND_CLIENT_ID,
    clockTolerance: CLOCK_TOLERANCE_SECONDS,
  });
  return payload as Record<string, unknown>;
}

const defaultIssuer = () => `${baseUrl}/application/o/${slug}/`;

// For a token rejected on one of its claims, says what the token carried and
// what was expected. jose's message alone ("unexpected "iss" claim value")
// cannot tell a token from another Authentik application or hostname apart
// from a misconfigured AUTHENTIK_URL / AUTHENTIK_MECHANIC_FREELAND_APP_SLUG.
// Only iss, aud and exp are reported: never sub or preferred_username, which
// identify the mechanic. Undefined for any other failure (bad signature,
// Authentik unreachable). Assumes the default issuer and audience, as the
// auth middleware uses.
export function describeJwtClaimFailure(err: unknown): Record<string, unknown> | undefined {
  if (
    !(err instanceof joseErrors.JWTClaimValidationFailed) &&
    !(err instanceof joseErrors.JWTExpired)
  ) {
    return undefined;
  }
  const { claim, payload } = err;
  switch (claim) {
    case 'iss':
      return { claim, got: payload.iss, expected: defaultIssuer() };
    case 'aud':
      return {
        claim,
        got: payload.aud,
        expected: process.env.AUTHENTIK_MECHANIC_FREELAND_CLIENT_ID,
      };
    case 'exp': {
      if (typeof payload.exp !== 'number') return { claim };
      // rejectedAt is when the caller sent the expired token, so the line says
      // both when the token died and when it was still used, in one format:
      // expiredAt + expiredSecondsAgo = rejectedAt.
      const nowSeconds = Math.floor(Date.now() / 1000);
      return {
        claim,
        expiredAt: new Date(payload.exp * 1000).toISOString(),
        rejectedAt: new Date(nowSeconds * 1000).toISOString(),
        expiredSecondsAgo: nowSeconds - payload.exp,
      };
    }
    default:
      return { claim };
  }
}

const BACKCHANNEL_LOGOUT_EVENT = 'http://schemas.openid.net/event/backchannel-logout';
// Spec (OIDC Back-Channel Logout 1.0) says receivers SHOULD reject stale
// logout tokens; this is the replay window we accept.
const LOGOUT_TOKEN_MAX_AGE_SECONDS = 300;
const CLOCK_SKEW_SECONDS = 60;

// Verifies an OIDC back-channel logout_token: same JWKS/iss/aud verification
// as access tokens, plus the logout-token-specific claims — the `events`
// claim must contain the backchannel-logout member, `nonce` must be absent,
// `iat` must be fresh, and a `sub` or `sid` must identify what to log out.
// Throws on any violation.
export async function verifyLogoutToken(
  token: string,
  audience?: string,
  issuer?: string,
): Promise<Record<string, unknown>> {
  const payload = await verifyAuthentikJwt(token, audience, issuer);

  const events = payload.events as Record<string, unknown> | undefined;
  if (!events || !(BACKCHANNEL_LOGOUT_EVENT in events)) {
    throw new Error('logout_token is missing the backchannel-logout events claim');
  }
  if ('nonce' in payload) {
    throw new Error('logout_token must not contain a nonce claim');
  }
  const iat = typeof payload.iat === 'number' ? payload.iat : undefined;
  const now = Math.floor(Date.now() / 1000);
  if (!iat || now - iat > LOGOUT_TOKEN_MAX_AGE_SECONDS || iat - now > CLOCK_SKEW_SECONDS) {
    throw new Error('logout_token iat is missing, too old, or in the future');
  }
  if (!payload.sub && !payload.sid) {
    throw new Error('logout_token must contain a sub or sid claim');
  }

  return payload;
}

// Returns the Authorization bearer value when it is a JWT-shaped token, or
// undefined when the header is absent or carries the opaque session UUID.
// Callers that need "the access token the client presented, if any" (logout,
// token rotation) share this instead of re-implementing the regex.
export function extractNonUuidBearer(req: Request): string | undefined {
  const raw = (req.headers.authorization?.match(/^Bearer (.+)$/i) ?? [])[1] ?? '';
  return raw && !UUID_RE.test(raw) ? raw : undefined;
}
