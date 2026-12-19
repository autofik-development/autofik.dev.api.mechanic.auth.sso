import crypto from 'crypto';
import { NextFunction, Request, Response } from 'express';
import { FindOptionsWhere, MoreThan } from 'typeorm';
import { AppDataSource } from '../config';
import { MechanicVerifyToken, Mechanic } from '../entities';
import { TokenStatus } from '../enum';
import {
  AccessTokenPayload,
  ErrorCodeUtiles,
  ApiResponse,
  UUID_RE,
  resolveAccessTokenSession,
  ACCESS_TOKEN_REVOKED,
  verifyAuthentikJwt,
  isAuthKeysUnavailable,
  describeJwtClaimFailure,
  traceLogFields,
} from '../utils';
import { routeOf } from './errorMiddleware';

// Which check refused the request. requestLogger puts it on the request's
// log line, which otherwise says only "401". Never anything the token carried.
export type AuthRejectReason =
  | 'missing_bearer_token'
  // The Authentik JWT itself: expired, wrong iss/aud (or another claim), or
  // anything else jose rejects (bad signature, malformed token).
  | 'jwt_expired'
  | 'jwt_claim_invalid'
  | 'jwt_invalid'
  // Redis marks the token revoked: a refresh or re-login superseded it, or its
  // session logged out.
  | 'token_revoked'
  // A session UUID sent as the bearer token names no live session (unknown,
  // expired, or for requireAuth not SUCCESS).
  | 'session_not_found'
  // The session the JWT is bound to in Redis is gone, expired, or (for
  // requireAuth) not SUCCESS.
  | 'bound_session_not_found'
  // JWT with no Redis binding, so the legacy phone-number lookup runs:
  | 'no_username_claim'
  | 'legacy_mechanic_not_found'
  | 'legacy_session_not_found'
  // Postgres or Redis failed while reading the caller's session.
  | 'session_lookup_failed'
  // MICROSERVICE_ADMIN_TOKEN header missing or wrong.
  | 'invalid_admin_token'
  // 503: Authentik's signing keys could not be fetched; retried by the gateways.
  | 'auth_keys_unavailable';

declare global {
  namespace Express {
    interface Request {
      auth?: AccessTokenPayload;
      // The mechanic row loaded here to authenticate the request. The gateway
      // calls verify-token and profile on every request, so controllers reuse
      // it instead of fetching the same row again over the database round trip.
      authMechanic?: Mechanic;
      // Set when one of the guards below refuses the request.
      authRejectReason?: AuthRejectReason;
    }
  }
}

const { INVALID_TOKEN } = ErrorCodeUtiles;

// Answers 401 and notes why on the request. Most refusals log nothing else, so
// the reason on the request's log line is the only record of the cause.
function unauthorized(
  req: Request,
  res: Response,
  reason: AuthRejectReason,
  message: string = INVALID_TOKEN.message,
): void {
  req.authRejectReason = reason;
  ApiResponse.failure(res, message, INVALID_TOKEN.code, 401);
}

function jwtRejectReason(err: unknown): AuthRejectReason {
  if (isAuthKeysUnavailable(err)) return 'auth_keys_unavailable';
  const claim = describeJwtClaimFailure(err)?.claim;
  if (claim === 'exp') return 'jwt_expired';
  return claim ? 'jwt_claim_invalid' : 'jwt_invalid';
}

// Authentik unreachable is not the caller's fault: answer 503 so the gateway
// may retry, and keep 401 for tokens that are genuinely bad (never retry those).
function rejectAuth(req: Request, res: Response, err: unknown): void {
  const reason = jwtRejectReason(err);
  if (reason === 'auth_keys_unavailable') {
    req.authRejectReason = reason;
    const { message, code, statusCode } = ErrorCodeUtiles.AUTHENTIK_CONNECTION_ERROR;
    ApiResponse.failure(res, message, code, statusCode);
    return;
  }
  unauthorized(req, res, reason);
}

