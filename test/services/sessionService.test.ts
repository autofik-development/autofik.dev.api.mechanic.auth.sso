import { beforeEach, describe, expect, it, vi } from 'vitest';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';

const hoisted = vi.hoisted(() => ({
  mockRepo: {
    create: vi.fn((x: unknown) => x),
    save: vi.fn(async (x: Record<string, unknown>) => ({ id: x.id ?? 'session-id', ...x })),
    findOne: vi.fn(async (..._args: unknown[]): Promise<any> => null),
    find: vi.fn(async (..._args: unknown[]): Promise<any[]> => []),
    update: vi.fn(),
    delete: vi.fn(async () => {}),
  },
  mockRedis: {
    set: vi.fn(async () => 'OK'),
    get: vi.fn(async (): Promise<string | null> => null),
    del: vi.fn(async () => 1),
    ttl: vi.fn(async () => -2),
  },
}));

vi.mock('../../src/config/postgresqlConfigs', () => ({
  AppDataSource: { getRepository: vi.fn(() => hoisted.mockRepo) },
}));

vi.mock('../../src/config/redisConfig', () => ({
  getRedisClient: () => hoisted.mockRedis,
}));

import { TokenStatus } from '../../src/enum';
import {
  SessionServiceUtiles,
  bindAccessTokenToSession,
  resolveAccessTokenSession,
  rememberAuthentikTokenPk,
  takeAuthentikTokenPk,
  suppressBackchannelLogout,
  isBackchannelLogoutSuppressed,
} from '../../src/utils/sessionUtiles';

const baseUser = { id: 'user-1', role: 'user' } as any;

