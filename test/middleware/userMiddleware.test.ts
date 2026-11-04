import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';
import jwt from 'jsonwebtoken';

const UUID_SESSION = '11111111-1111-1111-1111-111111111111';

// Set env vars before the middleware module is imported so the module-level
// `baseUrl` and `slug` constants are computed with the right values.
const hoisted = vi.hoisted(() => {
  process.env.AUTHENTIK_URL = 'https://authentik.example.com';
  process.env.AUTHENTIK_APP_SLUG = 'autofik';
  process.env.AUTHENTIK_CLIENT_ID = 'test-client-id';

  const mockTokenRepoFindOne = vi.fn();

  return {
    mockTokenRepoFindOne,
    // Session-by-id lookups go through find() so they cost one query (see
    // findSessionWithUser). By default it serves whatever findOne is stubbed with,
    // so a test stubs "the session row" in one place.
    mockTokenRepoFind: vi.fn(async (opts: unknown) => {
      const session = await mockTokenRepoFindOne(opts);
      return session ? [session] : [];
    }),
    mockUserRepoFindOne: vi.fn(),
    mockGetSigningKey: vi.fn(),
    // Default: no Redis binding — JWTs take the legacy preferred_username path,
    // matching the pre-binding behavior the older tests were written against.
    mockResolveAccessTokenSession: vi.fn(async (): Promise<string | null> => null),
  };
});

vi.mock('../../src/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/utils')>()),
  resolveAccessTokenSession: hoisted.mockResolveAccessTokenSession,
}));

vi.mock('../../src/config/postgresqlConfigs', () => ({
  AppDataSource: {
    getRepository: vi.fn((entity: { name: string }) => {
      if (entity?.name === 'VerifyToken') {
        return { findOne: hoisted.mockTokenRepoFindOne, find: hoisted.mockTokenRepoFind };
      }
      return { findOne: hoisted.mockUserRepoFindOne };
    }),
  },
}));

vi.mock('jwks-rsa', () => ({
  default: vi.fn(() => ({ getSigningKey: hoisted.mockGetSigningKey })),
}));

import {
  requireAuth,
  requireAuthForSetup,
  requireAuthForVerifyToken,
} from '../../src/middleware/userMiddleware';
import { TokenStatus, UserStatus } from '../../src/enum';

// The JWKS mock will return this string as the "public key".
// We sign our test JWTs with the same string so jwt.verify passes natively —
// no need to mock jwt.verify itself.
const JWKS_TEST_SECRET = 'test-jwks-signing-secret';
const ISSUER = 'https://authentik.example.com/application/o/autofik/';
const AUDIENCE = 'test-client-id';