// "12h 3m 36s" for 43416: how stale an old token was, readable at a glance.
export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const parts: Array<[number, string]> = [
    [Math.floor(s / 86400), 'd'],
    [Math.floor((s % 86400) / 3600), 'h'],
    [Math.floor((s % 3600) / 60), 'm'],
    [s % 60, 's'],
  ];
  const shown = parts.filter(([n]) => n > 0).map(([n, unit]) => `${n}${unit}`);
  return shown.length ? shown.join(' ') : '0s';
}

function isoFromSeconds(value: unknown): string | undefined {
  return typeof value === 'number' ? new Date(value * 1000).toISOString() : undefined;
}

// The caller - the mobile app, directly or through a gateway - sent an access
// token it should already have replaced: one past its exp (it should have
// refreshed first), or one a refresh, re-login or logout has revoked. Expected:
// the app refreshes on the 401 and retries, so a warning, not an error. Says
// which endpoint and how old the token was; never the token or whose it is.
function logOldAccessToken(
  tag: string,
  req: Request,
  reason: AuthRejectReason,
  fields: Record<string, unknown>,
): void {
  const defined = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
  console.warn(`[${tag}] old access token rejected`, {
    reason,
    route: routeOf(req),
    ...defined,
    ...traceLogFields(),
  });
}

// An expired token gets the old-token line above. Any other failure keeps the
// "JWT verification failed" error line, led by the same reason the request's
// [request] line carries and, for a failed claim, what the token carried (its
// iss or aud) so the cause can be traced.
function logJwtFailure(tag: string, req: Request, err: unknown): void {
  const reason = jwtRejectReason(err);
  const details = describeJwtClaimFailure(err);
  if (reason === 'jwt_expired') {
    const ago = details?.expiredSecondsAgo;
    logOldAccessToken(tag, req, reason, {
      expiredAt: details?.expiredAt,
      rejectedAt: details?.rejectedAt,
      expiredSecondsAgo: ago,
      expiredAgo: typeof ago === 'number' ? formatDuration(ago) : undefined,
    });
    return;
  }
  const message = err instanceof Error ? err.message : err;
  console.error(`[${tag}] JWT verification failed:`, message, {
    reason,
    ...details,
    ...traceLogFields(),
  });
}

// A token Redis marks revoked: superseded by a refresh or re-login, or its
// session logged out. Its own iat/exp show it was otherwise still valid.
function rejectRevokedToken(
  tag: string,
  req: Request,
  res: Response,
  payload: Record<string, unknown>,
): void {
  logOldAccessToken(tag, req, 'token_revoked', {
    issuedAt: isoFromSeconds(payload.iat),
    expiresAt: isoFromSeconds(payload.exp),
  });
  unauthorized(req, res, 'token_revoked');
}

// Verifies the Authentik access token itself against the mechanic app's
// issuer and audience: signature, issuer, audience, expiry. A token that fails
// is the caller's problem (401), except Authentik's signing keys being
// unreachable (503). Undefined once the failure has been answered.
async function verifiedJwtPayload(
  tag: string,
  token: string,
  req: Request,
  res: Response,
): Promise<Record<string, unknown> | undefined> {
  try {
    const mechanicIssuer = `${(process.env.AUTHENTIK_URL || '').replace(/\/$/, '')}/application/o/${process.env.AUTHENTIK_MECHANIC_FREELAND_APP_SLUG}/`;
    return await verifyAuthentikJwt(
      token,
      process.env.AUTHENTIK_MECHANIC_FREELAND_CLIENT_ID,
      mechanicIssuer,
    );
  } catch (err) {
    logJwtFailure(tag, req, err);
    rejectAuth(req, res, err);
    return undefined;
  }
}

