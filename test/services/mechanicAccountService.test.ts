import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => {
  const manager = {
    findOne: vi.fn(),
    find: vi.fn(),
    insert: vi.fn(),
    delete: vi.fn(),
  };
  return {
    manager,
    transaction: vi.fn(async (run: (m: typeof manager) => unknown) => run(manager)),
    purgeMechanicAppTokens: vi.fn(),
    endSession: vi.fn(),
    deleteMechanicFiles: vi.fn(),
  };
});

vi.mock('../../src/config', () => ({
  AppDataSource: { transaction: hoisted.transaction },
  getMinioClient: vi.fn(() => ({ deleteMechanicFiles: hoisted.deleteMechanicFiles })),
}));

// Deliberately only these two methods: anything wider (ending every session of
// the user, say) would fail as "not a function".
vi.mock('../../src/services/mechanicAuthentikService', () => ({
  MechanicAuthentikServiceUtiles: vi.fn().mockImplementation(function () {
    return {
      purgeMechanicAppTokens: hoisted.purgeMechanicAppTokens,
      endSession: hoisted.endSession,
    };
  }),
}));

import { MechanicAccountService } from '../../src/services/mechanicAccountService';
import {
  DeletedMechanic,
  Mechanic,
  MechanicKyc,
  MechanicProfile,
  MechanicVerifyToken,
} from '../../src/entities';

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const NOW = new Date('2026-12-03T05:00:00.000Z');

function mechanic(overrides: Record<string, unknown> = {}) {
  return {
    id: 'uuid-1',
    mechanicId: '12345678',
    authentikUserId: '42',
    phoneNumber: '+85512345678',
    createdAt: new Date(NOW.getTime() - 31 * DAY_MS),
    ...overrides,
  };
}

const aged = (ms: number) => mechanic({ createdAt: new Date(NOW.getTime() - ms) });

describe('MechanicAccountService.getAccountAge', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    vi.stubEnv('ACCOUNT_DELETE_MIN_AGE_MINUTES', undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it.each([
    { days: 0, accountAgeDays: 0, remainingDay: 30 },
    { days: 10.5, accountAgeDays: 10, remainingDay: 20 },
    { days: 30, accountAgeDays: 30, remainingDay: 0 },
    { days: 45, accountAgeDays: 45, remainingDay: 0 },
  ])('counts completed days and rounds up the wait at $days days', (expected) => {
    const account = aged(expected.days * DAY_MS) as Mechanic;
    const result = new MechanicAccountService().getAccountAge(account);

    expect(result.accountAgeDays).toBe(expected.accountAgeDays);
    expect(result.remainingDay).toBe(expected.remainingDay);
  });

  it('matches the deletion refusal until the configured cutoff', async () => {
    vi.stubEnv('ACCOUNT_DELETE_MIN_AGE_MINUTES', '5');
    const service = new MechanicAccountService();
    const account = aged(4 * MINUTE_MS) as Mechanic;
    hoisted.manager.findOne.mockResolvedValueOnce(account);

    const age = service.getAccountAge(account);
    expect(age).toEqual({
      accountAgeDays: 0,
      remainingDay: 1,
      createAt: '2026-12-03 11:56:00',
      canDeleteAt: '2026-12-03 12:01:00',
    });
    await expect(service.deleteAccount(account.id, 'reason')).rejects.toMatchObject({
      code: 'ACCOUNT_TOO_NEW',
      data: { canDeleteAt: age.canDeleteAt },
    });

    vi.advanceTimersByTime(MINUTE_MS);
    expect(service.getAccountAge(account).remainingDay).toBe(0);
  });

  it('shows no wait for a new account when the minimum is zero', () => {
    vi.stubEnv('ACCOUNT_DELETE_MIN_AGE_MINUTES', '0');
    const age = new MechanicAccountService().getAccountAge(aged(0) as Mechanic);

    expect(age.remainingDay).toBe(0);
    expect(age.canDeleteAt).toBe(age.createAt);
  });
});