describe('SessionServiceUtiles', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.mockRepo.create.mockImplementation((x: unknown) => x);
    hoisted.mockRepo.save.mockImplementation(async (x: Record<string, unknown>) => ({
      id: x.id ?? 'session-id',
      ...x,
    }));
    hoisted.mockRepo.findOne.mockResolvedValue(null);
    hoisted.mockRepo.find.mockResolvedValue([]);
  });

  describe('issueTokens', () => {
    it('revokes the bound access token of every pre-existing session for the same user/device', async () => {
      hoisted.mockRepo.find.mockResolvedValueOnce([{ id: 'old-session-1' }, { id: 'old-session-2' }]);

      const service = new SessionServiceUtiles();
      await service.issueTokens(baseUser, 'device-1', 'tok', 'ident');

      expect(hoisted.mockRepo.find).toHaveBeenCalledWith({
        where: { userId: 'user-1', deviceId: 'device-1' },
      });
      // revokeBoundAccessToken looks up each old session's reverse pointer
      expect(hoisted.mockRedis.get).toHaveBeenCalledWith('session:sid:old-session-1');
      expect(hoisted.mockRedis.get).toHaveBeenCalledWith('session:sid:old-session-2');
    });

    it('continues issuing a new session even when revoking old bound tokens fails', async () => {
      hoisted.mockRepo.find.mockRejectedValueOnce(new Error('db down'));
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const service = new SessionServiceUtiles();
      const tokens = await service.issueTokens(baseUser, 'device-1', 'tok', 'ident');

      expect(tokens.sessionId).toBe('session-id');
      expect(warnSpy).toHaveBeenCalledWith(
        '[issueTokens] Failed to revoke old access token on re-login (best-effort)',
        expect.objectContaining({ userId: 'user-1', deviceId: 'device-1' }),
      );
      warnSpy.mockRestore();
    });

    it('stores the appPasswordIdentifier as refreshToken and returns session data', async () => {
      const service = new SessionServiceUtiles();
      const tokens = await service.issueTokens(
        baseUser,
        'device-1',
        'tg-pk-device-1',
        'tok-from-authentik',
        { profileVerify: true },
      );

      expect(hoisted.mockRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'user-1',
          deviceId: 'device-1',
          refreshToken: 'tg-pk-device-1',
          otpVerify: true,
          status: TokenStatus.SUCCESS,
        }),
      );
      expect(tokens.accessToken).toBe('tok-from-authentik');
      expect(tokens.sessionId).toBe('session-id');
    });

    it('deletes any existing session for the same user/device and always creates a fresh record', async () => {
      const service = new SessionServiceUtiles();
      await service.issueTokens(baseUser, 'device-1', 'tok', 'tg-pk-device-1');

      expect(hoisted.mockRepo.delete).toHaveBeenCalledWith({ userId: 'user-1', deviceId: 'device-1' });
      expect(hoisted.mockRepo.create).toHaveBeenCalled();
    });

    it('decodes and stores the sid claim from the minted access token', async () => {
      const token = jwt.sign({ sid: 'ak-sid-xyz', sub: 'hashed-sub' }, 'secret');

      const service = new SessionServiceUtiles();
      await service.issueTokens(baseUser, 'device-1', 'oauth-refresh', token);

      expect(hoisted.mockRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ authentikSid: 'ak-sid-xyz' }),
      );
    });

    it('stores null sid when the access token is not a decodable JWT', async () => {
      const service = new SessionServiceUtiles();
      await service.issueTokens(baseUser, 'device-1', 'oauth-refresh', 'not-a-jwt');

      expect(hoisted.mockRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ authentikSid: null }),
      );
    });

    it('stores the captured Authentik session uuid on the session row', async () => {
      const service = new SessionServiceUtiles();
      await service.issueTokens(baseUser, 'device-1', 'tok', 'ident', {
        authentikSessionUuid: 'ak-sess-uuid-1',
      });

      expect(hoisted.mockRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ authentikSessionUuid: 'ak-sess-uuid-1' }),
      );
    });

    it('stores null for the Authentik session uuid when none was captured', async () => {
      const service = new SessionServiceUtiles();
      await service.issueTokens(baseUser, 'device-1', 'tok', 'ident');

      expect(hoisted.mockRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ authentikSessionUuid: null }),
      );
    });

    it('sets profileVerify when opt is true', async () => {
      const service = new SessionServiceUtiles();
      await service.issueTokens(baseUser, 'device-1', 'tok', 'ident', { profileVerify: true });

      expect(hoisted.mockRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ profileVerify: true }),
      );
    });

    it('defaults profileVerify to false for a new session', async () => {
      const service = new SessionServiceUtiles();
      await service.issueTokens(baseUser, 'device-1', 'tok', 'ident');

      expect(hoisted.mockRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ profileVerify: false }),
      );
    });

    it('computes accessTokenExpiresAt 30 minutes from now in +00:00 format', async () => {
      const service = new SessionServiceUtiles();
      const before = Date.now();
      const tokens = await service.issueTokens(baseUser, 'device-1', 'tok', 'ident');

      expect(tokens.accessTokenExpiresAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
      // Wire format is UTC+7 with no offset suffix; parse it as such rather than
      // relying on the test runner's local timezone matching UTC+7.
      const diff = new Date(`${tokens.accessTokenExpiresAt.replace(' ', 'T')}+07:00`).getTime() - before;
      expect(diff).toBeGreaterThan(29 * 60 * 1000);
      expect(diff).toBeLessThanOrEqual(30 * 60 * 1000 + 1000);
    });

    it('returns the authentik access token directly (no local JWT signing)', async () => {
      const service = new SessionServiceUtiles();
      const tokens = await service.issueTokens(baseUser, 'device-1', 'ident', 'authentik-jwt-abc');

      expect(tokens.accessToken).toBe('authentik-jwt-abc');
    });

    it('persists expiresAt approximately 30 days from now (Vuln 2 fix)', async () => {
      const service = new SessionServiceUtiles();
      const before = Date.now();
      await service.issueTokens(baseUser, 'device-1', 'tok', 'ident');

      const saved = hoisted.mockRepo.save.mock.calls[0][0] as Record<string, unknown>;
      expect(saved.expiresAt).toBeInstanceOf(Date);
      const diff = (saved.expiresAt as Date).getTime() - before;
      const thirtyDays = 30 * 24 * 60 * 60 * 1000;
      expect(diff).toBeGreaterThanOrEqual(thirtyDays - 1000);
      expect(diff).toBeLessThanOrEqual(thirtyDays + 1000);
    });

    it('returns accessTokenExpiresAt in "YYYY-MM-DD HH:mm:ss" (UTC+7) human-readable format', async () => {
      const service = new SessionServiceUtiles();
      const tokens = await service.issueTokens(baseUser, 'device-1', 'tok', 'ident');

      expect(tokens.accessTokenExpiresAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    });

    it('still issues the session when capturing the sid/sub claims throws', async () => {
      const decodeSpy = vi.spyOn(jwt, 'decode').mockImplementation(() => {
        throw new Error('malformed token segment');
      });
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const service = new SessionServiceUtiles();
      const tokens = await service.issueTokens(baseUser, 'device-1', 'tok', 'authentik-jwt-abc');

      expect(warn).toHaveBeenCalledWith(
        '[issueTokens] Failed to decode Authentik token for sid/sub capture (best-effort)',
        expect.objectContaining({ err: expect.any(Error) }),
      );
      // Claim capture is best-effort: login still succeeds, it just loses the
      // sid mapping that back-channel logout would have used.
      expect(hoisted.mockRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ authentikSid: null }),
      );
      expect(tokens.accessToken).toBe('authentik-jwt-abc');

      decodeSpy.mockRestore();
      warn.mockRestore();
    });
  });

  describe('findById', () => {
    it('queries by id with SUCCESS status, unexpired expiresAt, and user relation', async () => {
      const service = new SessionServiceUtiles();
      await service.findById('session-abc');

      expect(hoisted.mockRepo.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ id: 'session-abc', status: TokenStatus.SUCCESS }),
          relations: { user: true },
        }),
      );
    });

    it('passes an expiresAt MoreThan constraint so the DB rejects expired sessions (Vuln 2 fix)', async () => {
      const service = new SessionServiceUtiles();
      await service.findById('session-abc');

      const callArg = hoisted.mockRepo.findOne.mock.calls[0][0] as Record<string, unknown>;
      const where = callArg.where as Record<string, unknown>;
      expect(where.expiresAt).toBeDefined();
    });

    it('returns null when session is expired (DB returns null due to expiresAt filter)', async () => {
      hoisted.mockRepo.findOne.mockResolvedValue(null);
      const service = new SessionServiceUtiles();
      const result = await service.findById('expired-session-id');
      expect(result).toBeNull();
    });

    it('returns null when no record is found', async () => {
      const service = new SessionServiceUtiles();
      const result = await service.findById('no-such-id');
      expect(result).toBeNull();
    });

    it('returns the record when found', async () => {
      const record = { id: 'session-abc', userId: 'user-1', status: TokenStatus.SUCCESS };
      hoisted.mockRepo.findOne.mockResolvedValue(record);

      const service = new SessionServiceUtiles();
      const result = await service.findById('session-abc');
      expect(result).toEqual(record);
    });
  });

  describe('setProfileVerified', () => {
    it('updates the session record with profileVerify: true', async () => {
      const service = new SessionServiceUtiles();
      await service.setProfileVerified('session-1');
      expect(hoisted.mockRepo.update).toHaveBeenCalledWith('session-1', { profileVerify: true });
    });

    it('does not reapply status when the session no longer exists', async () => {
      hoisted.mockRepo.findOne.mockResolvedValueOnce(null);
      const service = new SessionServiceUtiles();
      await service.setProfileVerified('session-1');
      expect(hoisted.mockRepo.update).toHaveBeenCalledTimes(1);
    });
  });

  describe('findByUserAndDevice', () => {
    it('queries by userId and deviceId and returns the found record', async () => {
      const record = { id: 'session-1', userId: 'user-1', deviceId: 'device-1' };
      hoisted.mockRepo.findOne.mockResolvedValueOnce(record);

      const service = new SessionServiceUtiles();
      const result = await service.findByUserAndDevice('user-1', 'device-1');

      expect(hoisted.mockRepo.findOne).toHaveBeenCalledWith({
        where: { userId: 'user-1', deviceId: 'device-1' },
      });
      expect(result).toEqual(record);
    });

    it('returns null when no record is found', async () => {
      const service = new SessionServiceUtiles();
      const result = await service.findByUserAndDevice('user-1', 'device-1');
      expect(result).toBeNull();
    });
  });

  describe('findByAuthentikSid', () => {
    it('queries unfiltered by status, by authentikSid alone', async () => {
      const record = { id: 'session-1', authentikSid: 'ak-sid-1' };
      hoisted.mockRepo.findOne.mockResolvedValueOnce(record);

      const service = new SessionServiceUtiles();
      const result = await service.findByAuthentikSid('ak-sid-1');

      expect(hoisted.mockRepo.findOne).toHaveBeenCalledWith({
        where: { authentikSid: 'ak-sid-1' },
      });
      expect(result).toEqual(record);
    });

    it('returns null when no session matches the sid', async () => {
      const service = new SessionServiceUtiles();
      const result = await service.findByAuthentikSid('unknown-sid');
      expect(result).toBeNull();
    });
  });

  describe('updateProfileVerify / reapplyStatus', () => {
    it('sets profileVerify and promotes status to SUCCESS when otp and profile are now both verified', async () => {
      hoisted.mockRepo.findOne.mockResolvedValueOnce({
        id: 'session-1',
        otpVerify: true,
        profileVerify: true,
        status: TokenStatus.UNAUTH,
      });

      const service = new SessionServiceUtiles();
      await service.updateProfileVerify('session-1', true);

      expect(hoisted.mockRepo.update).toHaveBeenNthCalledWith(1, 'session-1', { profileVerify: true });
      expect(hoisted.mockRepo.update).toHaveBeenNthCalledWith(2, 'session-1', {
        status: TokenStatus.SUCCESS,
      });
    });

    it('demotes status to UNAUTH when otpVerify is false, even if the row was SUCCESS', async () => {
      hoisted.mockRepo.findOne.mockResolvedValueOnce({
        id: 'session-1',
        otpVerify: false,
        profileVerify: true,
        status: TokenStatus.SUCCESS,
      });

      const service = new SessionServiceUtiles();
      await service.updateProfileVerify('session-1', true);

      expect(hoisted.mockRepo.update).toHaveBeenNthCalledWith(2, 'session-1', {
        status: TokenStatus.UNAUTH,
      });
    });

    it('does not issue a redundant status update when the status already matches', async () => {
      hoisted.mockRepo.findOne.mockResolvedValueOnce({
        id: 'session-1',
        otpVerify: true,
        profileVerify: true,
        status: TokenStatus.SUCCESS,
      });

      const service = new SessionServiceUtiles();
      await service.updateProfileVerify('session-1', true);

      // Only the explicit profileVerify update — no follow-up status write
      expect(hoisted.mockRepo.update).toHaveBeenCalledTimes(1);
      expect(hoisted.mockRepo.update).toHaveBeenCalledWith('session-1', { profileVerify: true });
    });

    it('does nothing further when the session row no longer exists', async () => {
      hoisted.mockRepo.findOne.mockResolvedValueOnce(null);

      const service = new SessionServiceUtiles();
      await service.updateProfileVerify('session-1', false);

      expect(hoisted.mockRepo.update).toHaveBeenCalledTimes(1);
      expect(hoisted.mockRepo.update).toHaveBeenCalledWith('session-1', { profileVerify: false });
    });
  });

  describe('updateRefreshToken', () => {
    it('updates only the stored refresh token', async () => {
      const service = new SessionServiceUtiles();
      await service.updateRefreshToken('session-1', 'new-refresh-token');
      expect(hoisted.mockRepo.update).toHaveBeenCalledWith('session-1', {
        refreshToken: 'new-refresh-token',
      });
    });
  });

  describe('extendExpiry', () => {
    it('persists and returns a new expiresAt roughly 30 days from now', async () => {
      const service = new SessionServiceUtiles();
      const before = Date.now();
      const expiresAt = await service.extendExpiry('session-1');

      expect(expiresAt).toBeInstanceOf(Date);
      const diff = expiresAt.getTime() - before;
      const thirtyDays = 30 * 24 * 60 * 60 * 1000;
      expect(diff).toBeGreaterThanOrEqual(thirtyDays - 1000);
      expect(diff).toBeLessThanOrEqual(thirtyDays + 1000);
      expect(hoisted.mockRepo.update).toHaveBeenCalledWith('session-1', { expiresAt });
    });
  });

  describe('revoke', () => {
    it('sets the session status to UNAUTH and clears the stored refresh token', async () => {
      const service = new SessionServiceUtiles();
      await service.revoke('session-1');
      expect(hoisted.mockRepo.update).toHaveBeenCalledWith('session-1', {
        status: TokenStatus.UNAUTH,
        refreshToken: null,
        isLogout: true,
      });
    });
  });

  describe('syncAuthentikSid', () => {
    it('updates the row sid from a freshly minted token', async () => {
      const token = jwt.sign({ sid: 'rotated-sid' }, 'secret');

      const service = new SessionServiceUtiles();
      await service.syncAuthentikSid('session-1', token);

      expect(hoisted.mockRepo.update).toHaveBeenCalledWith('session-1', {
        authentikSid: 'rotated-sid',
      });
    });

    it('leaves the stored sid untouched when the token has no sid claim', async () => {
      const token = jwt.sign({ sub: 'only-sub' }, 'secret');

      const service = new SessionServiceUtiles();
      await service.syncAuthentikSid('session-1', token);

      expect(hoisted.mockRepo.update).not.toHaveBeenCalled();
    });

    it('leaves the stored sid untouched when the token is not decodable', async () => {
      const service = new SessionServiceUtiles();
      await service.syncAuthentikSid('session-1', 'not-a-jwt');

      expect(hoisted.mockRepo.update).not.toHaveBeenCalled();
    });

    it('leaves the stored sid untouched for a non-string token value', async () => {
      const service = new SessionServiceUtiles();
      // jwt.decode() returns null (rather than throwing) for a non-string
      // value, so this exercises the `?.sid` guard, not the catch below.
      await service.syncAuthentikSid('session-1', 12345 as unknown as string);

      expect(hoisted.mockRepo.update).not.toHaveBeenCalled();
    });

    it('leaves the stored sid untouched when decoding the token throws', async () => {
      const decodeSpy = vi.spyOn(jwt, 'decode').mockImplementation(() => {
        throw new Error('malformed token segment');
      });

      const service = new SessionServiceUtiles();
      await service.syncAuthentikSid('session-1', 'header.payload.signature');

      // Best-effort contract: a decode failure must swallow the error and
      // leave the previously stored sid in place rather than clearing it.
      expect(hoisted.mockRepo.update).not.toHaveBeenCalled();

      decodeSpy.mockRestore();
    });
  });

  describe('revokeAllForUser', () => {
    it('revokes every active session for the user and clears their stored refresh tokens', async () => {
      const service = new SessionServiceUtiles();
      await service.revokeAllForUser('user-1');
      expect(hoisted.mockRepo.update).toHaveBeenCalledWith(
        { userId: 'user-1', status: TokenStatus.SUCCESS },
        { status: TokenStatus.UNAUTH, refreshToken: null, isLogout: true },
      );
    });
  });
});

