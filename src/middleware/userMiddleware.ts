import { NextFunction, Request, Response } from 'express';
import { FindOptionsWhere, MoreThan } from 'typeorm';
import { AppDataSource } from '../config';
import { VerifyToken, User } from '../entities';
import { TokenStatus, UserStatus } from '../enum';
import {
  AccessTokenPayload,
  ErrorCodeUtiles,
  ApiResponse,
  UUID_RE,
  resolveAccessTokenSession,
  ACCESS_TOKEN_REVOKED,
  verifyAuthentikJwt,
} from '../utils';

declare global {
  namespace Express {
    interface Request {
      auth?: AccessTokenPayload;
      // The user row loaded here to authenticate the request. The gateway calls
      // verify-token and profile on every request, so controllers reuse it
      // instead of fetching the same row again over the database round trip.
      authUser?: User;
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

// Loads a session together with its user. Deliberately find(), not
// findOne(): findOne() adds LIMIT 1, and TypeORM runs any LIMIT-plus-join query
// as two sequential queries (distinct ids first, then the rows). Every caller
// matches on the primary key through a many-to-one join, so at most one row
// comes back, and find() returns it in one database round trip instead of two.
async function findSessionWithUser(
  where: FindOptionsWhere<VerifyToken>,
): Promise<VerifyToken | undefined> {
  const [session] = await AppDataSource.getRepository(VerifyToken).find({
    where,
    relations: { user: true },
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
      const session = await findSessionWithUser({ id: token, expiresAt: MoreThan(new Date()) });

      if (!session?.user) {
        UNAUTHORIZED(res);
        return;
      }

      if (session.user.userStatus === UserStatus.SUSPENDED) {
        UNAUTHORIZED(res);
        return;
      }

      req.auth = {
        sub: session.user.id,
        deviceId: session.deviceId,
        role: session.user.role,
        sessionId: session.id,
      };
      req.authUser = session.user;

      next();
    } catch {
      UNAUTHORIZED(res);
    }
    return;
  }

  try {
    const payload = await verifyAuthentikJwt(token);
    const preferredUsername = payload.preferred_username as string | undefined;

    const boundSessionId = await resolveAccessTokenSession(token);
    if (boundSessionId === ACCESS_TOKEN_REVOKED) {
      UNAUTHORIZED(res);
      return;
    }
    if (boundSessionId) {
      const session = await findSessionWithUser({
        id: boundSessionId,
        expiresAt: MoreThan(new Date()),
      });

      if (!session?.user || session.user.userStatus === UserStatus.SUSPENDED) {
        UNAUTHORIZED(res);
        return;
      }

      req.auth = {
        sub: session.user.id,
        deviceId: session.deviceId,
        role: session.user.role,
        sessionId: session.id,
      };
      req.authUser = session.user;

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
    const userRepo = AppDataSource.getRepository(User);
    const user = await userRepo.findOne({ where: { phoneNumber: phone } });

    if (!user) {
      UNAUTHORIZED(res);
      return;
    }

    const tokenRepo = AppDataSource.getRepository(VerifyToken);
    const session = await tokenRepo.findOne({
      where: { userId: user.id, expiresAt: MoreThan(new Date()) },
      order: { updatedAt: 'DESC' },
    });

    if (!session) {
      UNAUTHORIZED(res);
      return;
    }

    req.auth = {
      sub: user.id,
      deviceId: session.deviceId,
      role: user.role,
      sessionId: session.id,
    };
    req.authUser = user;

    next();
  } catch (err) {
    console.error(
      '[requireAuthForSetup] JWT verification failed:',
      err instanceof Error ? err.message : err,
    );
    UNAUTHORIZED(res);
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

  // Refresh token path: token is a session UUID
  if (UUID_RE.test(token)) {
    try {
      const session = await findSessionWithUser({
        id: token,
        status: TokenStatus.SUCCESS,
        expiresAt: MoreThan(new Date()),
      });

      if (!session?.user) {
        UNAUTHORIZED(res);
        return;
      }

      if (session.user.userStatus === UserStatus.SUSPENDED) {
        UNAUTHORIZED(res);
        return;
      }

      req.auth = {
        sub: session.user.id,
        deviceId: session.deviceId,
        role: session.user.role,
        sessionId: session.id,
      };
      req.authUser = session.user;

      next();
    } catch {
      UNAUTHORIZED(res);
    }
    return;
  }

  // Access token path: Authentik JWT verified via JWKS
  try {
    const payload = await verifyAuthentikJwt(token);
    const preferredUsername = payload.preferred_username as string | undefined;

    const boundSessionId = await resolveAccessTokenSession(token);
    if (boundSessionId === ACCESS_TOKEN_REVOKED) {
      UNAUTHORIZED(res);
      return;
    }
    if (boundSessionId) {
      const session = await findSessionWithUser({
        id: boundSessionId,
        status: TokenStatus.SUCCESS,
        expiresAt: MoreThan(new Date()),
      });

      if (!session?.user || session.user.userStatus === UserStatus.SUSPENDED) {
        UNAUTHORIZED(res);
        return;
      }

      req.auth = {
        sub: session.user.id,
        deviceId: session.deviceId,
        role: session.user.role,
        sessionId: session.id,
      };
      req.authUser = session.user;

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
    const userRepo = AppDataSource.getRepository(User);
    const user = await userRepo.findOne({ where: { phoneNumber: phone } });

    if (!user) {
      UNAUTHORIZED(res);
      return;
    }

    const tokenRepo = AppDataSource.getRepository(VerifyToken);
    const session = await tokenRepo.findOne({
      where: { userId: user.id, status: TokenStatus.SUCCESS, expiresAt: MoreThan(new Date()) },
      order: { updatedAt: 'DESC' },
    });

    if (!session) {
      UNAUTHORIZED(res);
      return;
    }

    req.auth = {
      sub: user.id,
      deviceId: session.deviceId,
      role: user.role,
      sessionId: session.id,
    };
    req.authUser = user;

    next();
  } catch (err) {
    console.error(
      '[requireAuth] JWT verification failed:',
      err instanceof Error ? err.message : err,
    );
    UNAUTHORIZED(res);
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

  // Refresh token path: token is a session UUID
  if (UUID_RE.test(token)) {
    try {
      const session = await findSessionWithUser({ id: token, expiresAt: MoreThan(new Date()) });

      if (!session?.user) {
        UNAUTHORIZED(res);
        return;
      }

      if (session.user.userStatus === UserStatus.SUSPENDED) {
        return ApiResponse.failure(res, 'user not complete profile', 'unauthorized', 401);
      }

      req.auth = {
        sub: session.user.id,
        deviceId: session.deviceId,
        role: session.user.role,
        sessionId: session.id,
      };
      req.authUser = session.user;

      next();
    } catch {
      UNAUTHORIZED(res);
    }
    return;
  }

  // Access token path: Authentik JWT verified via JWKS
  try {
    const payload = await verifyAuthentikJwt(token);
    const preferredUsername = payload.preferred_username as string | undefined;

    const boundSessionId = await resolveAccessTokenSession(token);
    if (boundSessionId === ACCESS_TOKEN_REVOKED) {
      UNAUTHORIZED(res);
      return;
    }
    if (boundSessionId) {
      const session = await findSessionWithUser({
        id: boundSessionId,
        expiresAt: MoreThan(new Date()),
      });

      if (!session?.user || session.user.userStatus === UserStatus.SUSPENDED) {
        return ApiResponse.failure(res, 'user not complete profile', 'unauthorized', 401);
      }

      req.auth = {
        sub: session.user.id,
        deviceId: session.deviceId,
        role: session.user.role,
        sessionId: session.id,
      };
      req.authUser = session.user;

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
    const userRepo = AppDataSource.getRepository(User);
    const user = await userRepo.findOne({ where: { phoneNumber: phone } });

    if (!user) {
      UNAUTHORIZED(res);
      return;
    }

    const tokenRepo = AppDataSource.getRepository(VerifyToken);
    const session = await tokenRepo.findOne({
      where: { userId: user.id, expiresAt: MoreThan(new Date()) },
      order: { updatedAt: 'DESC' },
    });

    if (!session) {
      UNAUTHORIZED(res);
      return;
    }

    req.auth = {
      sub: user.id,
      deviceId: session.deviceId,
      role: user.role,
      sessionId: session.id,
    };
    req.authUser = user;

    next();
  } catch (err) {
    console.error(
      '[requireAuthForVerifyToken] JWT verification failed:',
      err instanceof Error ? err.message : err,
    );
    UNAUTHORIZED(res);
  }
}