describe('MechanicAccountService.deleteAccount', () => {
  let service: MechanicAccountService;
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    vi.stubEnv('ACCOUNT_DELETE_MIN_AGE_MINUTES', '');
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    hoisted.manager.findOne.mockResolvedValue(mechanic());
    hoisted.manager.find.mockImplementation(async (entity: unknown) => {
      if (entity === MechanicProfile) return [{ fullName: 'Chan Dara', profileImage: 'p.jpg' }];
      if (entity === MechanicKyc) {
        return [{ selfiePath: 's.jpg', workVideoPath: null, nationalIdPath: 'n.jpg' }];
      }
      if (entity === MechanicVerifyToken) {
        return [
          { refreshToken: 'rt-1', authentikSessionUuid: 'session-1' },
          // A logged-out row keeps its session id but no refresh token.
          { refreshToken: null, authentikSessionUuid: 'session-2' },
        ];
      }
      return [];
    });
    hoisted.purgeMechanicAppTokens.mockResolvedValue(undefined);
    hoisted.endSession.mockResolvedValue(undefined);
    hoisted.deleteMechanicFiles.mockResolvedValue([]);
    service = new MechanicAccountService();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    consoleErrorSpy.mockRestore();
  });

  it('records the deletion, removes the row, signs out of Authentik, then removes files', async () => {
    await service.deleteAccount('uuid-1', 'moving away');

    expect(hoisted.manager.findOne).toHaveBeenCalledWith(Mechanic, {
      where: { id: 'uuid-1' },
      lock: { mode: 'pessimistic_write' },
    });
    expect(hoisted.manager.insert).toHaveBeenCalledWith(DeletedMechanic, {
      mechanicUuid: 'uuid-1',
      MechanicId: '12345678',
      authentikUserId: '42',
      phoneNumber: '+85512345678',
      fullName: 'Chan Dara',
      reason: 'moving away',
      accountCreatedAt: mechanic().createdAt,
    });
    expect(hoisted.manager.delete).toHaveBeenCalledWith(Mechanic, { id: 'uuid-1' });
    expect(hoisted.purgeMechanicAppTokens).toHaveBeenCalledWith('42');
    expect(hoisted.endSession.mock.calls).toEqual([
      [{ refreshToken: 'rt-1', sessionUuid: 'session-1' }],
      [{ refreshToken: undefined, sessionUuid: 'session-2' }],
    ]);
    expect(hoisted.deleteMechanicFiles).toHaveBeenCalledWith('uuid-1', ['p.jpg', 's.jpg', 'n.jpg']);

    // The session rows must be read before the delete cascades them away.
    const sessionsRead = hoisted.manager.find.mock.calls.findIndex(
      ([entity]) => entity === MechanicVerifyToken,
    );
    const order = [
      hoisted.manager.find.mock.invocationCallOrder[sessionsRead],
      hoisted.manager.insert.mock.invocationCallOrder[0],
      hoisted.manager.delete.mock.invocationCallOrder[0],
      hoisted.endSession.mock.invocationCallOrder[0],
      hoisted.deleteMechanicFiles.mock.invocationCallOrder[0],
    ];
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('allows an account that is exactly 30 days old', async () => {
    hoisted.manager.findOne.mockResolvedValue(aged(30 * DAY_MS));

    await service.deleteAccount('uuid-1', 'reason');

    expect(hoisted.manager.delete).toHaveBeenCalled();
  });

  it('refuses a younger account with 403 and the date it can be deleted (UTC+7)', async () => {
    hoisted.manager.findOne.mockResolvedValue(aged(30 * DAY_MS - 1000));

    await expect(service.deleteAccount('uuid-1', 'reason')).rejects.toMatchObject({
      code: 'ACCOUNT_TOO_NEW',
      statusCode: 403,
      message:
        'Account must be at least 30 days old to be deleted. You can delete it on or after 2026-12-03 12:00:01',
      data: { canDeleteAt: '2026-12-03 12:00:01' },
    });
    expect(hoisted.manager.insert).not.toHaveBeenCalled();
    expect(hoisted.manager.delete).not.toHaveBeenCalled();
    expect(hoisted.endSession).not.toHaveBeenCalled();
    expect(hoisted.purgeMechanicAppTokens).not.toHaveBeenCalled();
    expect(hoisted.deleteMechanicFiles).not.toHaveBeenCalled();
  });

  describe('ACCOUNT_DELETE_MIN_AGE_MINUTES', () => {
    it.each([
      ['5', 6 * MINUTE_MS],
      ['0', 0],
    ])('shortens the wait to %s minutes', async (value, age) => {
      vi.stubEnv('ACCOUNT_DELETE_MIN_AGE_MINUTES', value);
      hoisted.manager.findOne.mockResolvedValue(aged(age));

      await service.deleteAccount('uuid-1', 'reason');

      expect(hoisted.manager.delete).toHaveBeenCalled();
    });

    it('still refuses an account younger than the shortened wait', async () => {
      vi.stubEnv('ACCOUNT_DELETE_MIN_AGE_MINUTES', '5');
      hoisted.manager.findOne.mockResolvedValue(aged(4 * MINUTE_MS));

      await expect(service.deleteAccount('uuid-1', 'reason')).rejects.toMatchObject({
        data: { canDeleteAt: '2026-12-03 12:01:00' },
      });
    });

    it.each(['', '   ', 'abc', '-1', '999999'])('keeps 30 days for "%s"', async (value) => {
      vi.stubEnv('ACCOUNT_DELETE_MIN_AGE_MINUTES', value);
      hoisted.manager.findOne.mockResolvedValue(aged(30 * DAY_MS - MINUTE_MS));

      await expect(service.deleteAccount('uuid-1', 'reason')).rejects.toMatchObject({
        code: 'ACCOUNT_TOO_NEW',
      });
    });
  });

  it('throws 404 when the mechanic no longer exists', async () => {
    hoisted.manager.findOne.mockResolvedValue(null);

    await expect(service.deleteAccount('uuid-1', 'reason')).rejects.toMatchObject({
      code: 'MECHANIC_NOT_FOUND',
      statusCode: 404,
    });
    expect(hoisted.manager.delete).not.toHaveBeenCalled();
  });

  it('does not touch Authentik or storage when a database statement fails', async () => {
    hoisted.manager.insert.mockRejectedValueOnce(new Error('relation does not exist'));

    await expect(service.deleteAccount('uuid-1', 'reason')).rejects.toThrow(
      'relation does not exist',
    );
    expect(hoisted.purgeMechanicAppTokens).not.toHaveBeenCalled();
    expect(hoisted.endSession).not.toHaveBeenCalled();
    expect(hoisted.deleteMechanicFiles).not.toHaveBeenCalled();
  });

  it.each([new Error('authentik down'), 'authentik down'])(
    'still succeeds, ends the sessions and removes files when the token purge fails (%s)',
    async (failure) => {
      hoisted.purgeMechanicAppTokens.mockRejectedValue(failure);

      await expect(service.deleteAccount('uuid-1', 'reason')).resolves.toBeUndefined();
      expect(hoisted.endSession).toHaveBeenCalledTimes(2);
      expect(hoisted.deleteMechanicFiles).toHaveBeenCalled();
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        expect.stringContaining('Authentik cleanup failed'),
        'authentik down',
      );
    },
  );

  it('skips the token purge for a mechanic that was never provisioned', async () => {
    hoisted.manager.findOne.mockResolvedValue(mechanic({ authentikUserId: null }));
    hoisted.manager.find.mockResolvedValue([]);

    await service.deleteAccount('uuid-1', 'reason');

    expect(hoisted.purgeMechanicAppTokens).not.toHaveBeenCalled();
    expect(hoisted.endSession).not.toHaveBeenCalled();
    expect(hoisted.deleteMechanicFiles).toHaveBeenCalledWith('uuid-1', []);
  });

  it('still succeeds, and logs, when some files could not be removed', async () => {
    hoisted.deleteMechanicFiles.mockResolvedValue(['kyc/selfie/uuid-1/1.jpg']);

    await expect(service.deleteAccount('uuid-1', 'reason')).resolves.toBeUndefined();
    expect(consoleErrorSpy).toHaveBeenCalledWith(expect.stringContaining('uuid-1'), [
      'kyc/selfie/uuid-1/1.jpg',
    ]);
  });

  it.each([new Error('storage down'), 'storage down'])(
    'still succeeds when storage is unavailable (%s)',
    async (failure) => {
      hoisted.deleteMechanicFiles.mockRejectedValue(failure);

      await expect(service.deleteAccount('uuid-1', 'reason')).resolves.toBeUndefined();
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        expect.stringContaining('File cleanup failed'),
        'storage down',
      );
    },
  );
});