const FAKE_JWT = jwt.sign(
  { preferred_username: '15551234567' },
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

function makeReqRes(authHeader?: string) {
  const req = {
    headers: authHeader ? { authorization: authHeader } : {},
  } as unknown as Request;

  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  const res = { status } as unknown as Response;
  const next = vi.fn();

  return { req, res, json, status, next };
}

// ── requireAuthForSetup ──────────────────────────────────────────────────────
// Same shape as requireAuth, but (like requireAuthForVerifyToken) doesn't
// filter sessions by TokenStatus.SUCCESS — this guard runs during initial
// profile setup, before a session has ever reached SUCCESS. Unlike
// requireAuthForVerifyToken, a suspended user still gets the generic
// invalid-token 401 (not "user not complete profile").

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

  describe('UUID session path', () => {
    it('returns 401 when session is not found in DB', async () => {
      hoisted.mockTokenRepoFindOne.mockResolvedValue(null);
      const { req, res, next, status } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await requireAuthForSetup(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('does not filter by TokenStatus — an UNAUTH session still resolves', async () => {
      hoisted.mockTokenRepoFindOne.mockResolvedValue(null);
      const { req, res, next } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await requireAuthForSetup(req, res, next);

      const callArg = hoisted.mockTokenRepoFindOne.mock.calls[0][0] as Record<string, unknown>;
      const where = callArg.where as Record<string, unknown>;
      expect(where.id).toBe(UUID_SESSION);
      expect(where.status).toBeUndefined();
      expect(where.expiresAt).toBeDefined();
    });

    it('returns 401 for a suspended user', async () => {
      hoisted.mockTokenRepoFindOne.mockResolvedValue({
        id: UUID_SESSION,
        deviceId: 'device-1',
        user: { id: 'user-1', role: 'user', userStatus: UserStatus.SUSPENDED },
      });
      const { req, res, next, status } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await requireAuthForSetup(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('calls next() and attaches auth for a valid active session', async () => {
      hoisted.mockTokenRepoFindOne.mockResolvedValue({
        id: UUID_SESSION,
        deviceId: 'device-1',
        user: { id: 'user-1', role: 'user', userStatus: UserStatus.ACTIVE },
      });
      const { req, res, next } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await requireAuthForSetup(req, res, next);
      expect(next).toHaveBeenCalledTimes(1);
      expect(req.auth).toMatchObject({
        sub: 'user-1',
        deviceId: 'device-1',
        role: 'user',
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

  describe('Authentik JWT path', () => {
    it('returns 401 when JWKS key retrieval fails', async () => {
      hoisted.mockGetSigningKey.mockRejectedValue(new Error('JWKS unavailable'));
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

    it('returns 401 and handles a non-Error rejection from the JWT path gracefully', async () => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
      hoisted.mockResolveAccessTokenSession.mockRejectedValueOnce('redis exploded');
      const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForSetup(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 401 when no local user matches the JWT preferred_username', async () => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
      hoisted.mockUserRepoFindOne.mockResolvedValue(null);
      const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForSetup(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 401 when the JWT carries no preferred_username claim and no binding exists', async () => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
      const { req, res, next, status } = makeReqRes(`Bearer ${NO_CLAIM_JWT}`);
      await requireAuthForSetup(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
      expect(hoisted.mockUserRepoFindOne).not.toHaveBeenCalled();
    });

    it('calls next() and attaches auth for a valid Authentik JWT', async () => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
      hoisted.mockUserRepoFindOne.mockResolvedValue({
        id: 'user-1',
        phoneNumber: '+15551234567',
        role: 'user',
      });
      hoisted.mockTokenRepoFindOne.mockResolvedValue({
        id: 'session-1',
        deviceId: 'device-1',
      });
      const { req, res, next } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForSetup(req, res, next);
      expect(next).toHaveBeenCalledTimes(1);
      expect(req.auth).toMatchObject({
        sub: 'user-1',
        role: 'user',
        sessionId: 'session-1',
        deviceId: 'device-1',
      });
      const callArg = hoisted.mockTokenRepoFindOne.mock.calls[0][0] as Record<string, unknown>;
      const where = callArg.where as Record<string, unknown>;
      expect(where.userId).toBe('user-1');
      expect(where.status).toBeUndefined();
    });

    it('returns 401 when JWT is valid but no active session exists — e.g. after logout', async () => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
      hoisted.mockUserRepoFindOne.mockResolvedValue({
        id: 'user-1',
        phoneNumber: '+15551234567',
        role: 'user',
      });
      hoisted.mockTokenRepoFindOne.mockResolvedValue(null);
      const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForSetup(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });
  });

  describe('bound/revoked access tokens', () => {
    beforeEach(() => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
    });

    it('returns 401 for a signature-valid JWT that was marked revoked (logout)', async () => {
      hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce('revoked');

      const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForSetup(req, res, next);

      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
      expect(hoisted.mockTokenRepoFindOne).not.toHaveBeenCalled();
      expect(hoisted.mockUserRepoFindOne).not.toHaveBeenCalled();
    });

    it('authenticates a bound JWT against exactly its own session', async () => {
      hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce('bound-session-1');
      hoisted.mockTokenRepoFindOne.mockResolvedValue({
        id: 'bound-session-1',
        deviceId: 'device-9',
        user: { id: 'user-1', role: 'user', userStatus: UserStatus.ACTIVE },
      });

      const { req, res, next } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForSetup(req, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(req.auth).toMatchObject({
        sub: 'user-1',
        deviceId: 'device-9',
        sessionId: 'bound-session-1',
      });
      expect(hoisted.mockUserRepoFindOne).not.toHaveBeenCalled();
    });

    it('returns 401 when the bound session is revoked or expired — no legacy fallback', async () => {
      hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce('bound-session-1');
      hoisted.mockTokenRepoFindOne.mockResolvedValue(null);

      const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForSetup(req, res, next);

      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
      expect(hoisted.mockUserRepoFindOne).not.toHaveBeenCalled();
    });

    it('returns 401 for a bound session whose user is suspended', async () => {
      hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce('bound-session-1');
      hoisted.mockTokenRepoFindOne.mockResolvedValue({
        id: 'bound-session-1',
        deviceId: 'device-9',
        user: { id: 'user-1', role: 'user', userStatus: UserStatus.SUSPENDED },
      });

      const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForSetup(req, res, next);

      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('falls back to the legacy preferred_username path when no binding exists', async () => {
      hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce(null);
      hoisted.mockUserRepoFindOne.mockResolvedValue({
        id: 'user-1',
        phoneNumber: '+15551234567',
        role: 'user',
        userStatus: UserStatus.ACTIVE,
      });
      hoisted.mockTokenRepoFindOne.mockResolvedValue({
        id: 'legacy-session-1',
        deviceId: 'device-1',
        user: { id: 'user-1' },
      });

      const { req, res, next } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForSetup(req, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(hoisted.mockUserRepoFindOne).toHaveBeenCalled();
      expect(req.auth).toMatchObject({ sub: 'user-1', sessionId: 'legacy-session-1' });
    });
  });
});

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

  // ── UUID SESSION PATH ──────────────────────────────────────────────────────

  describe('UUID session path', () => {
    it('returns 401 when session is not found in DB', async () => {
      hoisted.mockTokenRepoFindOne.mockResolvedValue(null);
      const { req, res, next, status } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await requireAuth(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 401 when session is expired — DB returns null due to expiresAt filter (Vuln 2 fix)', async () => {
      // The MoreThan(new Date()) clause causes the DB to return null for expired rows.
      // Simulate that: mockResolvedValue(null) already set in beforeEach.
      const { req, res, next, status } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await requireAuth(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('passes expiresAt MoreThan constraint to the DB query (Vuln 2 fix)', async () => {
      hoisted.mockTokenRepoFindOne.mockResolvedValue(null);
      const { req, res, next } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await requireAuth(req, res, next);

      const callArg = hoisted.mockTokenRepoFindOne.mock.calls[0][0] as Record<string, unknown>;
      const where = callArg.where as Record<string, unknown>;
      expect(where.id).toBe(UUID_SESSION);
      expect(where.expiresAt).toBeDefined();
    });

    it('returns 401 for a suspended user', async () => {
      hoisted.mockTokenRepoFindOne.mockResolvedValue({
        id: UUID_SESSION,
        deviceId: 'device-1',
        status: TokenStatus.SUCCESS,
        user: { id: 'user-1', role: 'user', userStatus: UserStatus.SUSPENDED },
      });
      const { req, res, next, status } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await requireAuth(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('calls next() and attaches auth for a valid active session', async () => {
      hoisted.mockTokenRepoFindOne.mockResolvedValue({
        id: UUID_SESSION,
        deviceId: 'device-1',
        status: TokenStatus.SUCCESS,
        user: { id: 'user-1', role: 'user', userStatus: UserStatus.ACTIVE },
      });
      const { req, res, next } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await requireAuth(req, res, next);
      expect(next).toHaveBeenCalledTimes(1);
      expect(req.auth).toMatchObject({
        sub: 'user-1',
        deviceId: 'device-1',
        role: 'user',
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

  // ── AUTHENTIK JWT PATH ─────────────────────────────────────────────────────

  describe('Authentik JWT path', () => {
    it('returns 401 when JWKS key retrieval fails', async () => {
      hoisted.mockGetSigningKey.mockRejectedValue(new Error('JWKS unavailable'));
      const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuth(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 401 when JWKS returns wrong key (signature mismatch)', async () => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => 'wrong-secret' });
      const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuth(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 401 when the JWT carries no preferred_username claim and no binding exists', async () => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
      const { req, res, next, status } = makeReqRes(`Bearer ${NO_CLAIM_JWT}`);
      await requireAuth(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
      expect(hoisted.mockUserRepoFindOne).not.toHaveBeenCalled();
    });

    it('returns 401 and handles a non-Error rejection from the JWT path gracefully', async () => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
      hoisted.mockResolveAccessTokenSession.mockRejectedValueOnce('redis exploded');
      const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuth(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 401 when no local user matches the JWT preferred_username', async () => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
      hoisted.mockUserRepoFindOne.mockResolvedValue(null);
      const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuth(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('calls next() and attaches auth for a valid Authentik JWT', async () => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
      hoisted.mockUserRepoFindOne.mockResolvedValue({
        id: 'user-1',
        phoneNumber: '+15551234567',
        role: 'user',
      });
      hoisted.mockTokenRepoFindOne.mockResolvedValue({
        id: 'session-1',
        deviceId: 'device-1',
      });
      const { req, res, next } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuth(req, res, next);
      expect(next).toHaveBeenCalledTimes(1);
      expect(req.auth).toMatchObject({
        sub: 'user-1',
        role: 'user',
        sessionId: 'session-1',
        deviceId: 'device-1',
      });
    });

    it('old accessToken still works after /token/refresh — JWTs cannot be revoked mid-lifetime', async () => {
      // After refresh the session row is still SUCCESS (only the stored OAuth2 refresh
      // token rotates internally). The old Authentik JWT keeps passing JWKS verification
      // until its exp claim lapses (~30 min). This is expected behaviour.
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
      hoisted.mockUserRepoFindOne.mockResolvedValue({
        id: 'user-1',
        phoneNumber: '+15551234567',
        role: 'user',
      });
      hoisted.mockTokenRepoFindOne.mockResolvedValue({
        id: 'session-1',
        deviceId: 'device-1',
        status: 'success', // session still active after refresh
      });

      const { req, res, next } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuth(req, res, next);

      // Old JWT still accepted — session is active and signature is valid
      expect(next).toHaveBeenCalledTimes(1);
    });

    it('returns 401 when JWT is valid but no active session exists — e.g. after logout', async () => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
      hoisted.mockUserRepoFindOne.mockResolvedValue({
        id: 'user-1',
        phoneNumber: '+15551234567',
        role: 'user',
      });
      // Session was revoked on logout (status → UNAUTH), DB returns null
      hoisted.mockTokenRepoFindOne.mockResolvedValue(null);
      const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuth(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });
  });
});

// ── REDIS-BOUND TOKEN PATH ───────────────────────────────────────────────────
// These cover the token→session binding added by the full-token-lifecycle
// branch: a JWT bound to a session dies with that session, and a token marked
// revoked dies immediately, regardless of signature validity.

describe('requireAuth — bound/revoked access tokens', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
  });

  it('returns 401 for a signature-valid JWT that was marked revoked (logout)', async () => {
    hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce('revoked');

    const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
    await requireAuth(req, res, next);

    expect(status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
    // Revocation must short-circuit before any DB lookup
    expect(hoisted.mockTokenRepoFindOne).not.toHaveBeenCalled();
    expect(hoisted.mockUserRepoFindOne).not.toHaveBeenCalled();
  });

  it('authenticates a bound JWT against exactly its own session', async () => {
    hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce('bound-session-1');
    hoisted.mockTokenRepoFindOne.mockResolvedValue({
      id: 'bound-session-1',
      deviceId: 'device-9',
      status: TokenStatus.SUCCESS,
      user: { id: 'user-1', role: 'user', userStatus: UserStatus.ACTIVE },
    });

    const { req, res, next } = makeReqRes(`Bearer ${FAKE_JWT}`);
    await requireAuth(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.auth).toMatchObject({ sub: 'user-1', deviceId: 'device-9', sessionId: 'bound-session-1' });
    const where = (hoisted.mockTokenRepoFindOne.mock.calls[0][0] as Record<string, any>).where;
    expect(where.id).toBe('bound-session-1');
    // The bound path needs no claims — the phone-based user lookup must not run
    expect(hoisted.mockUserRepoFindOne).not.toHaveBeenCalled();
  });

  it('returns 401 when the bound session is revoked or expired — no legacy fallback', async () => {
    hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce('bound-session-1');
    hoisted.mockTokenRepoFindOne.mockResolvedValue(null);

    const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
    await requireAuth(req, res, next);

    expect(status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
    // A bound-but-dead token must NOT fall through to the preferred_username path
    expect(hoisted.mockUserRepoFindOne).not.toHaveBeenCalled();
  });

  it('returns 401 for a bound session whose user is suspended', async () => {
    hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce('bound-session-1');
    hoisted.mockTokenRepoFindOne.mockResolvedValue({
      id: 'bound-session-1',
      deviceId: 'device-9',
      status: TokenStatus.SUCCESS,
      user: { id: 'user-1', role: 'user', userStatus: UserStatus.SUSPENDED },
    });

    const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
    await requireAuth(req, res, next);

    expect(status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('falls back to the legacy preferred_username path when no binding exists', async () => {
    hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce(null);
    hoisted.mockUserRepoFindOne.mockResolvedValue({
      id: 'user-1',
      phoneNumber: '+15551234567',
      role: 'user',
      userStatus: UserStatus.ACTIVE,
    });
    hoisted.mockTokenRepoFindOne.mockResolvedValue({
      id: 'legacy-session-1',
      deviceId: 'device-1',
      status: TokenStatus.SUCCESS,
      user: { id: 'user-1' },
    });

    const { req, res, next } = makeReqRes(`Bearer ${FAKE_JWT}`);
    await requireAuth(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(hoisted.mockUserRepoFindOne).toHaveBeenCalled();
    expect(req.auth).toMatchObject({ sub: 'user-1', sessionId: 'legacy-session-1' });
  });
});

// ── requireAuthForVerifyToken ────────────────────────────────────────────────
// Same shape as requireAuth, but (a) doesn't filter sessions by TokenStatus.SUCCESS
// and (b) a suspended user gets "user not complete profile" (401) instead of the
// generic invalid-token failure — verify-token is polled during profile setup,
// before a session ever reaches SUCCESS.

describe('requireAuthForVerifyToken', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns 401 when Authorization header is missing', async () => {
    const { req, res, next, status } = makeReqRes();
    await requireAuthForVerifyToken(req, res, next);
    expect(status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  describe('UUID session path', () => {
    it('returns 401 when session is not found in DB', async () => {
      hoisted.mockTokenRepoFindOne.mockResolvedValue(null);
      const { req, res, next, status } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await requireAuthForVerifyToken(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('does not filter by TokenStatus — an UNAUTH session still resolves', async () => {
      hoisted.mockTokenRepoFindOne.mockResolvedValue(null);
      const { req, res, next } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await requireAuthForVerifyToken(req, res, next);

      const callArg = hoisted.mockTokenRepoFindOne.mock.calls[0][0] as Record<string, unknown>;
      const where = callArg.where as Record<string, unknown>;
      expect(where.id).toBe(UUID_SESSION);
      expect(where.status).toBeUndefined();
    });

    it('returns 401 "user not complete profile" for a suspended user', async () => {
      hoisted.mockTokenRepoFindOne.mockResolvedValue({
        id: UUID_SESSION,
        deviceId: 'device-1',
        user: { id: 'user-1', role: 'user', userStatus: UserStatus.SUSPENDED },
      });
      const { req, res, next, status, json } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await requireAuthForVerifyToken(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'user not complete profile' }),
      );
      expect(next).not.toHaveBeenCalled();
    });

    it('calls next() and attaches auth for a valid active session, regardless of status', async () => {
      hoisted.mockTokenRepoFindOne.mockResolvedValue({
        id: UUID_SESSION,
        deviceId: 'device-1',
        user: { id: 'user-1', role: 'user', userStatus: UserStatus.ACTIVE },
      });
      const { req, res, next } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await requireAuthForVerifyToken(req, res, next);
      expect(next).toHaveBeenCalledTimes(1);
      expect(req.auth).toMatchObject({
        sub: 'user-1',
        deviceId: 'device-1',
        role: 'user',
        sessionId: UUID_SESSION,
      });
    });

    it('returns 401 when the DB lookup throws', async () => {
      hoisted.mockTokenRepoFindOne.mockRejectedValue(new Error('DB unavailable'));
      const { req, res, next, status } = makeReqRes(`Bearer ${UUID_SESSION}`);
      await requireAuthForVerifyToken(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });
  });

  describe('Authentik JWT path', () => {
    it('returns 401 when JWKS key retrieval fails', async () => {
      hoisted.mockGetSigningKey.mockRejectedValue(new Error('JWKS unavailable'));
      const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForVerifyToken(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 401 when the JWT carries no preferred_username claim and no binding exists', async () => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
      const { req, res, next, status } = makeReqRes(`Bearer ${NO_CLAIM_JWT}`);
      await requireAuthForVerifyToken(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
      expect(hoisted.mockUserRepoFindOne).not.toHaveBeenCalled();
    });

    it('returns 401 and handles a non-Error rejection from the JWT path gracefully', async () => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
      hoisted.mockResolveAccessTokenSession.mockRejectedValueOnce('redis exploded');
      const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForVerifyToken(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 401 when no local user matches the JWT preferred_username', async () => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
      hoisted.mockUserRepoFindOne.mockResolvedValue(null);
      const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForVerifyToken(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('calls next() and attaches auth for a valid Authentik JWT', async () => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
      hoisted.mockUserRepoFindOne.mockResolvedValue({
        id: 'user-1',
        phoneNumber: '+15551234567',
        role: 'user',
      });
      hoisted.mockTokenRepoFindOne.mockResolvedValue({
        id: 'session-1',
        deviceId: 'device-1',
      });
      const { req, res, next } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForVerifyToken(req, res, next);
      expect(next).toHaveBeenCalledTimes(1);
      expect(req.auth).toMatchObject({
        sub: 'user-1',
        role: 'user',
        sessionId: 'session-1',
        deviceId: 'device-1',
      });
    });

    it('returns 401 when JWT is valid but no active session exists', async () => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
      hoisted.mockUserRepoFindOne.mockResolvedValue({
        id: 'user-1',
        phoneNumber: '+15551234567',
        role: 'user',
      });
      hoisted.mockTokenRepoFindOne.mockResolvedValue(null);
      const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForVerifyToken(req, res, next);
      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });
  });

  describe('bound/revoked access tokens', () => {
    beforeEach(() => {
      hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
    });

    it('returns 401 for a signature-valid JWT that was marked revoked (logout)', async () => {
      hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce('revoked');

      const { req, res, next, status } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForVerifyToken(req, res, next);

      expect(status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
      expect(hoisted.mockTokenRepoFindOne).not.toHaveBeenCalled();
      expect(hoisted.mockUserRepoFindOne).not.toHaveBeenCalled();
    });

    it('authenticates a bound JWT against exactly its own session', async () => {
      hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce('bound-session-1');
      hoisted.mockTokenRepoFindOne.mockResolvedValue({
        id: 'bound-session-1',
        deviceId: 'device-9',
        user: { id: 'user-1', role: 'user', userStatus: UserStatus.ACTIVE },
      });

      const { req, res, next } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForVerifyToken(req, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(req.auth).toMatchObject({
        sub: 'user-1',
        deviceId: 'device-9',
        sessionId: 'bound-session-1',
      });
      expect(hoisted.mockUserRepoFindOne).not.toHaveBeenCalled();
    });

    it('returns "user not complete profile" for a bound session whose user is suspended', async () => {
      hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce('bound-session-1');
      hoisted.mockTokenRepoFindOne.mockResolvedValue({
        id: 'bound-session-1',
        deviceId: 'device-9',
        user: { id: 'user-1', role: 'user', userStatus: UserStatus.SUSPENDED },
      });

      const { req, res, next, status, json } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForVerifyToken(req, res, next);

      expect(status).toHaveBeenCalledWith(401);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'user not complete profile' }),
      );
      expect(next).not.toHaveBeenCalled();
    });

    it('falls back to the legacy preferred_username path when no binding exists', async () => {
      hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce(null);
      hoisted.mockUserRepoFindOne.mockResolvedValue({
        id: 'user-1',
        phoneNumber: '+15551234567',
        role: 'user',
        userStatus: UserStatus.ACTIVE,
      });
      hoisted.mockTokenRepoFindOne.mockResolvedValue({
        id: 'legacy-session-1',
        deviceId: 'device-1',
        user: { id: 'user-1' },
      });

      const { req, res, next } = makeReqRes(`Bearer ${FAKE_JWT}`);
      await requireAuthForVerifyToken(req, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(hoisted.mockUserRepoFindOne).toHaveBeenCalled();
      expect(req.auth).toMatchObject({ sub: 'user-1', sessionId: 'legacy-session-1' });
    });
  });
});

// ── req.authUser ─────────────────────────────────────────────────────────────
// Every guard hands the user row it loaded to the controller, so the
// gateway's per-request verify-token / profile calls don't fetch it twice.

describe.each([
  ['requireAuthForSetup', requireAuthForSetup],
  ['requireAuth', requireAuth],
  ['requireAuthForVerifyToken', requireAuthForVerifyToken],
])('%s exposes the loaded user as req.authUser', (_name, middleware) => {
  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
  });

  it('on the UUID session path', async () => {
    const user = { id: 'user-1', role: 'user', userStatus: UserStatus.ACTIVE };
    hoisted.mockTokenRepoFindOne.mockResolvedValue({
      id: UUID_SESSION,
      deviceId: 'device-1',
      user,
    });
    const { req, res, next } = makeReqRes(`Bearer ${UUID_SESSION}`);

    await middleware(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.authUser).toBe(user);
    // One find(), not findOne(): LIMIT plus a join costs TypeORM two queries.
    expect(hoisted.mockTokenRepoFind).toHaveBeenCalledTimes(1);
  });

  it('on the bound access-token path', async () => {
    const user = { id: 'user-1', role: 'user', userStatus: UserStatus.ACTIVE };
    hoisted.mockResolveAccessTokenSession.mockResolvedValueOnce('bound-session-1');
    hoisted.mockTokenRepoFindOne.mockResolvedValue({
      id: 'bound-session-1',
      deviceId: 'device-1',
      user,
    });
    const { req, res, next } = makeReqRes(`Bearer ${FAKE_JWT}`);

    await middleware(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.authUser).toBe(user);
    // One find(), not findOne(): LIMIT plus a join costs TypeORM two queries.
    expect(hoisted.mockTokenRepoFind).toHaveBeenCalledTimes(1);
  });

  it('on the legacy unbound-token path', async () => {
    const user = { id: 'user-1', phoneNumber: '+15551234567', role: 'user' };
    hoisted.mockUserRepoFindOne.mockResolvedValue(user);
    hoisted.mockTokenRepoFindOne.mockResolvedValue({ id: 'session-1', deviceId: 'device-1' });
    const { req, res, next } = makeReqRes(`Bearer ${FAKE_JWT}`);

    await middleware(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.authUser).toBe(user);
  });
});
