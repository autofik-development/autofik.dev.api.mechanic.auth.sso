import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/controller/verifyTokenController', () => ({
  VerifyTokenController: vi.fn().mockImplementation(function (this: Record<string, unknown>) {
    this.list = vi.fn();
  }),
}));

vi.mock('../../src/middleware/userMiddleware', () => ({
  requireAuthForVerifyToken: vi.fn((_req: unknown, _res: unknown, next: () => void) => next()),
}));

import router from '../../src/routers/verifyToken';

type RouteLayer = {
  route?: {
    path: string;
    methods: Record<string, boolean>;
  };
};

function routes() {
  return (router.stack as RouteLayer[])
    .filter((layer) => layer.route)
    .map((layer) => ({
      path: layer.route!.path,
      methods: Object.keys(layer.route!.methods).filter((m) => layer.route!.methods[m]),
    }));
}

describe('verifyToken router', () => {
  it('registers the verify-token route', () => {
    expect(routes()).toEqual([{ path: '/verify-token', methods: ['get'] }]);
  });
});
