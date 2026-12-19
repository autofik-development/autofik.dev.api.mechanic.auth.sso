import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';
import jwt from 'jsonwebtoken';

const UUID_SESSION = '22222222-2222-2222-2222-222222222222';

// Set env vars before the middleware module is imported so the module-level
// `baseUrl` / `slug` / `mechanicSlug` constants in src/utils/authentikUtiles
// are computed with the right values, and so the per-call `mechanicIssuer`
// built inside mechanicMiddleware.ts matches.
const hoisted = vi.hoisted(() => {
  process.env.AUTHENTIK_URL = 'https://authentik.example.com';
  process.env.AUTHENTIK_MECHANIC_FREELAND_APP_SLUG = 'autofik-mechanic';
  process.env.AUTHENTIK_MECHANIC_FREELAND_CLIENT_ID = 'test-mechanic-client-id';

  const mockTokenRepoFindOne = vi.fn();

  return {
    mockTokenRepoFindOne,
    // Session-by-id lookups go through find() so they cost one query (see
    // findSessionWithMechanic). By default it serves whatever findOne is stubbed with,
    // so a test stubs "the session row" in one place.
    mockTokenRepoFind: vi.fn(async (opts: unknown) => {
      const session = await mockTokenRepoFindOne(opts);
      return session ? [session] : [];
    }),
    mockMechanicRepoFindOne: vi.fn(),
    mockGetSigningKey: vi.fn(),
    // Default: no Redis binding — JWTs take the legacy preferred_username path,
    // matching the pre-binding behavior of the older tests.
    mockResolveAccessTokenSession: vi.fn(async (): Promise<string | null> => null),
    // No active span by default, as outside a traced request.
    mockTraceLogFields: vi.fn((): { trace_id?: string; span_id?: string } => ({})),
  };
});

vi.mock('../../src/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/utils')>()),
  resolveAccessTokenSession: hoisted.mockResolveAccessTokenSession,
  traceLogFields: hoisted.mockTraceLogFields,
}));

vi.mock('../../src/config/postgresqlConfigs', () => ({
  AppDataSource: {
    getRepository: vi.fn((entity: { name: string }) => {
      if (entity?.name === 'MechanicVerifyToken') {
        return { findOne: hoisted.mockTokenRepoFindOne, find: hoisted.mockTokenRepoFind };
      }
      return { findOne: hoisted.mockMechanicRepoFindOne };
    }),
  },
}));

// jose fetches the JWKS over HTTP; stand in a key getter driven by
// mockGetSigningKey so each test picks the "public key" (an HS256 secret).
vi.mock('jose', async (importOriginal) => {
  const actual = await importOriginal<typeof import('jose')>();
  return {
    ...actual,
    createRemoteJWKSet: vi.fn(() => async () => {
      const key = await hoisted.mockGetSigningKey();
      return new TextEncoder().encode(key.getPublicKey());
    }),
  };
});

import {
  requireAuth,
  requireAuthForSetup,
  requireAuthForVerifyToken,
  requireMicroserviceAdminToken,
  requireServiceCode,
  formatDuration,
} from '../../src/middleware/mechanicMiddleware';
import { TokenStatus } from '../../src/enum';

// The JWKS mock will return this string as the "public key".
// We sign our test JWTs with the same string so jwt.verify passes natively —
// no need to mock jwt.verify itself.
const JWKS_TEST_SECRET = 'test-jwks-signing-secret';
const ISSUER = 'https://authentik.example.com/application/o/autofik-mechanic/';
const AUDIENCE = 'test-mechanic-client-id';

const FAKE_JWT = jwt.sign(
  { preferred_username: '15559876543' },
  JWKS_TEST_SECRET,
  { algorithm: 'HS256', issuer: ISSUER, audience: AUDIENCE },
);

// A structurally valid JWT that carries no preferred_username claim, used to
// exercise the "no claim, and no binding" 401 branch.
const NO_CLAIM_JWT = jwt.sign(
  { sub: 'authentik-sub-1' },
  JWKS_TEST_SECRET,
  { algorithm: 'HS256', issuer: ISSUER, audience: AUDIENCE },
);

