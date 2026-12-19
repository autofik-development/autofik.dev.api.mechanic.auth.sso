import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express, { NextFunction, Request, Response } from 'express';
import request from 'supertest';
import { languageMiddleware } from '../../src/middleware/languageMiddleware';
import {
  clearVerifyCacheAfter,
  invalidateVerifyCacheOnWrite,
  serveCachedVerify,
} from '../../src/middleware/verifyCacheMiddleware';
import { ApiResponse, invalidateVerifyCache, verifyCacheSize } from '../../src/utils';

const TOKEN_A = '11111111-1111-1111-1111-111111111111';
const TOKEN_B = '22222222-2222-2222-2222-222222222222';
const MECHANICS: Record<string, string> = { [TOKEN_A]: 'mechanic-a', [TOKEN_B]: 'mechanic-b' };

// Stands in for the auth middleware + controller, the expensive part the
// cache must skip on a hit. `handlerStatus` lets a test make it reject.
const auth = vi.fn((req: Request, res: Response, next: NextFunction) => {
  const token = req.headers.authorization?.replace(/^Bearer /i, '') ?? '';
  const sub = MECHANICS[token];
  if (!sub) return ApiResponse.failure(res, 'Invalid or expired token', 'INVALID_TOKEN', 401);
  req.auth = { sub, deviceId: 'd', role: 'mechanic', sessionId: token } as Request['auth'];
  next();
});
let handlerStatus = 200;
let dataVersion = 1;
const handler = vi.fn((req: Request, res: Response) => {
  if (handlerStatus !== 200) {
    return ApiResponse.failure(res, 'Unauthorized', 'UNAUTHORIZED', handlerStatus);
  }
  ApiResponse.success(res, { endpoint: req.path, mechanic: req.auth!.sub, version: dataVersion });
});
const adminOk = (_req: Request, res: Response) => {
  dataVersion++;
  res.json({ status: 'success' });
};

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use(languageMiddleware);
  const router = express.Router();
  router.use(invalidateVerifyCacheOnWrite);
  router.get('/verify-profile', serveCachedVerify('verify-profile'), auth, handler);
  router.get('/info', serveCachedVerify('info'), auth, handler);
  router.put('/profile', auth, adminOk);
  // Admin routes: no mechanic token, the mechanic is named in the body.
  router.put('/verify-document/status', adminOk);
  router.put('/verify-document/status-rejected', (_req, res) => {
    res.status(401).json({ status: 'failure' });
  });
  router.post('/auth/logout', clearVerifyCacheAfter, (_req, res) => {
    res.json({ status: 'success' });
  });
  // Mounted after the first router, as mechanicVerifyTokenRouter is in app.ts.
  const billingRouter = express.Router();
  billingRouter.get(
    '/verify-billing/token',
    serveCachedVerify('verify-billing-token'),
    auth,
    handler,
  );
  billingRouter.get(
    '/verify-billing/profile',
    serveCachedVerify('verify-billing-profile'),
    auth,
    handler,
  );
  app.use('/api/mechanic', router, billingRouter);
  return app;
}

const call = (
  app: express.Express,
  path = '/verify-profile',
  token = TOKEN_A,
  serviceCode: string | null = 'svc', // null: send no header
  lang = 'en',
) => {
  const req = request(app)
    .get(`/api/mechanic${path}`)
    .set('Authorization', `Bearer ${token}`)
    .set('x-lang', lang);
  return serviceCode === null ? req : req.set('service-code', serviceCode);
};

const PATHS = ['/verify-profile', '/info', '/verify-billing/token', '/verify-billing/profile'];

