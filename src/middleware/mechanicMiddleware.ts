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
} from '../utils';

declare global {
  namespace Express {
    interface Request {
      auth?: AccessTokenPayload;
      // The mechanic row loaded here to authenticate the request. The gateway
      // calls verify-token and profile on every request, so controllers reuse
      // it instead of fetching the same row again over the database round trip.
      authMechanic?: Mechanic;
    }
  }
}

const UNAUTHORIZED = (res: Response) =>
  ApiResponse.failure(
    res,
    ErrorCodeUtiles.INVALID_TOKEN.message,
    ErrorCodeUtiles.INVALID_TOKEN.code,
    401,
  );

// Authentik unreachable is not the caller's fault: answer 503 so the gateway
// may retry, and keep 401 for tokens that are genuinely bad (never retry those).
const rejectAuth = (res: Response, err: unknown) =>
  isAuthKeysUnavailable(err)
    ? ApiResponse.failure(
        res,
        ErrorCodeUtiles.AUTHENTIK_CONNECTION_ERROR.message,
        ErrorCodeUtiles.AUTHENTIK_CONNECTION_ERROR.code,
        ErrorCodeUtiles.AUTHENTIK_CONNECTION_ERROR.statusCode,
      )
    : UNAUTHORIZED(res);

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
    UNAUTHORIZED(res);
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
    return ApiResponse.failure(
      res,
      'Missing bearer token',
      ErrorCodeUtiles.INVALID_TOKEN.code,
      401,
    );
  }

  const token = match[1];

  if (UUID_RE.test(token)) {
    try {
      const session = await findSessionWithMechanic({ id: token, expiresAt: MoreThan(new Date()) });

      if (!session?.mechanic) {
        UNAUTHORIZED(res);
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
    } catch {
      UNAUTHORIZED(res);
    }
    return;
  }

  try {
    const mechanicIssuer = `${(process.env.AUTHENTIK_URL || '').replace(/\/$/, '')}/application/o/${process.env.AUTHENTIK_MECHANIC_FREELAND_APP_SLUG}/`;
    const payload = await verifyAuthentikJwt(
      token,
      process.env.AUTHENTIK_MECHANIC_FREELAND_CLIENT_ID,
      mechanicIssuer,
    );
    const preferredUsername = payload.preferred_username as string | undefined;

    const boundSessionId = await resolveAccessTokenSession(token);
    if (boundSessionId === ACCESS_TOKEN_REVOKED) {
      UNAUTHORIZED(res);
      return;
    }
    if (boundSessionId) {
      const session = await findSessionWithMechanic({
        id: boundSessionId,
        expiresAt: MoreThan(new Date()),
      });

      if (!session?.mechanic) {
        UNAUTHORIZED(res);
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
      UNAUTHORIZED(res);
      return;
    }

    console.warn('[requireAuthForSetup] legacy unbound-token fallback taken', {
      path: req.path,
      hasBinding: false,
    });

    const phone = `+${preferredUsername}`;
    const mechanic = await AppDataSource.getRepository(Mechanic).findOne({
      where: { phoneNumber: phone },
    });

    if (!mechanic) {
      UNAUTHORIZED(res);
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
      UNAUTHORIZED(res);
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
    console.error(
      '[requireAuthForSetup] JWT verification failed:',
      err instanceof Error ? err.message : err,
    );
    rejectAuth(res, err);
  }
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const auth = req.headers.authorization;
  const match = auth?.match(/^Bearer (.+)$/i);

  if (!match) {
    return ApiResponse.failure(
      res,
      'Missing bearer token',
      ErrorCodeUtiles.INVALID_TOKEN.code,
      401,
    );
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
        UNAUTHORIZED(res);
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
    } catch {
      UNAUTHORIZED(res);
    }
    return;
  }

  try {
    const mechanicIssuer = `${(process.env.AUTHENTIK_URL || '').replace(/\/$/, '')}/application/o/${process.env.AUTHENTIK_MECHANIC_FREELAND_APP_SLUG}/`;
    const payload = await verifyAuthentikJwt(
      token,
      process.env.AUTHENTIK_MECHANIC_FREELAND_CLIENT_ID,
      mechanicIssuer,
    );
    const preferredUsername = payload.preferred_username as string | undefined;

    const boundSessionId = await resolveAccessTokenSession(token);
    if (boundSessionId === ACCESS_TOKEN_REVOKED) {
      UNAUTHORIZED(res);
      return;
    }
    if (boundSessionId) {
      const session = await findSessionWithMechanic({
        id: boundSessionId,
        status: TokenStatus.SUCCESS,
        expiresAt: MoreThan(new Date()),
      });

      if (!session?.mechanic) {
        UNAUTHORIZED(res);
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
      UNAUTHORIZED(res);
      return;
    }

    console.warn('[requireAuth] legacy unbound-token fallback taken', {
      path: req.path,
      hasBinding: false,
    });

    const phone = `+${preferredUsername}`;
    const mechanic = await AppDataSource.getRepository(Mechanic).findOne({
      where: { phoneNumber: phone },
    });

    if (!mechanic) {
      UNAUTHORIZED(res);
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
      UNAUTHORIZED(res);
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
    console.error(
      '[requireAuth] JWT verification failed:',
      err instanceof Error ? err.message : err,
    );
    rejectAuth(res, err);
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
    return ApiResponse.failure(
      res,
      'Missing bearer token',
      ErrorCodeUtiles.INVALID_TOKEN.code,
      401,
    );
  }

  const token = match[1];

  if (UUID_RE.test(token)) {
    try {
      const session = await findSessionWithMechanic({ id: token, expiresAt: MoreThan(new Date()) });

      if (!session?.mechanic) {
        UNAUTHORIZED(res);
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
    } catch {
      UNAUTHORIZED(res);
    }
    return;
  }

  try {
    const mechanicIssuer = `${(process.env.AUTHENTIK_URL || '').replace(/\/$/, '')}/application/o/${process.env.AUTHENTIK_MECHANIC_FREELAND_APP_SLUG}/`;
    const payload = await verifyAuthentikJwt(
      token,
      process.env.AUTHENTIK_MECHANIC_FREELAND_CLIENT_ID,
      mechanicIssuer,
    );
    const preferredUsername = payload.preferred_username as string | undefined;

    const boundSessionId = await resolveAccessTokenSession(token);
    if (boundSessionId === ACCESS_TOKEN_REVOKED) {
      UNAUTHORIZED(res);
      return;
    }
    if (boundSessionId) {
      const session = await findSessionWithMechanic({
        id: boundSessionId,
        expiresAt: MoreThan(new Date()),
      });

      if (!session?.mechanic) {
        UNAUTHORIZED(res);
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
      UNAUTHORIZED(res);
      return;
    }

    console.warn('[requireAuthForVerifyToken] legacy unbound-token fallback taken', {
      path: req.path,
      hasBinding: false,
    });

    const phone = `+${preferredUsername}`;
    const mechanic = await AppDataSource.getRepository(Mechanic).findOne({
      where: { phoneNumber: phone },
    });

    if (!mechanic) {
      UNAUTHORIZED(res);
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
      UNAUTHORIZED(res);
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
    console.error(
      '[requireAuthForVerifyToken] JWT verification failed:',
      err instanceof Error ? err.message : err,
    );
    rejectAuth(res, err);
  }
}
