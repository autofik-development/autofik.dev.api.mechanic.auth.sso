import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';

const hoisted = vi.hoisted(() => ({
  getAccountAge: vi.fn(),
  deleteAccount: vi.fn(),
}));

vi.mock('../../src/services', () => ({
  MechanicAccountService: vi.fn().mockImplementation(function () {
    return { getAccountAge: hoisted.getAccountAge, deleteAccount: hoisted.deleteAccount };
  }),
}));

import { MechanicAccountController } from '../../src/controller/mechanicAccountController';
import { AuthError } from '../../src/utils';

function mockResponse() {
  const res = { locals: {} } as unknown as Response & { statusCode: number; body: any };
  res.status = vi.fn((code: number) => {
    res.statusCode = code;
    return res;
  });
  res.json = vi.fn((body: unknown) => {
    res.body = body;
    return res;
  });
  return res;
}

function request(body?: unknown, authenticated = true) {
  return {
    auth: authenticated ? { sub: 'uuid-1' } : undefined,
    body,
  } as unknown as Request;
}

describe('MechanicAccountController.getAccountAge', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('uses the authenticated mechanic even when a different mechanic ID is supplied', () => {
    const authMechanic = { id: 'uuid-1' };
    const req = { authMechanic, query: { mechanicId: 'uuid-2' } } as unknown as Request;
    const res = mockResponse();
    const data = {
      accountAgeDays: 10,
      remainingDay: 20,
      createAt: '2026-01-01 07:00:00',
      canDeleteAt: '2026-01-31 07:00:00',
    };
    hoisted.getAccountAge.mockReturnValueOnce(data);

    new MechanicAccountController().getAccountAge(req, res);

    expect(hoisted.getAccountAge).toHaveBeenCalledWith(authMechanic);
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ code: 'ACCOUNT_AGE_SUCCESS', data });
  });

  it('returns 401 if the session has no loaded mechanic', () => {
    const res = mockResponse();

    new MechanicAccountController().getAccountAge(request(), res);

    expect(res.statusCode).toBe(401);
    expect(res.body).toMatchObject({ code: 'INVALID_TOKEN', state: 'mechanic_account_age' });
    expect(hoisted.getAccountAge).not.toHaveBeenCalled();
  });

  it('returns 500 with the account age state if the calculation fails', () => {
    const req = { authMechanic: { id: 'uuid-1' } } as unknown as Request;
    const res = mockResponse();
    hoisted.getAccountAge.mockImplementationOnce(() => {
      throw new Error('Invalid date');
    });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      new MechanicAccountController().getAccountAge(req, res);
    } finally {
      log.mockRestore();
    }

    expect(res.statusCode).toBe(500);
    expect(res.body).toMatchObject({
      code: 'INTERNAL_SERVER_ERROR',
      state: 'mechanic_account_age',
    });
  });
});

describe('MechanicAccountController.deleteAccount', () => {
  let controller: MechanicAccountController;
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    hoisted.deleteAccount.mockResolvedValue(undefined);
    controller = new MechanicAccountController();
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
  });

  it('deletes the account of the authenticated mechanic with the trimmed reason', async () => {
    const res = mockResponse();

    await controller.deleteAccount(request({ reason: '  moving away  ' }), res);

    expect(hoisted.deleteAccount).toHaveBeenCalledWith('uuid-1', 'moving away');
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({
      status: 'success',
      code: 'ACCOUNT_DELETE_SUCCESS',
      state: 'mechanic_account_delete',
    });
  });

  it('returns 401 without an authenticated mechanic', async () => {
    const res = mockResponse();

    await controller.deleteAccount(request({ reason: 'x' }, false), res);

    expect(res.statusCode).toBe(401);
    expect(hoisted.deleteAccount).not.toHaveBeenCalled();
  });

  it.each([undefined, {}, { reason: '' }, { reason: '   ' }, { reason: 7 }, { reason: ['a'] }])(
    'requires a reason (body %j)',
    async (body) => {
      const res = mockResponse();

      await controller.deleteAccount(request(body), res);

      expect(res.statusCode).toBe(400);
      expect(res.body).toMatchObject({ code: 'VALIDATION_ERROR', message: 'reason is required' });
      expect(hoisted.deleteAccount).not.toHaveBeenCalled();
    },
  );

  it.each(['a', 'ក', '🔧'])('accepts 500 characters of %s', async (character) => {
    const res = mockResponse();

    await controller.deleteAccount(request({ reason: character.repeat(500) }), res);

    expect(res.statusCode).toBe(200);
  });

  it('rejects a reason of 501 characters', async () => {
    const res = mockResponse();

    await controller.deleteAccount(request({ reason: 'a'.repeat(501) }), res);

    expect(res.statusCode).toBe(400);
    expect(res.body.message).toBe('reason must be at most 500 characters');
    expect(hoisted.deleteAccount).not.toHaveBeenCalled();
  });

  it('passes the error data through, so a 403 carries canDeleteAt', async () => {
    hoisted.deleteAccount.mockRejectedValue(
      new AuthError('ACCOUNT_TOO_NEW', 403, 'too new', { canDeleteAt: '2026-12-25 10:00:00' }),
    );
    const res = mockResponse();

    await controller.deleteAccount(request({ reason: 'x' }), res);

    expect(res.statusCode).toBe(403);
    expect(res.body).toMatchObject({
      status: 'failure',
      code: 'ACCOUNT_TOO_NEW',
      data: { canDeleteAt: '2026-12-25 10:00:00' },
    });
  });

  it.each([
    [new Error('boom'), 'boom'],
    ['boom', 'Internal server error'],
  ])('returns 500 for an unexpected error (%s)', async (failure, message) => {
    hoisted.deleteAccount.mockRejectedValue(failure);
    const res = mockResponse();

    await controller.deleteAccount(request({ reason: 'x' }), res);

    expect(res.statusCode).toBe(500);
    expect(res.body).toMatchObject({ code: 'INTERNAL_SERVER_ERROR', message });
  });
});