describe('verify cache middleware', () => {
  let app: express.Express;

  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.VERIFY_CACHE_TTL_SECONDS;
    delete process.env.VERIFY_CACHE_ENDPOINTS;
    invalidateVerifyCache();
    handlerStatus = 200;
    dataVersion = 1;
    app = makeApp();
  });

  afterEach(() => {
    delete process.env.VERIFY_CACHE_TTL_SECONDS;
    delete process.env.VERIFY_CACHE_ENDPOINTS;
  });

  it.each(PATHS)('answers a repeat call to %s from memory with the same response', async (path) => {
    const first = await call(app, path);
    const second = await call(app, path);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(second.body).toEqual(first.body);
    expect(second.headers['content-type']).toBe(first.headers['content-type']);
    expect(auth).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('never answers one endpoint with another endpoint’s cached response', async () => {
    for (const path of PATHS) {
      const res = await call(app, path);
      expect(res.body.data.endpoint).toBe(path);
    }
    expect(handler).toHaveBeenCalledTimes(PATHS.length);
  });

  it('caches separately per token, service code and language', async () => {
    await call(app);
    await call(app, '/verify-profile', TOKEN_B);
    await call(app, '/verify-profile', TOKEN_A, 'other-svc');
    await call(app, '/verify-profile', TOKEN_A, 'svc', 'km');

    expect(handler).toHaveBeenCalledTimes(4);
  });

  it('caches a call without a service-code header, apart from one with it', async () => {
    await call(app, '/info', TOKEN_A, null);
    await call(app, '/info', TOKEN_A, null);
    await call(app, '/info', TOKEN_A, 'svc');

    expect(handler).toHaveBeenCalledTimes(2);
    expect(verifyCacheSize()).toBe(2);
  });

  it('never replays a rejection', async () => {
    handlerStatus = 401;
    await call(app);
    await call(app);

    expect(handler).toHaveBeenCalledTimes(2);
    expect(verifyCacheSize()).toBe(0);
  });

  it('never caches a call with a bad token', async () => {
    const res = await call(app, '/verify-profile', 'not-a-known-token');

    expect(res.status).toBe(401);
    expect(verifyCacheSize()).toBe(0);
  });

  it('skips the cache when there is no bearer token', async () => {
    await request(app).get('/api/mechanic/info');

    expect(verifyCacheSize()).toBe(0);
  });

  it('does nothing when the cache is turned off', async () => {
    process.env.VERIFY_CACHE_TTL_SECONDS = '0';
    await call(app);
    await call(app);

    expect(handler).toHaveBeenCalledTimes(2);
  });

  it('leaves endpoints missing from VERIFY_CACHE_ENDPOINTS uncached', async () => {
    process.env.VERIFY_CACHE_ENDPOINTS = 'verify-profile,info';

    await call(app, '/verify-billing/profile');
    await call(app, '/verify-billing/profile');
    await call(app, '/verify-billing/token');
    await call(app, '/verify-billing/token');
    await call(app, '/verify-profile');
    await call(app, '/verify-profile');

    expect(handler).toHaveBeenCalledTimes(5);
    expect(verifyCacheSize()).toBe(1);
  });

  it("shows a mechanic's own write on every endpoint at once, and leaves others cached", async () => {
    await call(app, '/verify-profile', TOKEN_A);
    await call(app, '/info', TOKEN_A);
    await call(app, '/verify-profile', TOKEN_B);

    await request(app).put('/api/mechanic/profile').set('Authorization', `Bearer ${TOKEN_A}`);
    const profile = await call(app, '/verify-profile', TOKEN_A);
    const info = await call(app, '/info', TOKEN_A);
    await call(app, '/verify-profile', TOKEN_B);

    expect(profile.body.data.version).toBe(2);
    expect(info.body.data.version).toBe(2);
    expect(handler).toHaveBeenCalledTimes(5);
  });

  it('drops the cache of the mechanic an admin write names in its body', async () => {
    await call(app, '/info', TOKEN_A);
    await call(app, '/info', TOKEN_B);

    await request(app)
      .put('/api/mechanic/verify-document/status')
      .send({ mechanicId: 'mechanic-a', status: 'APPROVED' });
    const info = await call(app, '/info', TOKEN_A);
    await call(app, '/info', TOKEN_B);

    expect(info.body.data.version).toBe(2);
    expect(handler).toHaveBeenCalledTimes(3);
  });

  it('keeps the cache when a refused admin write names a mechanic', async () => {
    await call(app, '/info', TOKEN_A);

    await request(app)
      .put('/api/mechanic/verify-document/status-rejected')
      .send({ mechanicId: 'mechanic-a' });

    expect(verifyCacheSize()).toBe(1);
  });

  it('drops every cached response after a back-channel logout', async () => {
    await call(app, '/verify-profile', TOKEN_A);
    await call(app, '/verify-billing/profile', TOKEN_B);

    await request(app).post('/api/mechanic/auth/logout');

    expect(verifyCacheSize()).toBe(0);
  });
});