// ── Access-token → session binding & other Redis-backed helpers ────────────
// These are free functions exported alongside SessionServiceUtiles (not
// methods on the class), so they are tested standalone here rather than via
// a service instance.

function accessTokenKeyFor(accessToken: string): string {
  return `session:at:${crypto.createHash('sha256').update(accessToken).digest('hex')}`;
}

describe('bindAccessTokenToSession', () => {
  beforeEach(() => vi.clearAllMocks());

  it('writes the forward (AT → session) and reverse (session → AT key) bindings with a margin on the TTL', async () => {
    await bindAccessTokenToSession('access-tok', 'session-1', 900);

    const atKey = accessTokenKeyFor('access-tok');
    expect(hoisted.mockRedis.set).toHaveBeenNthCalledWith(1, atKey, 'session-1', 'EX', 960);
    expect(hoisted.mockRedis.set).toHaveBeenNthCalledWith(
      2,
      'session:sid:session-1',
      atKey,
      'EX',
      960,
    );
  });

  it('never throws when Redis is unavailable (best-effort contract)', async () => {
    hoisted.mockRedis.set.mockRejectedValueOnce(new Error('redis down'));
    await expect(bindAccessTokenToSession('access-tok', 'session-1', 900)).resolves.toBeUndefined();
  });
});

