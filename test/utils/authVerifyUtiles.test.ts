import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request } from 'express';
import jwt from 'jsonwebtoken';

// Set env vars before the module is imported so its module-level baseUrl/slug
// constants are computed with the right values.
const hoisted = vi.hoisted(() => {
  process.env.AUTHENTIK_URL = 'https://authentik.example.com';
  process.env.AUTHENTIK_MECHANIC_FREELAND_APP_SLUG = 'autofik-mechanic';
  process.env.AUTHENTIK_MECHANIC_FREELAND_CLIENT_ID = 'test-mechanic-client-id';

  return {
    mockGetSigningKey: vi.fn(),
    mockReload: vi.fn(),
  };
});

// jose fetches the JWKS over HTTP; stand in a key getter driven by
// mockGetSigningKey so each test picks the "public key" (an HS256 secret).
vi.mock('jose', async (importOriginal) => {
  const actual = await importOriginal<typeof import('jose')>();
  return {
    ...actual,
    createRemoteJWKSet: vi.fn(() =>
      Object.assign(
        async () => {
          const key = await hoisted.mockGetSigningKey();
          return new TextEncoder().encode(key.getPublicKey());
        },
        { reload: hoisted.mockReload },
      ),
    ),
  };
});

import { errors as joseErrors } from 'jose';
import {
  verifyLogoutToken,
  extractNonUuidBearer,
  verifyAuthentikJwt,
  warmAuthentikJwks,
  isAuthKeysUnavailable,
  AuthKeysUnavailableError,
  describeJwtClaimFailure,
} from '../../src/utils/authVerifyUtiles';

// The JWKS mock returns this string as the "public key"; we sign test tokens
// with the same string (HS256) so jwt.verify passes natively.
const JWKS_TEST_SECRET = 'test-jwks-signing-secret';
const ISSUER = 'https://authentik.example.com/application/o/autofik-mechanic/';
const AUDIENCE = 'test-mechanic-client-id';

const BCL_EVENT = 'http://schemas.openid.net/event/backchannel-logout';

function signLogoutToken(payload: Record<string, unknown>, opts?: { noIat?: boolean }) {
  return jwt.sign(payload, JWKS_TEST_SECRET, {
    algorithm: 'HS256',
    issuer: ISSUER,
    audience: AUDIENCE,
    ...(opts?.noIat ? { noTimestamp: true } : {}),
  });
}

describe('verifyLogoutToken', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
  });

  it('returns the payload for a valid logout token with sub and events', async () => {
    const token = signLogoutToken({ sub: 'hashed-sub', events: { [BCL_EVENT]: {} } });

    const payload = await verifyLogoutToken(token);

    expect(payload.sub).toBe('hashed-sub');
  });

  it('accepts a sid-only logout token', async () => {
    const token = signLogoutToken({ sid: 'session-id', events: { [BCL_EVENT]: {} } });

    const payload = await verifyLogoutToken(token);

    expect(payload.sid).toBe('session-id');
  });

  it('rejects a token signed with the wrong key', async () => {
    const token = jwt.sign({ sub: 'hashed-sub', events: { [BCL_EVENT]: {} } }, 'attacker-secret', {
      algorithm: 'HS256',
      issuer: ISSUER,
      audience: AUDIENCE,
    });

    await expect(verifyLogoutToken(token)).rejects.toThrow();
  });

  it('rejects a token without the backchannel-logout events claim', async () => {
    const token = signLogoutToken({ sub: 'hashed-sub' });

    await expect(verifyLogoutToken(token)).rejects.toThrow(/events claim/);
  });

  it('rejects a token whose events claim lacks the backchannel-logout member', async () => {
    const token = signLogoutToken({ sub: 'hashed-sub', events: { 'urn:other:event': {} } });

    await expect(verifyLogoutToken(token)).rejects.toThrow(/events claim/);
  });

  it('rejects a token containing a nonce claim (spec requirement)', async () => {
    const token = signLogoutToken({ sub: 'hashed-sub', nonce: 'abc', events: { [BCL_EVENT]: {} } });

    await expect(verifyLogoutToken(token)).rejects.toThrow(/nonce/);
  });

  it('rejects a token with neither sub nor sid', async () => {
    const token = signLogoutToken({ events: { [BCL_EVENT]: {} } });

    await expect(verifyLogoutToken(token)).rejects.toThrow(/sub or sid/);
  });

  it('rejects a replayed token whose iat is too old', async () => {
    const staleIat = Math.floor(Date.now() / 1000) - 400; // > 300s window
    const token = signLogoutToken(
      { sub: 'hashed-sub', iat: staleIat, events: { [BCL_EVENT]: {} } },
      { noIat: true },
    );

    await expect(verifyLogoutToken(token)).rejects.toThrow(/iat/);
  });

  it('rejects a token without any iat', async () => {
    const token = signLogoutToken(
      { sub: 'hashed-sub', events: { [BCL_EVENT]: {} } },
      { noIat: true },
    );

    await expect(verifyLogoutToken(token)).rejects.toThrow(/iat/);
  });
});

describe('extractNonUuidBearer', () => {
  const asReq = (authorization?: string) =>
    ({ headers: authorization ? { authorization } : {} }) as unknown as Request;

  it('returns the bearer value for a JWT-shaped token', () => {
    expect(extractNonUuidBearer(asReq('Bearer abc.def.ghi'))).toBe('abc.def.ghi');
  });

  it('returns undefined for a session-UUID bearer', () => {
    expect(
      extractNonUuidBearer(asReq('Bearer 11111111-1111-1111-1111-111111111111')),
    ).toBeUndefined();
  });

  it('returns undefined when the Authorization header is missing or malformed', () => {
    expect(extractNonUuidBearer(asReq())).toBeUndefined();
    expect(extractNonUuidBearer(asReq('Basic dXNlcjpwYXNz'))).toBeUndefined();
  });
});

