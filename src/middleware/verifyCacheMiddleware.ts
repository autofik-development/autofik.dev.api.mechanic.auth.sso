import { NextFunction, Request, Response } from 'express';
import { Language } from '../enum';
import {
  VerifyCacheEndpoint,
  cacheVerify,
  getCachedVerify,
  invalidateVerifyCache,
  verifyCacheEnabledFor,
  verifyCacheEpoch,
  verifyCacheKey,
  verifyCacheTtlMs,
  setEndUserAttributes,
} from '../utils';

// Runs before the auth middleware of a cached endpoint. On a hit it answers
// from memory, skipping token verification, Redis and Postgres: the key is
// the hash of the exact token string that passed all of those within the TTL,
// plus the language and the service-code header it was sent with. On a miss
// it lets the request through and stores the response if it is a 200 for an
// authenticated mechanic. See verifyCacheUtiles for the trade-off.
//
// The service-code header is optional here (unlike the user service): /info
// takes none, and requireServiceCode lets a mechanic with no service code
// through whatever the header says. It is still part of the key, so a 200
// given for one header value is never replayed for another.
export function serveCachedVerify(endpoint: VerifyCacheEndpoint) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!verifyCacheTtlMs() || !verifyCacheEnabledFor(endpoint)) return next();

    const token = req.headers.authorization?.match(/^Bearer (.+)$/i)?.[1];
    if (!token) return next();
    const header = req.headers['service-code'];
    const serviceCode = typeof header === 'string' ? header.trim() : '';

    const key = verifyCacheKey(endpoint, token, res.locals.lang ?? Language.EN, serviceCode);
    const hit = getCachedVerify(key);
    if (hit) {
      setEndUserAttributes('mechanic', hit.userId);
      res.status(200).json(hit.body);
      return;
    }

    const startedEpoch = verifyCacheEpoch();
    const json = res.json.bind(res);
    res.json = ((body: unknown) => {
      if (res.statusCode === 200 && req.auth) {
        cacheVerify(key, token, req.auth.sub, body, startedEpoch);
      }
      return json(body);
    }) as Response['json'];
    next();
  };
}

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

// Router-wide: after any write, drops the affected mechanic's cached responses
// on this pod, so the change shows at once here. The mechanic is the
// authenticated caller (logout, token refresh, profile, skill, location, KYC
// or account change) or, for the admin routes that carry no mechanic token
// (rating, KYC status), the mechanicId in the request body.
export function invalidateVerifyCacheOnWrite(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  if (!READ_METHODS.has(req.method)) {
    res.on('finish', () => {
      if (req.auth) {
        invalidateVerifyCache(req.auth.sub);
        return;
      }
      const mechanicId = (req.body as { mechanicId?: unknown } | undefined)?.mechanicId;
      if (res.statusCode < 400 && typeof mechanicId === 'string' && mechanicId) {
        invalidateVerifyCache(mechanicId);
      }
    });
  }
  next();
}

// For writes that end sessions without an authenticated caller to name the
// mechanic (Authentik back-channel logout): drops every cached response on
// this pod. Rare, so the lost cache costs little.
export function clearVerifyCacheAfter(_req: Request, res: Response, next: NextFunction): void {
  res.on('finish', () => invalidateVerifyCache());
  next();
}