describe('resolveAccessTokenSession', () => {
  beforeEach(() => vi.clearAllMocks());

  it('resolves the sessionId bound to an access token', async () => {
    hoisted.mockRedis.get.mockResolvedValueOnce('session-42');
    const result = await resolveAccessTokenSession('access-tok');

    expect(hoisted.mockRedis.get).toHaveBeenCalledWith(accessTokenKeyFor('access-tok'));
    expect(result).toBe('session-42');
  });

  it('returns null when Redis takes longer than the internal timeout window', async () => {
    // A promise that never settles forces withTimeout's race to be decided by
    // its internal setTimeout branch instead of the real Redis call.
    hoisted.mockRedis.get.mockImplementationOnce(() => new Promise<string | null>(() => {}));
    const result = await resolveAccessTokenSession('access-tok');
    expect(result).toBeNull();
  }, 2000);

  it('returns null when Redis is unavailable (best-effort contract)', async () => {
    hoisted.mockRedis.get.mockRejectedValueOnce(new Error('redis down'));
    const result = await resolveAccessTokenSession('access-tok');
    expect(result).toBeNull();
  });
});

describe('rememberAuthentikTokenPk', () => {
  beforeEach(() => vi.clearAllMocks());

  it('stores the pk against the session key with a margin on the TTL', async () => {
    await rememberAuthentikTokenPk('session-1', 99, 900);
    expect(hoisted.mockRedis.set).toHaveBeenCalledWith('session:atpk:session-1', '99', 'EX', 960);
  });

  it('never throws when Redis is unavailable (best-effort contract)', async () => {
    hoisted.mockRedis.set.mockRejectedValueOnce(new Error('redis down'));
    await expect(rememberAuthentikTokenPk('session-1', 99, 900)).resolves.toBeUndefined();
  });
});