describe('requireServiceCode', () => {
  it('rejects a service-code header that does not match the authenticated mechanic', () => {
    const { res, json, status, next } = makeReqRes();
    const req = {
      headers: { 'service-code': 'other-service' },
      authMechanic: { serviceCode: 'expected-service' },
    } as unknown as Request;

    requireServiceCode(req, res, next);

    expect(status).toHaveBeenCalledWith(400);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'INVALID_SERVICE_CODE' }));
    expect(next).not.toHaveBeenCalled();
  });

  it('allows a matching service-code header after trimming whitespace', () => {
    const { res, next } = makeReqRes();
    const req = {
      headers: { 'service-code': ' expected-service ' },
      authMechanic: { serviceCode: 'expected-service' },
    } as unknown as Request;

    requireServiceCode(req, res, next);

    expect(next).toHaveBeenCalledOnce();
  });
});

function makeReqRes(authHeader?: string) {
  const req = {
    headers: authHeader ? { authorization: authHeader } : {},
    path: '/mechanic/some-path',
  } as unknown as Request;

  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  const res = { status } as unknown as Response;
  const next = vi.fn();

  return { req, res, json, status, next };
}

describe('requireAuthForSetup', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns 401 when Authorization header is missing', async () => {
    const { req, res, next, status } = makeReqRes();
    await requireAuthForSetup(req, res, next);
    expect(status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('returns 401 when Authorization header does not match the Bearer scheme', async () => {
    const { req, res, next, status } = makeReqRes('Basic abc123');
    await requireAuthForSetup(req, res, next);
    expect(status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  // ── UUID SESSION PATH ──────────────────────────────────────────────────────

  describe('UUID session path', () => {
    it('returns 401 when session is not found in DB', async () => {
      hoisted.mockTokenRepoFindOne.mockResolvedValue(null);
      const { req, res, next, status } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await requireAuthForSetup(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 401 when the session row has no bound mechanic', async () => {
      hoisted.mockTokenRepoFindOne.mockResolvedValue({
        id: UUID_SESSION,
        deviceId: 'device-1',
        mechanic: undefined,
      });
      const { req, res, next, status } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await requireAuthForSetup(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('does not filter by expiresAt being exceeded — DB returns null for expired rows', async () => {
      hoisted.mockTokenRepoFindOne.mockResolvedValue(null);
      const { req, res, next } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await requireAuthForSetup(req, res, next);

      const callArg = hoisted.mockTokenRepoFindOne.mock.calls[0][0] as Record<string, unknown>;
      const where = callArg.where as Record<string, unknown>;
      expect(where.id).toBe(UUID_SESSION);
      expect(where.expiresAt).toBeDefined();
      expect(where.status).toBeUndefined();
    });

    it('calls next() and attaches auth for a valid active mechanic session', async () => {
      hoisted.mockTokenRepoFindOne.mockResolvedValue({
        id: UUID_SESSION,
        deviceId: 'device-1',
        mechanic: { id: 'mech-1', role: 'mechanic' },
      });
      const { req, res, next } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await requireAuthForSetup(req, res, next);
      expect(next).toHaveBeenCalledTimes(1);
      expect(req.auth).toMatchObject({
        sub: 'mech-1',
        deviceId: 'device-1',
        role: 'mechanic',
        sessionId: UUID_SESSION,
      });
    });

    it('returns 401 when the DB lookup throws', async () => {
      hoisted.mockTokenRepoFindOne.mockRejectedValue(new Error('DB unavailable'));
      const { req, res, next, status } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await requireAuthForSetup(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });
  });

  // ── AUTHENTIK JWT PATH ─────────────────────────────────────────────────────

  describe('Authentik JWT path', () => {
    it('returns 503 (retryable) when Authentik keys cannot be fetched', async () => {
      hoisted.mockGetSigningKey.mockRejectedValue(new Error('JWKS unavailable'));
      const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForSetup(req, res, next);
      expect(status).toHaveBeenCalledWith(503);
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 401 (not retryable) when no Authentik key matches the token kid', async () => {
      const { errors } = await import('jose');
      hoisted.mockGetSigningKey.mockRejectedValue(new errors.JWKSNoMatchingKey());
      const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForSetup(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 401 when JWKS returns wrong key (signature mismatch)', async () => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => 'wrong-secret' });
      const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForSetup(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 401 when AUTHENTIK_URL is unset (mechanicIssuer falls back to empty base)', async () => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
      const original = process.env.AUTHENTIK_URL;
      delete process.env.AUTHENTIK_URL;
      try {
        const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
        await requireAuthForSetup(req, res, next);
        expect(status).toHaveBeenCalledWith(401);
        expect(next).not.toHaveBeenCalled();
      } finally {
        process.env.AUTHENTIK_URL = original;
      }
    });

    it('returns 401 and handles a non-Error rejection from the JWT path gracefully', async () => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
      hoisted.mockResolveAccessTokenSession.mockRejectedValueOnce('redis exploded');
      const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForSetup(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    describe('bound access token (Redis binding present)', () => {
      beforeEach(() => {
        hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
      });

      it('returns 401 for a signature-valid JWT that was marked revoked', async () => {
        hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce('revoked');
        const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
        await requireAuthForSetup(req, res, next);
        expect(status).toHaveBeenCalledWith(401);
        expect(next).not.toHaveBeenCalled();
        expect(hoisted.mockTokenRepoFindOne).not.toHaveBeenCalled();
        expect(hoisted.mockMechanicRepoFindOne).not.toHaveBeenCalled();
      });

      it('returns 401 when the bound session is missing (expired/revoked, no legacy fallback)', async () => {
        hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce('bound-session-1');
        hoisted.mockTokenRepoFindOne.mockResolvedValue(null);
        const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
        await requireAuthForSetup(req, res, next);
        expect(status).toHaveBeenCalledWith(401);
        expect(next).not.toHaveBeenCalled();
        expect(hoisted.mockMechanicRepoFindOne).not.toHaveBeenCalled();
      });

      it('authenticates a bound JWT against exactly its own session', async () => {
        hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce('bound-session-1');
        hoisted.mockTokenRepoFindOne.mockResolvedValue({
          id: 'bound-session-1',
          deviceId: 'device-9',
          mechanic: { id: 'mech-1', role: 'mechanic' },
        });
        const { req, res, next } = makeReqRes(`Bearer ${FAKE_JWT}`);
        await requireAuthForSetup(req, res, next);
        expect(next).toHaveBeenCalledTimes(1);
        expect(req.auth).toMatchObject({
          sub: 'mech-1',
          deviceId: 'device-9',
          sessionId: 'bound-session-1',
        });
        expect(hoisted.mockMechanicRepoFindOne).not.toHaveBeenCalled();
      });
    });

    describe('legacy unbound-token fallback (no Redis binding)', () => {
      beforeEach(() => {
        hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
        hoisted.mockResolveAccessTokenSession.mockResolvedValue(null);
      });

      it('returns 401 when the JWT carries no preferred_username claim', async () => {
        const { req, res, next, status } = makeReqRes(`Bearer ${NO_CLAIM_JWT}`);
        await requireAuthForSetup(req, res, next);
        expect(status).toHaveBeenCalledWith(401);
        expect(next).not.toHaveBeenCalled();
        expect(hoisted.mockMechanicRepoFindOne).not.toHaveBeenCalled();
      });

      it('returns 401 when no local mechanic matches the JWT preferred_username', async () => {
        hoisted.mockMechanicRepoFindOne.mockResolvedValue(null);
        const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
        await requireAuthForSetup(req, res, next);
        expect(status).toHaveBeenCalledWith(401);
        expect(next).not.toHaveBeenCalled();
      });

      it('returns 401 when the mechanic has no live session', async () => {
        hoisted.mockMechanicRepoFindOne.mockResolvedValue({
          id: 'mech-1',
          phoneNumber: '+15559876543',
          role: 'mechanic',
        });
        hoisted.mockTokenRepoFindOne.mockResolvedValue(null);
        const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
        await requireAuthForSetup(req, res, next);
        expect(status).toHaveBeenCalledWith(401);
        expect(next).not.toHaveBeenCalled();
      });

      it('calls next() and attaches auth for a valid Authentik JWT', async () => {
        hoisted.mockMechanicRepoFindOne.mockResolvedValue({
          id: 'mech-1',
          phoneNumber: '+15559876543',
          role: 'mechanic',
        });
        hoisted.mockTokenRepoFindOne.mockResolvedValue({
          id: 'session-1',
          deviceId: 'device-1',
        });
        const { req, res, next } = makeReqRes(`Bearer ${FAKE_JWT}`);
        await requireAuthForSetup(req, res, next);
        expect(next).toHaveBeenCalledTimes(1);
        expect(req.auth).toMatchObject({
          sub: 'mech-1',
          role: 'mechanic',
          sessionId: 'session-1',
          deviceId: 'device-1',
        });
        const callArg = hoisted.mockTokenRepoFindOne.mock.calls[0][0] as Record<string, unknown>;
        const where = callArg.where as Record<string, unknown>;
        expect(where.mechanicId).toBe('mech-1');
        expect(where.status).toBeUndefined();
      });
    });
  });
});

// ── requireAuth ──────────────────────────────────────────────────────────────
// Same shape as requireAuthForSetup, but every session lookup additionally
// filters by TokenStatus.SUCCESS.

describe('requireAuth', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns 401 when Authorization header is missing', async () => {
    const { req, res, next, status } = makeReqRes();
    await requireAuth(req, res, next);
    expect(status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  describe('UUID session path', () => {
    it('returns 401 when session is not found in DB', async () => {
      hoisted.mockTokenRepoFindOne.mockResolvedValue(null);
      const { req, res, next, status } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await requireAuth(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('filters by TokenStatus.SUCCESS and expiresAt', async () => {
      hoisted.mockTokenRepoFindOne.mockResolvedValue(null);
      const { req, res, next } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await requireAuth(req, res, next);

      const callArg = hoisted.mockTokenRepoFindOne.mock.calls[0][0] as Record<string, unknown>;
      const where = callArg.where as Record<string, unknown>;
      expect(where.id).toBe(UUID_SESSION);
      expect(where.status).toBe(TokenStatus.SUCCESS);
      expect(where.expiresAt).toBeDefined();
    });

    it('calls next() and attaches auth for a valid active mechanic session', async () => {
      hoisted.mockTokenRepoFindOne.mockResolvedValue({
        id: UUID_SESSION,
        deviceId: 'device-1',
        mechanic: { id: 'mech-1', role: 'mechanic' },
      });
      const { req, res, next } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await requireAuth(req, res, next);
      expect(next).toHaveBeenCalledTimes(1);
      expect(req.auth).toMatchObject({
        sub: 'mech-1',
        deviceId: 'device-1',
        role: 'mechanic',
        sessionId: UUID_SESSION,
      });
    });

    it('returns 401 when the DB lookup throws', async () => {
      hoisted.mockTokenRepoFindOne.mockRejectedValue(new Error('DB unavailable'));
      const { req, res, next, status } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await requireAuth(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });
  });

  describe('Authentik JWT path', () => {
    it('returns 503 (retryable) when Authentik keys cannot be fetched', async () => {
      hoisted.mockGetSigningKey.mockRejectedValue(new Error('JWKS unavailable'));
      const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuth(req, res, next);
      expect(status).toHaveBeenCalledWith(503);
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 401 when AUTHENTIK_URL is unset (mechanicIssuer falls back to empty base)', async () => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
      const original = process.env.AUTHENTIK_URL;
      delete process.env.AUTHENTIK_URL;
      try {
        const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
        await requireAuth(req, res, next);
        expect(status).toHaveBeenCalledWith(401);
        expect(next).not.toHaveBeenCalled();
      } finally {
        process.env.AUTHENTIK_URL = original;
      }
    });

    it('returns 401 and handles a non-Error rejection from the JWT path gracefully', async () => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
      hoisted.mockResolveAccessTokenSession.mockRejectedValueOnce('redis exploded');
      const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuth(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    describe('bound access token (Redis binding present)', () => {
      beforeEach(() => {
        hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
      });

      it('returns 401 for a signature-valid JWT that was marked revoked', async () => {
        hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce('revoked');
        const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
        await requireAuth(req, res, next);
        expect(status).toHaveBeenCalledWith(401);
        expect(next).not.toHaveBeenCalled();
        expect(hoisted.mockTokenRepoFindOne).not.toHaveBeenCalled();
      });

      it('returns 401 when the bound session is missing', async () => {
        hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce('bound-session-1');
        hoisted.mockTokenRepoFindOne.mockResolvedValue(null);
        const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
        await requireAuth(req, res, next);
        expect(status).toHaveBeenCalledWith(401);
        expect(next).not.toHaveBeenCalled();
        expect(hoisted.mockMechanicRepoFindOne).not.toHaveBeenCalled();
      });

      it('authenticates a bound JWT against exactly its own session', async () => {
        hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce('bound-session-1');
        hoisted.mockTokenRepoFindOne.mockResolvedValue({
          id: 'bound-session-1',
          deviceId: 'device-9',
          mechanic: { id: 'mech-1', role: 'mechanic' },
        });
        const { req, res, next } = makeReqRes(`Bearer ${FAKE_JWT}`);
        await requireAuth(req, res, next);
        expect(next).toHaveBeenCalledTimes(1);
        expect(req.auth).toMatchObject({
          sub: 'mech-1',
          deviceId: 'device-9',
          sessionId: 'bound-session-1',
        });
        const callArg = hoisted.mockTokenRepoFindOne.mock.calls[0][0] as Record<string, unknown>;
        const where = callArg.where as Record<string, unknown>;
        expect(where.id).toBe('bound-session-1');
        expect(where.status).toBe(TokenStatus.SUCCESS);
        expect(hoisted.mockMechanicRepoFindOne).not.toHaveBeenCalled();
      });
    });

    describe('legacy unbound-token fallback (no Redis binding)', () => {
      beforeEach(() => {
        hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
        hoisted.mockResolveAccessTokenSession.mockResolvedValue(null);
      });

      it('returns 401 when the JWT carries no preferred_username claim', async () => {
        const { req, res, next, status } = makeReqRes(`Bearer ${NO_CLAIM_JWT}`);
        await requireAuth(req, res, next);
        expect(status).toHaveBeenCalledWith(401);
        expect(next).not.toHaveBeenCalled();
      });

      it('returns 401 when no local mechanic matches the JWT preferred_username', async () => {
        hoisted.mockMechanicRepoFindOne.mockResolvedValue(null);
        const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
        await requireAuth(req, res, next);
        expect(status).toHaveBeenCalledWith(401);
        expect(next).not.toHaveBeenCalled();
      });

      it('returns 401 when the mechanic has no live SUCCESS session', async () => {
        hoisted.mockMechanicRepoFindOne.mockResolvedValue({
          id: 'mech-1',
          phoneNumber: '+15559876543',
          role: 'mechanic',
        });
        hoisted.mockTokenRepoFindOne.mockResolvedValue(null);
        const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
        await requireAuth(req, res, next);
        expect(status).toHaveBeenCalledWith(401);
        expect(next).not.toHaveBeenCalled();
      });

      it('calls next() and attaches auth for a valid Authentik JWT', async () => {
        hoisted.mockMechanicRepoFindOne.mockResolvedValue({
          id: 'mech-1',
          phoneNumber: '+15559876543',
          role: 'mechanic',
        });
        hoisted.mockTokenRepoFindOne.mockResolvedValue({
          id: 'session-1',
          deviceId: 'device-1',
        });
        const { req, res, next } = makeReqRes(`Bearer ${FAKE_JWT}`);
        await requireAuth(req, res, next);
        expect(next).toHaveBeenCalledTimes(1);
        expect(req.auth).toMatchObject({
          sub: 'mech-1',
          role: 'mechanic',
          sessionId: 'session-1',
          deviceId: 'device-1',
        });
        const callArg = hoisted.mockTokenRepoFindOne.mock.calls[0][0] as Record<string, unknown>;
        const where = callArg.where as Record<string, unknown>;
        expect(where.mechanicId).toBe('mech-1');
        expect(where.status).toBe(TokenStatus.SUCCESS);
      });
    });
  });
});

// ── req.authMechanic ─────────────────────────────────────────────────────────
// Every guard hands the mechanic row it loaded to the controller, so the
// gateway's per-request verify-token / profile calls don't fetch it twice.

describe.each([
  ['requireAuthForSetup', requireAuthForSetup],
  ['requireAuth', requireAuth],
  ['requireAuthForVerifyToken', requireAuthForVerifyToken],
])('%s exposes the loaded mechanic as req.authMechanic', (_name, middleware) => {
  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
  });

  it('on the UUID session path', async () => {
    const mechanic = { id: 'mechanic-1', role: 'mechanic' };
    hoisted.mockTokenRepoFindOne.mockResolvedValue({
      id: UUID_SESSION,
      deviceId: 'device-1',
      mechanic,
    });
    const { req, res, next } = makeReqRes(`Bearer ${UUID_SESSION}`);

    await middleware(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.authMechanic).toBe(mechanic);
    // One find(), not findOne(): LIMIT plus a join costs TypeORM two queries.
    expect(hoisted.mockTokenRepoFind).toHaveBeenCalledTimes(1);
  });

  it('on the bound access-token path', async () => {
    const mechanic = { id: 'mechanic-1', role: 'mechanic' };
    hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce('bound-session-1');
    hoisted.mockTokenRepoFindOne.mockResolvedValue({
      id: 'bound-session-1',
      deviceId: 'device-1',
      mechanic,
    });
    const { req, res, next } = makeReqRes(`Bearer ${FAKE_JWT}`);

    await middleware(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.authMechanic).toBe(mechanic);
    // One find(), not findOne(): LIMIT plus a join costs TypeORM two queries.
    expect(hoisted.mockTokenRepoFind).toHaveBeenCalledTimes(1);
  });

  it('on the legacy unbound-token path', async () => {
    const mechanic = { id: 'mechanic-1', phoneNumber: '+15559876543', role: 'mechanic' };
    hoisted.mockMechanicRepoFindOne.mockResolvedValue(mechanic);
    hoisted.mockTokenRepoFindOne.mockResolvedValue({ id: 'session-1', deviceId: 'device-1' });
    const { req, res, next } = makeReqRes(`Bearer ${FAKE_JWT}`);

    await middleware(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.authMechanic).toBe(mechanic);
  });
});

// ── requireMicroserviceAdminToken ───────────────────────────────────────────
// Gates the mechanic-KYC routes that carry no bearer-token auth at all
// (list mechanics, get verify documents, set verify-document status) —
// trusted upstream admin/gateway callers only.

describe('requireMicroserviceAdminToken', () => {
  const ADMIN_TOKEN = 'super-secret-admin-token';
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.MICROSERVICE_ADMIN_TOKEN = ADMIN_TOKEN;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  function makeAdminReqRes(headerValue?: string) {
    const req = {
      headers: headerValue !== undefined ? { microservice_admin_token: headerValue } : {},
    } as unknown as Request;
    const json = vi.fn();
    const status = vi.fn(() => ({ json }));
    const res = { status } as unknown as Response;
    const next = vi.fn();
    return { req, res, json, status, next };
  }

  it('calls next() when the header matches', () => {
    const { req, res, next, status } = makeAdminReqRes(ADMIN_TOKEN);

    requireMicroserviceAdminToken(req, res, next);

    expect(next).toHaveBeenCalledOnce();
    expect(status).not.toHaveBeenCalled();
  });

  it('returns 401 when the header is missing', () => {
    const { req, res, next, status, json } = makeAdminReqRes();

    requireMicroserviceAdminToken(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(status).toHaveBeenCalledWith(401);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'INVALID_TOKEN' }));
  });

  it('returns 401 when the header value is wrong', () => {
    const { req, res, next, status } = makeAdminReqRes('not-the-token');

    requireMicroserviceAdminToken(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(status).toHaveBeenCalledWith(401);
  });

  it('returns 401 when the token is a prefix of the expected token', () => {
    const { req, res, next, status } = makeAdminReqRes(ADMIN_TOKEN.slice(0, 5));

    requireMicroserviceAdminToken(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(status).toHaveBeenCalledWith(401);
  });

  it('returns 500 when MICROSERVICE_ADMIN_TOKEN is not configured', () => {
    delete process.env.MICROSERVICE_ADMIN_TOKEN;
    const { req, res, next, status, json } = makeAdminReqRes(ADMIN_TOKEN);

    requireMicroserviceAdminToken(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'CONFIG_ERROR' }));
  });
});

// ── Rejection reasons ────────────────────────────────────────────────────────
// Every refusal notes on the request which check refused it, for the
// request's log line: most of them log nothing else, so a bare "401" could not
// tell a missing header from a revoked token or a dead session.

describe.each([
  ['requireAuthForSetup', requireAuthForSetup],
  ['requireAuth', requireAuth],
  ['requireAuthForVerifyToken', requireAuthForVerifyToken],
])('%s notes why it refused the request', (name, middleware) => {
  const MECHANIC = { id: 'mechanic-1', phoneNumber: '+15559876543', role: 'mechanic' };
  const NOW = Math.floor(Date.now() / 1000);

  let errorSpy: ReturnType<typeof vi.spyOn>;
  let warnSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    errorSpy.mockRestore();
    warnSpy.mockRestore();
  });

  async function refusal(authHeader?: string) {
    const { req, res, next, status } = makeReqRes(authHeader);
    await middleware(req, res, next);
    expect(next).not.toHaveBeenCalled();
    return {
      status: (status.mock.calls[0] as unknown[] | undefined)?.[0],
      reason: req.authRejectReason,
    };
  }

  const sign = (claims: Record<string, unknown>, audience = AUDIENCE) =>
    jwt.sign(claims, JWKS_TEST_SECRET, { algorithm: 'HS256', issuer: ISSUER, audience });

  it('missing_bearer_token when there is no Authorization header', async () => {
    expect(await refusal()).toEqual({ status: 401, reason: 'missing_bearer_token' });
  });

  it('session_not_found when a session UUID names no live session', async () => {
    hoisted.mockTokenRepoFindOne.mockResolvedValueOnce(null);
    expect(await refusal(`Bearer ${UUID_SESSION}`)).toEqual({
      status: 401,
      reason: 'session_not_found',
    });
  });

  it('session_lookup_failed, still a 401, when the session UUID lookup throws', async () => {
    hoisted.mockTokenRepoFindOne.mockRejectedValueOnce(new Error('db down'));
    expect(await refusal(`Bearer ${UUID_SESSION}`)).toEqual({
      status: 401,
      reason: 'session_lookup_failed',
    });
    expect(errorSpy).toHaveBeenCalledWith(`[${name}] session lookup failed:`, 'db down', {});
  });

  it('jwt_expired for an expired access token', async () => {
    const expired = sign({ preferred_username: '15559876543', iat: NOW - 7200, exp: NOW - 3600 });
    expect(await refusal(`Bearer ${expired}`)).toEqual({ status: 401, reason: 'jwt_expired' });
  });

  it('jwt_claim_invalid for a token minted for another client', async () => {
    const foreign = sign({ preferred_username: '15559876543' }, 'another-client');
    expect(await refusal(`Bearer ${foreign}`)).toEqual({
      status: 401,
      reason: 'jwt_claim_invalid',
    });
  });

  it('jwt_invalid for a bad signature', async () => {
    hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => 'wrong-secret' });
    expect(await refusal(`Bearer ${FAKE_JWT}`)).toEqual({ status: 401, reason: 'jwt_invalid' });
  });

  it("auth_keys_unavailable, with a 503, when Authentik's keys cannot be fetched", async () => {
    hoisted.mockGetSigningKey.mockRejectedValueOnce(new Error('connect ECONNREFUSED'));
    expect(await refusal(`Bearer ${FAKE_JWT}`)).toEqual({
      status: 503,
      reason: 'auth_keys_unavailable',
    });
  });

  it('token_revoked when Redis marks the token revoked', async () => {
    hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce('revoked');
    expect(await refusal(`Bearer ${FAKE_JWT}`)).toEqual({ status: 401, reason: 'token_revoked' });
  });

  it('bound_session_not_found when the bound session is gone', async () => {
    hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce('bound-session-1');
    hoisted.mockTokenRepoFindOne.mockResolvedValueOnce(null);
    expect(await refusal(`Bearer ${FAKE_JWT}`)).toEqual({
      status: 401,
      reason: 'bound_session_not_found',
    });
  });

  it('session_lookup_failed, still a 401, when Redis cannot answer', async () => {
    hoisted.mockResolveAccessTokenSession.mockRejectedValueOnce(new Error('redis timeout'));
    expect(await refusal(`Bearer ${FAKE_JWT}`)).toEqual({
      status: 401,
      reason: 'session_lookup_failed',
    });
    // Not mislabelled as a JWT failure any more.
    expect(errorSpy).not.toHaveBeenCalledWith(
      `[${name}] JWT verification failed:`,
      expect.anything(),
      expect.anything(),
    );
  });

  it('no_username_claim for an unbound token without preferred_username', async () => {
    expect(await refusal(`Bearer ${NO_CLAIM_JWT}`)).toEqual({
      status: 401,
      reason: 'no_username_claim',
    });
  });

  it('legacy_mechanic_not_found when no mechanic has the claimed phone number', async () => {
    hoisted.mockMechanicRepoFindOne.mockResolvedValueOnce(null);
    expect(await refusal(`Bearer ${FAKE_JWT}`)).toEqual({
      status: 401,
      reason: 'legacy_mechanic_not_found',
    });
  });

  it('legacy_session_not_found when the mechanic has no live session', async () => {
    hoisted.mockMechanicRepoFindOne.mockResolvedValueOnce(MECHANIC);
    hoisted.mockTokenRepoFindOne.mockResolvedValueOnce(null);
    expect(await refusal(`Bearer ${FAKE_JWT}`)).toEqual({
      status: 401,
      reason: 'legacy_session_not_found',
    });
  });

  it('leaves no reason on a request it lets through', async () => {
    hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce('bound-session-1');
    hoisted.mockTokenRepoFindOne.mockResolvedValueOnce({
      id: 'bound-session-1',
      deviceId: 'device-1',
      status: TokenStatus.SUCCESS,
      mechanic: MECHANIC,
    });
    const { req, res, next } = makeReqRes(`Bearer ${FAKE_JWT}`);
    await middleware(req, res, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(req.authRejectReason).toBeUndefined();
  });

  it('names the reason on the JWT failure line itself', async () => {
    const foreign = sign({ preferred_username: '15559876543' }, 'another-client');
    const cases: Array<[string, () => void, string]> = [
      [foreign, () => {}, 'jwt_claim_invalid'],
      [
        FAKE_JWT,
        () =>
          hoisted.mockGetSigningKey.mockResolvedValueOnce({ getPublicKey: () => 'wrong-secret' }),
        'jwt_invalid',
      ],
      [
        FAKE_JWT,
        () => hoisted.mockGetSigningKey.mockRejectedValueOnce(new Error('connect ECONNREFUSED')),
        'auth_keys_unavailable',
      ],
    ];
    for (const [token, arrange, reason] of cases) {
      errorSpy.mockClear();
      arrange();
      const refused = await refusal(`Bearer ${token}`);
      expect(refused.reason).toBe(reason);
      expect(errorSpy).toHaveBeenCalledWith(
        `[${name}] JWT verification failed:`,
        expect.any(String),
        expect.objectContaining({ reason }),
      );
    }
  });

  it('logs an expired token as an old token: when it expired and when it was sent', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-19T01:08:04.000Z'));
    hoisted.mockTraceLogFields.mockReturnValue({ trace_id: 't-1', span_id: 's-1' });
    try {
      const exp = Date.parse('2026-12-18T13:04:28.000Z') / 1000;
      const expired = sign({ preferred_username: '15559876543', iat: exp - 3600, exp });
      const { req, res, next } = makeReqRes(`Bearer ${expired}`);
      Object.assign(req, { baseUrl: '/api/mechanic', route: { path: '/verify-billing/token' } });

      await middleware(req, res, next);

      expect(req.authRejectReason).toBe('jwt_expired');
      expect(warnSpy).toHaveBeenCalledWith(`[${name}] old access token rejected`, {
        reason: 'jwt_expired',
        route: '/api/mechanic/verify-billing/token',
        expiredAt: '2026-12-18T13:04:28.000Z',
        rejectedAt: '2026-12-19T01:08:04.000Z',
        expiredSecondsAgo: 43416,
        expiredAgo: '12h 3m 36s',
        trace_id: 't-1',
        span_id: 's-1',
      });
      // One line, as a warning: not also the "JWT verification failed" error.
      expect(errorSpy).not.toHaveBeenCalled();
      const logged = JSON.stringify(warnSpy.mock.calls);
      expect(logged).not.toContain(expired);
      expect(logged).not.toContain('15559876543');
    } finally {
      hoisted.mockTraceLogFields.mockReturnValue({});
      vi.useRealTimers();
    }
  });

  it('logs a revoked token as an old token, with its own issue and expiry times', async () => {
    const iat = NOW - 600;
    const exp = NOW + 3000;
    const replaced = sign({ preferred_username: '15559876543', iat, exp });
    hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce('revoked');
    const { req, res, next } = makeReqRes(`Bearer ${replaced}`);
    Object.assign(req, { baseUrl: '/api/mechanic', route: { path: '/info' } });

    await middleware(req, res, next);

    expect(req.authRejectReason).toBe('token_revoked');
    expect(warnSpy).toHaveBeenCalledWith(`[${name}] old access token rejected`, {
      reason: 'token_revoked',
      route: '/api/mechanic/info',
      issuedAt: new Date(iat * 1000).toISOString(),
      expiresAt: new Date(exp * 1000).toISOString(),
    });
    const logged = JSON.stringify(warnSpy.mock.calls);
    expect(logged).not.toContain(replaced);
    expect(logged).not.toContain('15559876543');
  });
});

describe('requireMicroserviceAdminToken rejection reason', () => {
  it('notes invalid_admin_token on a wrong token', () => {
    process.env.MICROSERVICE_ADMIN_TOKEN = 'expected-secret';
    const { res, next } = makeReqRes();
    const req = { headers: { microservice_admin_token: 'wrong' } } as unknown as Request;
    requireMicroserviceAdminToken(req, res, next);
    expect(req.authRejectReason).toBe('invalid_admin_token');
    expect(next).not.toHaveBeenCalled();
    delete process.env.MICROSERVICE_ADMIN_TOKEN;
  });
});

describe('formatDuration', () => {
  it.each([
    [0, '0s'],
    [59, '59s'],
    [43416, '12h 3m 36s'],
    [2 * 86400 + 300, '2d 5m'],
    [-5, '0s'],
  ])('%i seconds reads as %s', (seconds, text) => {
    expect(formatDuration(seconds)).toBe(text);
  });
});