describe('verifyAuthentikJwt key lookup failures', () => {
  const token = () =>
    jwt.sign({ sub: 'm' }, JWKS_TEST_SECRET, {
      algorithm: 'HS256',
      issuer: ISSUER,
      audience: AUDIENCE,
    });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('verifies a valid token with the default issuer and audience', async () => {
    hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
    await expect(verifyAuthentikJwt(token())).resolves.toMatchObject({ sub: 'm' });
  });

  it('wraps a network failure as AuthKeysUnavailableError (retryable)', async () => {
    hoisted.mockGetSigningKey.mockRejectedValue(new Error('fetch failed'));
    const err = await verifyAuthentikJwt(token()).catch((e: unknown) => e);
    expect(isAuthKeysUnavailable(err)).toBe(true);
    expect((err as Error).message).toMatch(/fetch failed/);
  });

  it('wraps a non-Error rejection too', async () => {
    hoisted.mockGetSigningKey.mockRejectedValue('socket hang up');
    const err = await verifyAuthentikJwt(token()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AuthKeysUnavailableError);
    expect((err as Error).message).toMatch(/socket hang up/);
  });

  it.each([
    ['no matching key', () => new joseErrors.JWKSNoMatchingKey()],
    ['multiple matching keys', () => new joseErrors.JWKSMultipleMatchingKeys()],
  ])('keeps %s as a token error, not an outage', async (_label, makeErr) => {
    hoisted.mockGetSigningKey.mockRejectedValue(makeErr());
    const err = await verifyAuthentikJwt(token()).catch((e: unknown) => e);
    expect(isAuthKeysUnavailable(err)).toBe(false);
    expect(err).toBeInstanceOf(joseErrors.JOSEError);
  });
});

describe('warmAuthentikJwks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('preloads the key set', async () => {
    hoisted.mockReload.mockResolvedValue(undefined);
    await warmAuthentikJwks();
    expect(hoisted.mockReload).toHaveBeenCalledTimes(1);
  });

  it.each([[new Error('authentik down')], ['authentik down']])(
    'never throws when Authentik is unreachable at boot (%s)',
    async (failure) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      hoisted.mockReload.mockRejectedValue(failure);
      await expect(warmAuthentikJwks()).resolves.toBeUndefined();
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('warmAuthentikJwks'),
        'authentik down',
      );
      warn.mockRestore();
    },
  );
});

describe('describeJwtClaimFailure', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => JWKS_TEST_SECRET });
  });

  // Runs the real verifier so the error is exactly what the middleware catches.
  async function failureFor(token: string): Promise<unknown> {
    try {
      await verifyAuthentikJwt(token);
    } catch (err) {
      return err;
    }
    throw new Error('expected verifyAuthentikJwt to reject');
  }

  const sign = (payload: Record<string, unknown>, opts: jwt.SignOptions = {}) =>
    jwt.sign(payload, JWKS_TEST_SECRET, {
      algorithm: 'HS256',
      issuer: ISSUER,
      audience: AUDIENCE,
      ...opts,
    });

  it('reports the issuer the token carried next to the expected one', async () => {
    const otherIssuer = 'https://authentik.example.com/application/o/other-app/';
    const err = await failureFor(sign({ sub: 'u' }, { issuer: otherIssuer }));

    expect(describeJwtClaimFailure(err)).toEqual({
      claim: 'iss',
      got: otherIssuer,
      expected: ISSUER,
    });
  });

  it('reports the audience the token carried next to the expected one', async () => {
    const err = await failureFor(sign({ sub: 'u' }, { audience: 'other-client' }));

    expect(describeJwtClaimFailure(err)).toEqual({
      claim: 'aud',
      got: 'other-client',
      expected: AUDIENCE,
    });
  });

  it('reports when an expired token expired', async () => {
    const exp = Math.floor(Date.now() / 1000) - 120;
    const err = await failureFor(sign({ sub: 'u', exp }));

    const details = describeJwtClaimFailure(err);
    expect(details).toMatchObject({
      claim: 'exp',
      expiredAt: new Date(exp * 1000).toISOString(),
    });
    expect(details?.expiredSecondsAgo).toBeGreaterThanOrEqual(120);
  });

  it('reports when the expired token was sent, consistent with expiredSecondsAgo', async () => {
    const exp = Math.floor(Date.now() / 1000) - 43416;
    const err = await failureFor(sign({ sub: 'u', exp }));

    const details = describeJwtClaimFailure(err) as {
      expiredAt: string;
      rejectedAt: string;
      expiredSecondsAgo: number;
    };
    const rejectedMs = Date.parse(details.rejectedAt);
    expect(Math.abs(rejectedMs - Date.now())).toBeLessThan(5_000);
    expect(rejectedMs - Date.parse(details.expiredAt)).toBe(details.expiredSecondsAgo * 1000);
  });

  it('never reports identifying claims', async () => {
    const err = await failureFor(
      sign({ sub: 'user-sub', preferred_username: '85512345678' }, { audience: 'other-client' }),
    );

    expect(JSON.stringify(describeJwtClaimFailure(err))).not.toMatch(/user-sub|85512345678/);
  });

  it('returns undefined for failures that are not about a claim', async () => {
    hoisted.mockGetSigningKey.mockResolvedValue({ getPublicKey: () => 'wrong-secret' });
    const err = await failureFor(sign({ sub: 'u' }));

    expect(describeJwtClaimFailure(err)).toBeUndefined();
    expect(describeJwtClaimFailure(new Error('boom'))).toBeUndefined();
  });
});
