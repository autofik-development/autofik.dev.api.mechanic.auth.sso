import { beforeEach, describe, expect, it, vi } from 'vitest';
import jwt from 'jsonwebtoken';

const hoisted = vi.hoisted(() => ({
  mockRepo: {
    create: vi.fn((x: unknown) => x),
    save: vi.fn(async (x: Record<string, unknown>) => ({ id: x.id ?? 'session-id', ...x })),
    findOne: vi.fn(async (..._args: unknown[]): Promise<any> => null),
    find: vi.fn(async (..._args: unknown[]): Promise<any[]> => []),
    update: vi.fn(async () => undefined),
    delete: vi.fn(async () => undefined),
  },
  mockRedis: {
    set: vi.fn(async () => 'OK'),
    get: vi.fn(async (): Promise<string | null> => null),
    del: vi.fn(async () => 1),
    ttl: vi.fn(async () => -2),
  },
}));

vi.mock('../../src/config', () => ({
  AppDataSource: { getRepository: vi.fn(() => hoisted.mockRepo) },
  getRedisClient: vi.fn(() => hoisted.mockRedis),
}));

import { TokenStatus } from '../../src/enum';
import {
  MechanicSessionServiceUtiles,
  formatLocalTimestamp,
  bindAccessTokenToSession,
  markAccessTokenRevoked,
  resolveAccessTokenSession,
  revokeBoundAccessToken,
  ACCESS_TOKEN_REVOKED,
} from '../../src/services/mechanicSessionService';

const baseMechanic = { id: 'mechanic-1', role: 'mechanic' } as any;

