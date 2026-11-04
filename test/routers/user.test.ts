import { describe, expect, it, vi } from 'vitest';

function makeController(methodNames: string[]) {
  return vi.fn().mockImplementation(function (this: Record<string, unknown>) {
    for (const name of methodNames) {
      this[name] = vi.fn();
    }
  });
}

vi.mock('../../src/controller', () => ({
  UserLoginController: makeController([
    'authStart',
    'authCallback',
    'requestTelegramOtp',
    'verifyTelegramOtp',
    'requestSmsOtp',
    'verifySmsOtp',
    'resendOtp',
    'refreshSession',
    'logout',
    'logoutAll',
    'backchannelLogout',
  ]),
  UserProfileController: makeController(['getProfile', 'updateProfile', 'updateProfileImage']),
  UserInfoController: makeController(['info']),
  UserVehicleController: makeController([
    'listVehicles',
    'createVehicle',
    'getVehicle',
    'updateVehicle',
    'deleteVehicle',
  ]),
  MechanicRateController: makeController(['rateMechanic']),
}));

vi.mock('../../src/middleware/userMiddleware', () => ({
  requireAuth: vi.fn((_req: unknown, _res: unknown, next: () => void) => next()),
  requireAuthForSetup: vi.fn((_req: unknown, _res: unknown, next: () => void) => next()),
}));

import router from '../../src/routers/user';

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

describe('user router', () => {
  it('registers all expected routes', () => {
    const registered = routes();

    expect(registered).toEqual([
      { path: '/auth/start', methods: ['get'] },
      { path: '/auth/callback', methods: ['get'] },
      { path: '/otp/request', methods: ['post'] },
      { path: '/otp/verify', methods: ['post'] },
      { path: '/otp/sms/request', methods: ['post'] },
      { path: '/otp/sms/verify', methods: ['post'] },
      { path: '/otp/resend', methods: ['post'] },
      { path: '/token/refresh', methods: ['post'] },
      { path: '/logout', methods: ['post'] },
      { path: '/logout/all', methods: ['post'] },
      { path: '/auth/logout', methods: ['post'] },
      { path: '/verify-profile', methods: ['get'] },
      { path: '/info', methods: ['get'] },
      { path: '/profile', methods: ['put'] },
      { path: '/profile/image', methods: ['put'] },
      { path: '/vehicles', methods: ['get'] },
      { path: '/vehicles', methods: ['post'] },
      { path: '/vehicles/:id', methods: ['get'] },
      { path: '/vehicles/:id', methods: ['patch'] },
      { path: '/vehicles/:id', methods: ['delete'] },
      { path: '/mechanic/rate', methods: ['post'] },
    ]);
  });
});
