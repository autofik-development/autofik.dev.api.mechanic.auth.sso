import jwt from 'jsonwebtoken';
import jwksRsa from 'jwks-rsa';
import type { Request } from 'express';
import { UUID_RE } from './errorsUtiles';

const baseUrl = (process.env.AUTHENTIK_URL || '').replace(/\/$/, '');
const slug = process.env.AUTHENTIK_APP_SLUG || 'authentik-user';
const mechanicSlug = process.env.AUTHENTIK_MECHANIC_FREELAND_APP_SLUG || '';

// Signing keys are cached per kid. jwks-rsa's default 10 minutes meant a
// JWKS download from Authentik, over the public internet, every 10 minutes,
// and every token check on the pod waited for it: the gateway saw that as
// verify-token / profile timing out. A rotated key has a new kid, so it is
// still fetched the first time a token signed with it shows up.
const JWKS_CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const jwksClient = jwksRsa({
  jwksUri: `${baseUrl}/application/o/${slug}/jwks/`,
  cache: true,
  cacheMaxAge: JWKS_CACHE_MAX_AGE_MS,
  rateLimit: true,
});

const mechanicJwksClient = mechanicSlug
  ? jwksRsa({
      jwksUri: `${baseUrl}/application/o/${mechanicSlug}/jwks/`,
      cache: true,
      cacheMaxAge: JWKS_CACHE_MAX_AGE_MS,
      rateLimit: true,
    })
  : null;

export async function verifyAuthentikJwt(
  token: string,
  audience?: string,
  issuer?: string,
): Promise<Record<string, unknown>> {
  const decoded = jwt.decode(token, { complete: true });
  const kid = (decoded?.header as jwt.JwtHeader)?.kid;

  const expectedIssuer = issuer || `${baseUrl}/application/o/${slug}/`;
  const client =
    mechanicJwksClient && issuer?.startsWith(`${baseUrl}/application/o/${mechanicSlug}/`)
      ? mechanicJwksClient
      : jwksClient;

  const signingKey = await client.getSigningKey(kid);
  const publicKey = signingKey.getPublicKey();

  return jwt.verify(token, publicKey, {
    issuer: expectedIssuer,
    audience: audience || process.env.AUTHENTIK_CLIENT_ID,
  }) as Record<string, unknown>;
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
