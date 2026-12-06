import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';

const hoisted = vi.hoisted(() => ({
  rateMechanic: vi.fn(async () => ({ mechanicId: 'mechanic-id', ratingAvg: 5, ratingCount: 1 })),
}));

vi.mock('../../src/services', () => ({
  MechanicRateService: vi.fn().mockImplementation(function () {
    return { rateMechanic: hoisted.rateMechanic };
  }),
}));

import { MechanicRateController } from '../../src/controller/mechanicRateController';

function makeRes() {
  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  return {
    res: { status, locals: {} } as unknown as Response,
    status,
    json,
  };
}

describe('MechanicRateController', () => {
  beforeEach(() => vi.clearAllMocks());

  it('requires a customer ID before calling the rating service', async () => {
    const controller = new MechanicRateController();
    const req = {
      params: {},
      body: {
        mechanicId: '22222222-2222-2222-2222-222222222222',
        score: 5,
      },
    } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.rateMechanic(req, res);

    expect(hoisted.rateMechanic).not.toHaveBeenCalled();
    expect(status).toHaveBeenCalledWith(400);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'VALIDATION_ERROR' }));
  });

  it('maps customerId to userId when submitting a valid rating', async () => {
    const controller = new MechanicRateController();
    const customerId = '11111111-1111-1111-1111-111111111111';
    const mechanicId = '22222222-2222-2222-2222-222222222222';
    const req = {
      params: { customerId },
      body: { mechanicId, score: 5, comment: 'Great service' },
    } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.rateMechanic(req, res);

    expect(hoisted.rateMechanic).toHaveBeenCalledWith({
      mechanicId,
      userId: customerId,
      score: 5,
      comment: 'Great service',
    });
    expect(status).toHaveBeenCalledWith(201);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'MECHANIC_RATING_SUCCESS' }));
  });

  it('rejects an invalid mechanic ID from the request body', async () => {
    const controller = new MechanicRateController();
    const req = {
      params: { customerId: '11111111-1111-1111-1111-111111111111' },
      body: { mechanicId: 'not-a-uuid', score: 5 },
    } as unknown as Request;
    const { res, status } = makeRes();

    await controller.rateMechanic(req, res);

    expect(hoisted.rateMechanic).not.toHaveBeenCalled();
    expect(status).toHaveBeenCalledWith(400);
  });
});