// The caller's session could not be read: Postgres failed, or Redis could not
// say whether the token is still bound to a session. Still answered 401 as
// before; the log line names the cause, never the token.
function rejectSessionLookup(req: Request, res: Response, tag: string, err: unknown): void {
  console.error(`[${tag}] session lookup failed:`, err instanceof Error ? err.message : err, {
    ...traceLogFields(),
  });
  unauthorized(req, res, 'session_lookup_failed');
}

function tokensMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  // timingSafeEqual throws on length mismatch — compare lengths first, then contents
  if (a.length !== b.length) {
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

export function requireServiceCode(req: Request, res: Response, next: NextFunction): void {
  const serviceCode = (req.headers['service-code'] as string | undefined)?.trim();
  if (req.authMechanic?.serviceCode && req.authMechanic.serviceCode !== serviceCode) {
    const { message, code, statusCode } = ErrorCodeUtiles.INVALID_SERVICE_CODE;
    ApiResponse.failure(res, message, code, statusCode);
    return;
  }
  next();
}

// Gatekeeper for the mechanic-KYC routes that have no bearer-token auth
// (list mechanics, get a mechanic's verify documents, set verify-document
// status) — they're called only by a trusted upstream admin/gateway service,
// never by the mobile app. Validates a shared secret sent as the
// `MICROSERVICE_ADMIN_TOKEN` header against the env var of the same name.
// Node lowercases incoming header names, so the header is read back in
// lowercase here regardless of how the caller cases it on the wire.
export function requireMicroserviceAdminToken(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const expected = process.env.MICROSERVICE_ADMIN_TOKEN;
  if (!expected) {
    ApiResponse.error(res, 'Microservice admin token not configured', 'CONFIG_ERROR', 500);
    return;
  }

  const provided = req.headers['microservice_admin_token'];
  if (typeof provided !== 'string' || !tokensMatch(provided, expected)) {
    unauthorized(req, res, 'invalid_admin_token');
    return;
  }

  next();
}

// Loads a session together with its mechanic. Deliberately find(), not
// findOne(): findOne() adds LIMIT 1, and TypeORM runs any LIMIT-plus-join query
// as two sequential queries (distinct ids first, then the rows). Every caller
// matches on the primary key through a many-to-one join, so at most one row
// comes back, and find() returns it in one database round trip instead of two.
async function findSessionWithMechanic(
  where: FindOptionsWhere<MechanicVerifyToken>,
): Promise<MechanicVerifyToken | undefined> {
  const [session] = await AppDataSource.getRepository(MechanicVerifyToken).find({
    where,
    relations: { mechanic: true },
  });
  return session;
}

export async function requireAuthForSetup(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const auth = req.headers.authorization;
  const match = auth?.match(/^Bearer (.+)$/i);

  if (!match) {
    return unauthorized(req, res, 'missing_bearer_token', 'Missing bearer token');
  }

  const token = match[1];

  if (UUID_RE.test(token)) {
    try {
      const session = await findSessionWithMechanic({ id: token, expiresAt: MoreThan(new Date()) });

      if (!session?.mechanic) {
        unauthorized(req, res, 'session_not_found');
        return;
      }

      req.auth = {
        sub: session.mechanic.id,
        deviceId: session.deviceId,
        role: session.mechanic.role,
        sessionId: session.id,
      };
      req.authMechanic = session.mechanic;

      next();
    } catch (err) {
      rejectSessionLookup(req, res, 'requireAuthForSetup', err);
    }
    return;
  }

  const payload = await verifiedJwtPayload('requireAuthForSetup', token, req, res);
  if (!payload) return;
  const preferredUsername = payload.preferred_username as string | undefined;

  try {
    const boundSessionId = await resolveAccessTokenSession(token);
    if (boundSessionId === ACCESS_TOKEN_REVOKED) {
      rejectRevokedToken('requireAuthForSetup', req, res, payload);
      return;
    }
    if (boundSessionId) {
      const session = await findSessionWithMechanic({
        id: boundSessionId,
        expiresAt: MoreThan(new Date()),
      });

      if (!session?.mechanic) {
        unauthorized(req, res, 'bound_session_not_found');
        return;
      }

      req.auth = {
        sub: session.mechanic.id,
        deviceId: session.deviceId,
        role: session.mechanic.role,
        sessionId: session.id,
      };
      req.authMechanic = session.mechanic;

      next();
      return;
    }

    if (!preferredUsername) {
      unauthorized(req, res, 'no_username_claim');
      return;
    }

    console.warn('[requireAuthForSetup] legacy unbound-token fallback taken', {
      path: req.path,
      hasBinding: false,
      ...traceLogFields(),
    });

    const phone = `+${preferredUsername}`;
    const mechanic = await AppDataSource.getRepository(Mechanic).findOne({
      where: { phoneNumber: phone },
    });

    if (!mechanic) {
      unauthorized(req, res, 'legacy_mechanic_not_found');
      return;
    }

    const tokenRepo = AppDataSource.getRepository(MechanicVerifyToken);
    const session = await tokenRepo.findOne({
      where: {
        mechanicId: mechanic.id,
        expiresAt: MoreThan(new Date()),
      },
      order: { updatedAt: 'DESC' },
    });

    if (!session) {
      unauthorized(req, res, 'legacy_session_not_found');
      return;
    }

    req.auth = {
      sub: mechanic.id,
      deviceId: session.deviceId,
      role: mechanic.role,
      sessionId: session.id,
    };
    req.authMechanic = mechanic;

    next();
  } catch (err) {
    rejectSessionLookup(req, res, 'requireAuthForSetup', err);
  }
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const auth = req.headers.authorization;
  const match = auth?.match(/^Bearer (.+)$/i);

  if (!match) {
    return unauthorized(req, res, 'missing_bearer_token', 'Missing bearer token');
  }

  const token = match[1];

  if (UUID_RE.test(token)) {
    try {
      const session = await findSessionWithMechanic({
        id: token,
        status: TokenStatus.SUCCESS,
        expiresAt: MoreThan(new Date()),
      });

      if (!session?.mechanic) {
        unauthorized(req, res, 'session_not_found');
        return;
      }

      req.auth = {
        sub: session.mechanic.id,
        deviceId: session.deviceId,
        role: session.mechanic.role,
        sessionId: session.id,
      };
      req.authMechanic = session.mechanic;

      next();
    } catch (err) {
      rejectSessionLookup(req, res, 'requireAuth', err);
    }
    return;
  }

  const payload = await verifiedJwtPayload('requireAuth', token, req, res);
  if (!payload) return;
  const preferredUsername = payload.preferred_username as string | undefined;

  try {
    const boundSessionId = await resolveAccessTokenSession(token);
    if (boundSessionId === ACCESS_TOKEN_REVOKED) {
      rejectRevokedToken('requireAuth', req, res, payload);
      return;
    }
    if (boundSessionId) {
      const session = await findSessionWithMechanic({
        id: boundSessionId,
        status: TokenStatus.SUCCESS,
        expiresAt: MoreThan(new Date()),
      });

      if (!session?.mechanic) {
        unauthorized(req, res, 'bound_session_not_found');
        return;
      }

      req.auth = {
        sub: session.mechanic.id,
        deviceId: session.deviceId,
        role: session.mechanic.role,
        sessionId: session.id,
      };
      req.authMechanic = session.mechanic;

      next();
      return;
    }

    if (!preferredUsername) {
      unauthorized(req, res, 'no_username_claim');
      return;
    }

    console.warn('[requireAuth] legacy unbound-token fallback taken', {
      path: req.path,
      hasBinding: false,
      ...traceLogFields(),
    });

    const phone = `+${preferredUsername}`;
    const mechanic = await AppDataSource.getRepository(Mechanic).findOne({
      where: { phoneNumber: phone },
    });

    if (!mechanic) {
      unauthorized(req, res, 'legacy_mechanic_not_found');
      return;
    }

    const tokenRepo = AppDataSource.getRepository(MechanicVerifyToken);
    const session = await tokenRepo.findOne({
      where: {
        mechanicId: mechanic.id,
        status: TokenStatus.SUCCESS,
        expiresAt: MoreThan(new Date()),
      },
      order: { updatedAt: 'DESC' },
    });

    if (!session) {
      unauthorized(req, res, 'legacy_session_not_found');
      return;
    }

    req.auth = {
      sub: mechanic.id,
      deviceId: session.deviceId,
      role: mechanic.role,
      sessionId: session.id,
    };
    req.authMechanic = mechanic;

    next();
  } catch (err) {
    rejectSessionLookup(req, res, 'requireAuth', err);
  }
}

export async function requireAuthForVerifyToken(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const auth = req.headers.authorization;
  const match = auth?.match(/^Bearer (.+)$/i);

  if (!match) {
    return unauthorized(req, res, 'missing_bearer_token', 'Missing bearer token');
  }

  const token = match[1];

  if (UUID_RE.test(token)) {
    try {
      const session = await findSessionWithMechanic({ id: token, expiresAt: MoreThan(new Date()) });

      if (!session?.mechanic) {
        unauthorized(req, res, 'session_not_found');
        return;
      }

      req.auth = {
        sub: session.mechanic.id,
        deviceId: session.deviceId,
        role: session.mechanic.role,
        sessionId: session.id,
      };
      req.authMechanic = session.mechanic;

      next();
    } catch (err) {
      rejectSessionLookup(req, res, 'requireAuthForVerifyToken', err);
    }
    return;
  }

  const payload = await verifiedJwtPayload('requireAuthForVerifyToken', token, req, res);
  if (!payload) return;
  const preferredUsername = payload.preferred_username as string | undefined;

  try {
    const boundSessionId = await resolveAccessTokenSession(token);
    if (boundSessionId === ACCESS_TOKEN_REVOKED) {
      rejectRevokedToken('requireAuthForVerifyToken', req, res, payload);
      return;
    }
    if (boundSessionId) {
      const session = await findSessionWithMechanic({
        id: boundSessionId,
        expiresAt: MoreThan(new Date()),
      });

      if (!session?.mechanic) {
        unauthorized(req, res, 'bound_session_not_found');
        return;
      }

      req.auth = {
        sub: session.mechanic.id,
        deviceId: session.deviceId,
        role: session.mechanic.role,
        sessionId: session.id,
      };
      req.authMechanic = session.mechanic;

      next();
      return;
    }

    if (!preferredUsername) {
      unauthorized(req, res, 'no_username_claim');
      return;
    }

    console.warn('[requireAuthForVerifyToken] legacy unbound-token fallback taken', {
      path: req.path,
      hasBinding: false,
      ...traceLogFields(),
    });

    const phone = `+${preferredUsername}`;
    const mechanic = await AppDataSource.getRepository(Mechanic).findOne({
      where: { phoneNumber: phone },
    });

    if (!mechanic) {
      unauthorized(req, res, 'legacy_mechanic_not_found');
      return;
    }

    const tokenRepo = AppDataSource.getRepository(MechanicVerifyToken);
    const session = await tokenRepo.findOne({
      where: {
        mechanicId: mechanic.id,
        expiresAt: MoreThan(new Date()),
      },
      order: { updatedAt: 'DESC' },
    });

    if (!session) {
      unauthorized(req, res, 'legacy_session_not_found');
      return;
    }

    req.auth = {
      sub: mechanic.id,
      deviceId: session.deviceId,
      role: mechanic.role,
      sessionId: session.id,
    };
    req.authMechanic = mechanic;

    next();
  } catch (err) {
    rejectSessionLookup(req, res, 'requireAuthForVerifyToken', err);
  }
}