describe('takeAuthentikTokenPk', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns null and does not delete when nothing is stored', async () => {
    hoisted.mockRedis.get.mockResolvedValueOnce(null);
    const result = await takeAuthentikTokenPk('session-1');

    expect(result).toBeNull();
    expect(hoisted.mockRedis.del).not.toHaveBeenCalled();
  });

  it('reads and clears the stored pk in one step', async () => {
    hoisted.mockRedis.get.mockResolvedValueOnce('42');
    const result = await takeAuthentikTokenPk('session-1');

    expect(result).toBe(42);
    expect(hoisted.mockRedis.del).toHaveBeenCalledWith('session:atpk:session-1');
  });

  it('returns null when the stored value is not a valid integer', async () => {
    hoisted.mockRedis.get.mockResolvedValueOnce('not-a-number');
    const result = await takeAuthentikTokenPk('session-1');
    expect(result).toBeNull();
  });

  it('returns null when Redis is unavailable (best-effort contract)', async () => {
    hoisted.mockRedis.get.mockRejectedValueOnce(new Error('redis down'));
    const result = await takeAuthentikTokenPk('session-1');
    expect(result).toBeNull();
  });
});

describe('suppressBackchannelLogout', () => {
  beforeEach(() => vi.clearAllMocks());

  it('marks the user suppressed for the default TTL when none is given', async () => {
    await suppressBackchannelLogout('user-1');
    expect(hoisted.mockRedis.set).toHaveBeenCalledWith('bcl:suppress:user-1', '1', 'EX', 30);
  });

  it('honors an explicit TTL', async () => {
    await suppressBackchannelLogout('user-1', 120);
    expect(hoisted.mockRedis.set).toHaveBeenCalledWith('bcl:suppress:user-1', '1', 'EX', 120);
  });

  it('never throws when Redis is unavailable (best-effort contract)', async () => {
    hoisted.mockRedis.set.mockRejectedValueOnce(new Error('redis down'));
    await expect(suppressBackchannelLogout('user-1')).resolves.toBeUndefined();
  });
});

describe('isBackchannelLogoutSuppressed', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns true when the suppression flag is set', async () => {
    hoisted.mockRedis.get.mockResolvedValueOnce('1');
    const result = await isBackchannelLogoutSuppressed('user-1');

    expect(hoisted.mockRedis.get).toHaveBeenCalledWith('bcl:suppress:user-1');
    expect(result).toBe(true);
  });

  it('returns false when no suppression flag is set', async () => {
    hoisted.mockRedis.get.mockResolvedValueOnce(null);
    const result = await isBackchannelLogoutSuppressed('user-1');
    expect(result).toBe(false);
  });

  it('returns false when Redis is unavailable (best-effort contract)', async () => {
    hoisted.mockRedis.get.mockRejectedValueOnce(new Error('redis down'));
    const result = await isBackchannelLogoutSuppressed('user-1');
    expect(result).toBe(false);
  });
});
