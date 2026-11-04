import { beforeEach, describe, expect, it, vi } from 'vitest';
import jwt from 'jsonwebtoken';

const hoisted = vi.hoisted(() => ({
  mockRedis: {
    set: vi.fn(async () => 'OK'),
    get: vi.fn(async (): Promise<string | null> => null),
    del: vi.fn(async () => 1),
    ttl: vi.fn(async () => -2),
  },
}));

vi.mock('../../src/config', () => ({
  getRedisClient: () => hoisted.mockRedis,
  AppDataSource: { getRepository: vi.fn(() => ({})) },
}));

import {
  markAccessTokenRevoked,
  revokeBoundAccessToken,
  ACCESS_TOKEN_REVOKED,
  formatLocalTimestamp,
} from '../../src/utils/sessionUtiles';

describe('markAccessTokenRevoked — TTL derivation', () => {
  beforeEach(() => vi.clearAllMocks());

  it("derives the Redis TTL from the token's own exp claim (+60s margin)", async () => {
    // 1-hour token, like Authentik currently issues
    const token = jwt.sign({}, 'any-secret', { algorithm: 'HS256', expiresIn: 3600 });

    await markAccessTokenRevoked(token);

    const [, value, mode, ttl] = hoisted.mockRedis.set.mock.calls[0] as unknown[];
    expect(value).toBe(ACCESS_TOKEN_REVOKED);
    expect(mode).toBe('EX');
    // exp - now + 60, allowing for a couple of seconds of test runtime
    expect(ttl as number).toBeGreaterThanOrEqual(3600 + 55);
    expect(ttl as number).toBeLessThanOrEqual(3600 + 65);
  });

  it('falls back to 35 minutes for an undecodable token', async () => {
    await markAccessTokenRevoked('not-a-jwt-at-all');

    const [, , , ttl] = hoisted.mockRedis.set.mock.calls[0] as unknown[];
    expect(ttl).toBe(35 * 60);
  });

  it('falls back to 35 minutes for an already-expired token', async () => {
    const token = jwt.sign({ exp: Math.floor(Date.now() / 1000) - 100 }, 'any-secret', {
      algorithm: 'HS256',
      noTimestamp: true,
    });

    await markAccessTokenRevoked(token);

    const [, , , ttl] = hoisted.mockRedis.set.mock.calls[0] as unknown[];
    expect(ttl).toBe(35 * 60);
  });

  it('honors an explicitly provided TTL', async () => {
    await markAccessTokenRevoked('whatever', 1234);

    const [, , , ttl] = hoisted.mockRedis.set.mock.calls[0] as unknown[];
    expect(ttl).toBe(1234);
  });

  it('never throws when Redis is unavailable (best-effort contract)', async () => {
    hoisted.mockRedis.set.mockRejectedValueOnce(new Error('redis down'));

    await expect(markAccessTokenRevoked('whatever')).resolves.toBeUndefined();
  });
});

describe('revokeBoundAccessToken', () => {
  beforeEach(() => vi.clearAllMocks());

  it("revokes the token behind the session's reverse pointer and clears the pointer", async () => {
    hoisted.mockRedis.get.mockResolvedValueOnce('session:at:deadbeef');
    hoisted.mockRedis.ttl.mockResolvedValueOnce(1860);

    await revokeBoundAccessToken('session-1');

    expect(hoisted.mockRedis.get).toHaveBeenCalledWith('session:sid:session-1');
    // The sentinel inherits the binding's remaining life, so it always outlives
    // the token it revokes rather than trusting a hardcoded lifetime
    expect(hoisted.mockRedis.set).toHaveBeenCalledWith(
      'session:at:deadbeef',
      ACCESS_TOKEN_REVOKED,
      'EX',
      1860,
    );
    // Only the pointer is deleted. Deleting the binding itself would drop
    // requireAuth into its legacy any-live-session fallback and resurrect
    // the very token being revoked.
    expect(hoisted.mockRedis.del).toHaveBeenCalledTimes(1);
    expect(hoisted.mockRedis.del).toHaveBeenCalledWith('session:sid:session-1');
  });

  it('outlives a long-lived token — the regression the hardcoded 3660 TTL caused', async () => {
    hoisted.mockRedis.get.mockResolvedValueOnce('session:at:deadbeef');
    // 24h token validity configured at the IdP: binding TTL is 24h + 60s
    hoisted.mockRedis.ttl.mockResolvedValueOnce(86460);

    await revokeBoundAccessToken('session-1');

    const [, , , ttl] = hoisted.mockRedis.set.mock.calls[0] as unknown[];
    // Anything shorter and the revoked token comes back to life once the
    // sentinel expires, while its signature is still valid
    expect(ttl).toBe(86460);
    expect(ttl as number).toBeGreaterThan(3660);
  });

  it('falls back to ~1h when the binding key carries no TTL', async () => {
    hoisted.mockRedis.get.mockResolvedValueOnce('session:at:deadbeef');
    hoisted.mockRedis.ttl.mockResolvedValueOnce(-1); // key exists, no expiry set

    await revokeBoundAccessToken('session-1');

    const [, , , ttl] = hoisted.mockRedis.set.mock.calls[0] as unknown[];
    expect(ttl).toBe(3660);
  });

  it('is a no-op when the session has no bound token', async () => {
    hoisted.mockRedis.get.mockResolvedValueOnce(null);

    await revokeBoundAccessToken('session-1');

    expect(hoisted.mockRedis.set).not.toHaveBeenCalled();
    expect(hoisted.mockRedis.del).not.toHaveBeenCalled();
  });

  it('never throws when Redis is unavailable (best-effort contract)', async () => {
    hoisted.mockRedis.get.mockRejectedValueOnce(new Error('redis down'));

    await expect(revokeBoundAccessToken('session-1')).resolves.toBeUndefined();
  });
});

describe('formatLocalTimestamp', () => {
  it('renders the documented wire format in UTC+7', () => {
    // 11:00 UTC → 18:00 in UTC+7, no suffix
    expect(formatLocalTimestamp(new Date('2026-01-15T11:00:00.123Z'))).toBe('2026-01-15 18:00:00');
  });
});