describe('mechanicSessionService free functions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.mockRedis.set.mockResolvedValue('OK');
    hoisted.mockRedis.get.mockResolvedValue(null);
    hoisted.mockRedis.del.mockResolvedValue(1);
    hoisted.mockRedis.ttl.mockResolvedValue(-2);
  });

  describe('formatLocalTimestamp', () => {
    it('renders the documented wire format in UTC+7', () => {
      expect(formatLocalTimestamp(new Date('2026-01-15T11:00:00.123Z'))).toBe(
        '2026-01-15 18:00:00',
      );
    });
  });

  describe('bindAccessTokenToSession', () => {
    it('binds the access token hash and the reverse pointer with a padded TTL', async () => {
      await bindAccessTokenToSession('some-access-token', 'session-1', 60);

      expect(hoisted.mockRedis.set).toHaveBeenCalledTimes(2);
      const [, , mode, ttl] = hoisted.mockRedis.set.mock.calls[0] as unknown[];
      expect(mode).toBe('EX');
      expect(ttl).toBe(120);
    });

    it('never throws when Redis is unavailable (best-effort contract)', async () => {
      hoisted.mockRedis.set.mockRejectedValue(new Error('redis down'));

      await expect(
        bindAccessTokenToSession('tok', 'session-1', 60),
      ).resolves.toBeUndefined();
    });

    it('gives up after 300ms when Redis accepts the command but never answers', async () => {
      vi.useFakeTimers();
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      // A hung connection never rejects on its own — without the withTimeout()
      // race the login request would block on it indefinitely.
      hoisted.mockRedis.set.mockImplementation(() => new Promise(() => {}));

      const pending = bindAccessTokenToSession('tok', 'session-1', 60);
      await vi.advanceTimersByTimeAsync(300);

      await expect(pending).resolves.toBeUndefined();
      expect(warn).toHaveBeenCalledWith(
        'Failed to bind access token to session',
        expect.objectContaining({
          error: expect.objectContaining({ message: 'redis timeout' }),
        }),
      );

      warn.mockRestore();
      vi.useRealTimers();
    });
  });

  describe('markAccessTokenRevoked', () => {
    it("derives the Redis TTL from the token's own exp claim (+60s margin)", async () => {
      const token = jwt.sign({}, 'any-secret', { algorithm: 'HS256', expiresIn: 3600 });

      await markAccessTokenRevoked(token);

      const [, value, mode, ttl] = hoisted.mockRedis.set.mock.calls[0] as unknown[];
      expect(value).toBe(ACCESS_TOKEN_REVOKED);
      expect(mode).toBe('EX');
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

  describe('resolveAccessTokenSession', () => {
    it('returns the session id bound to the access token', async () => {
      hoisted.mockRedis.get.mockResolvedValueOnce('session-42');

      const result = await resolveAccessTokenSession('some-token');

      expect(result).toBe('session-42');
    });

    it('returns null when Redis is unavailable', async () => {
      hoisted.mockRedis.get.mockRejectedValueOnce(new Error('redis down'));

      const result = await resolveAccessTokenSession('some-token');

      expect(result).toBeNull();
    });
  });

  describe('revokeBoundAccessToken', () => {
    it("revokes the token behind the session's reverse pointer and clears the pointer", async () => {
      hoisted.mockRedis.get.mockResolvedValueOnce('session:at:deadbeef');
      hoisted.mockRedis.ttl.mockResolvedValueOnce(1860);

      await revokeBoundAccessToken('session-1');

      expect(hoisted.mockRedis.get).toHaveBeenCalledWith('session:sid:session-1');
      expect(hoisted.mockRedis.set).toHaveBeenCalledWith(
        'session:at:deadbeef',
        ACCESS_TOKEN_REVOKED,
        'EX',
        1860,
      );
      expect(hoisted.mockRedis.del).toHaveBeenCalledTimes(1);
      expect(hoisted.mockRedis.del).toHaveBeenCalledWith('session:sid:session-1');
    });

    it('falls back to ~1h when the binding key carries no TTL', async () => {
      hoisted.mockRedis.get.mockResolvedValueOnce('session:at:deadbeef');
      hoisted.mockRedis.ttl.mockResolvedValueOnce(-1);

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
});

describe('MechanicSessionServiceUtiles', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.mockRepo.create.mockImplementation((x: unknown) => x);
    hoisted.mockRepo.save.mockImplementation(async (x: Record<string, unknown>) => ({
      id: x.id ?? 'session-id',
      ...x,
    }));
    hoisted.mockRepo.findOne.mockResolvedValue(null);
    hoisted.mockRepo.find.mockResolvedValue([]);
    hoisted.mockRedis.set.mockResolvedValue('OK');
    hoisted.mockRedis.get.mockResolvedValue(null);
    hoisted.mockRedis.del.mockResolvedValue(1);
    hoisted.mockRedis.ttl.mockResolvedValue(-2);
  });

  describe('issueTokens', () => {
    it('creates a session with otpVerified true and returns issued token data', async () => {
      const service = new MechanicSessionServiceUtiles();
      const tokens = await service.issueTokens(
        baseMechanic,
        'device-1',
        'oauth-refresh',
        'authentik-token',
        { profileVerify: true },
      );

      expect(hoisted.mockRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          mechanicId: 'mechanic-1',
          deviceId: 'device-1',
          refreshToken: 'oauth-refresh',
          otpVerified: true,
          profileVerified: true,
          status: TokenStatus.SUCCESS,
        }),
      );
      expect(tokens.accessToken).toBe('authentik-token');
      expect(tokens.sessionId).toBe('session-id');
    });

    it('defaults profileVerified to false and status to UNAUTH when not opted in', async () => {
      const service = new MechanicSessionServiceUtiles();
      await service.issueTokens(baseMechanic, 'device-1', 'oauth-refresh', 'authentik-token');

      expect(hoisted.mockRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ profileVerified: false, status: TokenStatus.UNAUTH }),
      );
    });

    it('revokes existing sessions for the same mechanic/device and always creates a fresh record', async () => {
      hoisted.mockRepo.find.mockResolvedValue([{ id: 'old-session-1' }, { id: 'old-session-2' }]);

      const service = new MechanicSessionServiceUtiles();
      await service.issueTokens(baseMechanic, 'device-1', 'oauth-refresh', 'authentik-token');

      expect(hoisted.mockRepo.delete).toHaveBeenCalledWith({
        mechanicId: 'mechanic-1',
        deviceId: 'device-1',
      });
      expect(hoisted.mockRepo.create).toHaveBeenCalled();
    });

    it('tolerates a failure while revoking old access tokens on re-login (best-effort)', async () => {
      hoisted.mockRepo.find.mockRejectedValueOnce(new Error('db down'));

      const service = new MechanicSessionServiceUtiles();
      await expect(
        service.issueTokens(baseMechanic, 'device-1', 'oauth-refresh', 'authentik-token'),
      ).resolves.toBeDefined();
    });

    it('decodes and stores the sid claim from the minted access token', async () => {
      const token = jwt.sign({ sid: 'ak-sid-xyz', sub: 'hashed-sub' }, 'secret');

      const service = new MechanicSessionServiceUtiles();
      await service.issueTokens(baseMechanic, 'device-1', 'oauth-refresh', token);

      expect(hoisted.mockRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ authentikSid: 'ak-sid-xyz' }),
      );
    });

    it('stores null sid when the access token is not a decodable JWT', async () => {
      const service = new MechanicSessionServiceUtiles();
      await service.issueTokens(baseMechanic, 'device-1', 'oauth-refresh', 'not-a-jwt');

      expect(hoisted.mockRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ authentikSid: null }),
      );
    });

    it('tolerates jwt.decode throwing while capturing sid/sub (best-effort)', async () => {
      const decodeSpy = vi.spyOn(jwt, 'decode').mockImplementationOnce(() => {
        throw new Error('decode exploded');
      });

      const service = new MechanicSessionServiceUtiles();
      await expect(
        service.issueTokens(baseMechanic, 'device-1', 'oauth-refresh', 'whatever-token'),
      ).resolves.toBeDefined();

      expect(hoisted.mockRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ authentikSid: null }),
      );
      decodeSpy.mockRestore();
    });

    it('stores the captured Authentik session uuid on the session row when provided', async () => {
      const service = new MechanicSessionServiceUtiles();
      await service.issueTokens(baseMechanic, 'device-1', 'oauth-refresh', 'ident', {
        authentikSessionUuid: 'ak-sess-uuid-1',
      });

      expect(hoisted.mockRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ authentikSessionUuid: 'ak-sess-uuid-1' }),
      );
    });

    it('stores null for the Authentik session uuid when none was captured', async () => {
      const service = new MechanicSessionServiceUtiles();
      await service.issueTokens(baseMechanic, 'device-1', 'oauth-refresh', 'ident');

      expect(hoisted.mockRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ authentikSessionUuid: null }),
      );
    });

    it('persists expiresAt approximately 30 days from now', async () => {
      const service = new MechanicSessionServiceUtiles();
      const before = Date.now();
      await service.issueTokens(baseMechanic, 'device-1', 'oauth-refresh', 'ident');

      const saved = hoisted.mockRepo.save.mock.calls[0][0] as Record<string, unknown>;
      expect(saved.expiresAt).toBeInstanceOf(Date);
      const diff = (saved.expiresAt as Date).getTime() - before;
      const thirtyDays = 30 * 24 * 60 * 60 * 1000;
      expect(diff).toBeGreaterThanOrEqual(thirtyDays - 1000);
      expect(diff).toBeLessThanOrEqual(thirtyDays + 1000);
    });

    it('computes accessTokenExpiresAt using the default 30-minute window', async () => {
      const service = new MechanicSessionServiceUtiles();
      const before = Date.now();
      const tokens = await service.issueTokens(baseMechanic, 'device-1', 'oauth-refresh', 'ident');

      expect(tokens.accessTokenExpiresAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
      // Wire format is UTC+7 with no offset suffix; parse it as such rather than
      // relying on the test runner's local timezone matching UTC+7.
      const diff = new Date(`${tokens.accessTokenExpiresAt.replace(' ', 'T')}+07:00`).getTime() - before;
      expect(diff).toBeGreaterThan(29 * 60 * 1000);
      expect(diff).toBeLessThanOrEqual(30 * 60 * 1000 + 1000);
    });

    it('honors a custom expiresIn option when binding the access token', async () => {
      const service = new MechanicSessionServiceUtiles();
      await service.issueTokens(baseMechanic, 'device-1', 'oauth-refresh', 'ident', {
        expiresIn: 120,
      });

      expect(hoisted.mockRedis.set).toHaveBeenCalledWith(
        expect.stringContaining('session:at:'),
        'session-id',
        'EX',
        180,
      );
    });
  });

  describe('findByMechanicAndDevice', () => {
    it('queries by mechanicId and deviceId', async () => {
      const record = { id: 'session-1', mechanicId: 'mechanic-1', deviceId: 'device-1' };
      hoisted.mockRepo.findOne.mockResolvedValue(record);

      const service = new MechanicSessionServiceUtiles();
      const result = await service.findByMechanicAndDevice('mechanic-1', 'device-1');

      expect(hoisted.mockRepo.findOne).toHaveBeenCalledWith({
        where: { mechanicId: 'mechanic-1', deviceId: 'device-1' },
      });
      expect(result).toEqual(record);
    });

    it('returns null when no record matches', async () => {
      const service = new MechanicSessionServiceUtiles();
      const result = await service.findByMechanicAndDevice('mechanic-1', 'device-1');
      expect(result).toBeNull();
    });
  });

  describe('findByAuthentikSid', () => {
    it('queries by authentikSid', async () => {
      const record = { id: 'session-1', authentikSid: 'sid-1' };
      hoisted.mockRepo.findOne.mockResolvedValue(record);

      const service = new MechanicSessionServiceUtiles();
      const result = await service.findByAuthentikSid('sid-1');

      expect(hoisted.mockRepo.findOne).toHaveBeenCalledWith({ where: { authentikSid: 'sid-1' } });
      expect(result).toEqual(record);
    });

    it('returns null when no record matches', async () => {
      const service = new MechanicSessionServiceUtiles();
      const result = await service.findByAuthentikSid('missing-sid');
      expect(result).toBeNull();
    });
  });

  describe('findById', () => {
    it('queries by id with SUCCESS status, unexpired expiresAt, and mechanic relation', async () => {
      const service = new MechanicSessionServiceUtiles();
      await service.findById('session-abc');

      expect(hoisted.mockRepo.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ id: 'session-abc', status: TokenStatus.SUCCESS }),
          relations: { mechanic: true },
        }),
      );
    });

    it('returns null when no record is found', async () => {
      const service = new MechanicSessionServiceUtiles();
      const result = await service.findById('no-such-id');
      expect(result).toBeNull();
    });

    it('returns the record when found', async () => {
      const record = { id: 'session-abc', mechanicId: 'mechanic-1', status: TokenStatus.SUCCESS };
      hoisted.mockRepo.findOne.mockResolvedValue(record);

      const service = new MechanicSessionServiceUtiles();
      const result = await service.findById('session-abc');
      expect(result).toEqual(record);
    });
  });

  describe('setProfileVerified', () => {
    it('updates the session record with profileVerified: true and reapplies status', async () => {
      hoisted.mockRepo.findOne.mockResolvedValue({
        id: 'session-1',
        otpVerified: true,
        profileVerified: true,
        status: TokenStatus.UNAUTH,
      });

      const service = new MechanicSessionServiceUtiles();
      await service.setProfileVerified('session-1');

      expect(hoisted.mockRepo.update).toHaveBeenCalledWith('session-1', { profileVerified: true });
      expect(hoisted.mockRepo.update).toHaveBeenCalledWith('session-1', {
        status: TokenStatus.SUCCESS,
      });
    });
  });

  describe('updateProfileVerify', () => {
    it('updates profileVerified and reapplies status to UNAUTH when otp is not verified', async () => {
      hoisted.mockRepo.findOne.mockResolvedValue({
        id: 'session-1',
        otpVerified: false,
        profileVerified: true,
        status: TokenStatus.SUCCESS,
      });

      const service = new MechanicSessionServiceUtiles();
      await service.updateProfileVerify('session-1', true);

      expect(hoisted.mockRepo.update).toHaveBeenCalledWith('session-1', { profileVerified: true });
      expect(hoisted.mockRepo.update).toHaveBeenCalledWith('session-1', {
        status: TokenStatus.UNAUTH,
      });
    });

    it('does not reapply status when session no longer exists', async () => {
      hoisted.mockRepo.findOne.mockResolvedValue(null);

      const service = new MechanicSessionServiceUtiles();
      await service.updateProfileVerify('session-1', true);

      expect(hoisted.mockRepo.update).toHaveBeenCalledTimes(1);
      expect(hoisted.mockRepo.update).toHaveBeenCalledWith('session-1', { profileVerified: true });
    });

    it('skips the status update when the computed status already matches', async () => {
      hoisted.mockRepo.findOne.mockResolvedValue({
        id: 'session-1',
        otpVerified: true,
        profileVerified: true,
        status: TokenStatus.SUCCESS,
      });

      const service = new MechanicSessionServiceUtiles();
      await service.updateProfileVerify('session-1', true);

      expect(hoisted.mockRepo.update).toHaveBeenCalledTimes(1);
    });
  });

  describe('updateRefreshToken', () => {
    it('updates the stored refresh token', async () => {
      const service = new MechanicSessionServiceUtiles();
      await service.updateRefreshToken('session-1', 'new-refresh-token');
      expect(hoisted.mockRepo.update).toHaveBeenCalledWith('session-1', {
        refreshToken: 'new-refresh-token',
      });
    });
  });

  describe('syncAuthentikSid', () => {
    it('updates the row sid from a freshly minted token', async () => {
      const token = jwt.sign({ sid: 'rotated-sid' }, 'secret');

      const service = new MechanicSessionServiceUtiles();
      await service.syncAuthentikSid('session-1', token);

      expect(hoisted.mockRepo.update).toHaveBeenCalledWith('session-1', {
        authentikSid: 'rotated-sid',
      });
    });

    it('leaves the stored sid untouched when the token has no sid claim', async () => {
      const token = jwt.sign({ sub: 'only-sub' }, 'secret');

      const service = new MechanicSessionServiceUtiles();
      await service.syncAuthentikSid('session-1', token);

      expect(hoisted.mockRepo.update).not.toHaveBeenCalled();
    });

    it('leaves the stored sid untouched when the token is not decodable', async () => {
      const service = new MechanicSessionServiceUtiles();
      await service.syncAuthentikSid('session-1', 'not-a-jwt');

      expect(hoisted.mockRepo.update).not.toHaveBeenCalled();
    });

    it('returns silently when jwt.decode throws', async () => {
      const decodeSpy = vi.spyOn(jwt, 'decode').mockImplementationOnce(() => {
        throw new Error('decode exploded');
      });

      const service = new MechanicSessionServiceUtiles();
      await expect(service.syncAuthentikSid('session-1', 'whatever')).resolves.toBeUndefined();

      expect(hoisted.mockRepo.update).not.toHaveBeenCalled();
      decodeSpy.mockRestore();
    });
  });

  describe('extendExpiry', () => {
    it('updates and returns a new expiry roughly 30 days from now', async () => {
      const service = new MechanicSessionServiceUtiles();
      const before = Date.now();
      const result = await service.extendExpiry('session-1');

      const thirtyDays = 30 * 24 * 60 * 60 * 1000;
      expect(result.getTime() - before).toBeGreaterThanOrEqual(thirtyDays - 1000);
      expect(hoisted.mockRepo.update).toHaveBeenCalledWith('session-1', { expiresAt: result });
    });
  });

  describe('revoke', () => {
    it('sets status to UNAUTH, clears refresh token, and marks as logout', async () => {
      const service = new MechanicSessionServiceUtiles();
      await service.revoke('session-1');
      expect(hoisted.mockRepo.update).toHaveBeenCalledWith('session-1', {
        status: TokenStatus.UNAUTH,
        refreshToken: null,
        isLogout: true,
      });
    });
  });

  describe('revokeAllForMechanic', () => {
    it('revokes every active session for the mechanic', async () => {
      const service = new MechanicSessionServiceUtiles();
      await service.revokeAllForMechanic('mechanic-1');
      expect(hoisted.mockRepo.update).toHaveBeenCalledWith(
        { mechanicId: 'mechanic-1', status: TokenStatus.SUCCESS },
        { status: TokenStatus.UNAUTH, refreshToken: null, isLogout: true },
      );
    });
  });

  describe('setProfileVerifiedForAllActive', () => {
    it('marks all sessions for the mechanic as profile-verified and SUCCESS', async () => {
      const service = new MechanicSessionServiceUtiles();
      await service.setProfileVerifiedForAllActive('mechanic-1');
      expect(hoisted.mockRepo.update).toHaveBeenCalledWith(
        { mechanicId: 'mechanic-1' },
        { profileVerified: true, status: TokenStatus.SUCCESS },
      );
    });
  });
});
