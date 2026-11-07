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
  };
});

vi.mock('jwks-rsa', () => ({
  default: vi.fn(() => ({ getSigningKey: hoisted.mockGetSigningKey })),
}));

import { verifyLogoutToken, extractNonUuidBearer } from '../../src/utils/authVerifyUtiles';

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
