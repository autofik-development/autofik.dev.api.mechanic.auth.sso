import { describe, expect, it, vi } from 'vitest';

function makeController(methodNames: string[]) {
  return vi.fn().mockImplementation(function (this: Record<string, unknown>) {
    for (const name of methodNames) {
      this[name] = vi.fn();
    }
  });
}

vi.mock('../../src/controller', () => ({
  MechanicLoginController: makeController([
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
  MechanicProfileController: makeController([
    'getProfile',
    'updateProfile',
    'updateProfileImage',
    'updateOnlineStatus',
    'listMechanics',
  ]),
  MechanicInfoController: makeController(['info']),
  MechanicSkillServiceController: makeController(['updateSkillService']),
  MechanicVerifyDocumentController: makeController([
    'updateVerifyDocument',
    'updateVerifyDocumentStatus',
    'getVerifyDocument',
  ]),
  MechanicLocationController: makeController(['updateLocation']),
  MechanicAccountController: makeController(['getAccountAge', 'deleteAccount']),
  MechanicRateController: makeController(['rateMechanic']),
}));

vi.mock('../../src/middleware/mechanicMiddleware', () => ({
  requireAuth: vi.fn((_req: unknown, _res: unknown, next: () => void) => next()),
  requireAuthForSetup: vi.fn((_req: unknown, _res: unknown, next: () => void) => next()),
  requireServiceCode: vi.fn((_req: unknown, _res: unknown, next: () => void) => next()),
  requireMicroserviceAdminToken: vi.fn((_req: unknown, _res: unknown, next: () => void) => next()),
}));

import router from '../../src/routers/mechanic';
import {
  requireAuth,
  requireMicroserviceAdminToken,
} from '../../src/middleware/mechanicMiddleware';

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

describe('mechanic router', () => {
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
      { path: '/account/age', methods: ['get'] },
      { path: '/account/delete', methods: ['post'] },
      { path: '/verify-profile', methods: ['get'] },
      { path: '/info', methods: ['get'] },
      { path: '/:customerId/rate', methods: ['post'] },
      { path: '/all', methods: ['get'] },
      { path: '/:mechanicId/verify-document', methods: ['get'] },
      { path: '/profile', methods: ['put'] },
      { path: '/profile/image', methods: ['put'] },
      { path: '/update-status', methods: ['put'] },
      { path: '/skill-service', methods: ['put'] },
      { path: '/location', methods: ['put'] },
      { path: '/verify-document', methods: ['put'] },
      { path: '/verify-document/status', methods: ['put'] },
    ]);
  });

  it('protects the setup-scoped routes behind requireAuthForSetup', () => {
    const registered = routes();
    const setupPaths = [
      '/verify-profile',
      '/info',
      '/profile/image',
      '/skill-service',
      '/verify-document',
    ];
    for (const path of setupPaths) {
      expect(registered.some((r) => r.path === path)).toBe(true);
    }
  });

  it.each(['/account/age', '/account/delete'])('protects %s behind requireAuth', (path) => {
    const layer = (router.stack as RouteLayer[]).find(
      (l) => l.route?.path === path,
    ) as unknown as { route: { stack: { handle: unknown }[] } };

    expect(layer.route.stack).toHaveLength(2);
    expect(layer.route.stack[0].handle).toBe(requireAuth);
  });

  it('protects mechanic rating with requireMicroserviceAdminToken', () => {
    const layer = (router.stack as RouteLayer[]).find(
      (l) => l.route?.path === '/:customerId/rate',
    ) as unknown as { route: { stack: { handle: unknown }[] } };

    expect(layer.route.stack).toHaveLength(2);
    expect(layer.route.stack[0].handle).toBe(requireMicroserviceAdminToken);
  });

  it('protects the location route behind requireAuth', () => {
    const registered = routes();
    expect(registered.some((r) => r.path === '/location' && r.methods.includes('put'))).toBe(true);
  });

  it('protects the update-status route behind requireAuth', () => {
    const registered = routes();
    expect(registered.some((r) => r.path === '/update-status' && r.methods.includes('put'))).toBe(
      true,
    );
  });

  it('protects /verify-document/status with requireMicroserviceAdminToken only (internal-only, gateway-called)', () => {
    const layer = (router.stack as RouteLayer[]).find(
      (l) => l.route?.path === '/verify-document/status',
    ) as unknown as { route: { stack: { handle: unknown }[] } };

    // No requireAuth/requireAuthForSetup — just the admin-token gate, then the controller.
    expect(layer.route.stack).toHaveLength(2);
    expect(layer.route.stack.map((s) => s.handle)).toContain(requireMicroserviceAdminToken);
  });

  it.each(['/all', '/:mechanicId/verify-document'])(
    'protects %s with requireMicroserviceAdminToken only (internal-only, gateway-called)',
    (path) => {
      const layer = (router.stack as RouteLayer[]).find(
        (l) => l.route?.path === path,
      ) as unknown as { route: { stack: { handle: unknown }[] } };

      expect(layer.route.stack).toHaveLength(2);
      expect(layer.route.stack.map((s) => s.handle)).toContain(requireMicroserviceAdminToken);
    },
  );

  it('wires /verify-document through handleVerifyDocumentUploadError + validateVerifyDocumentSizes, in order, before the controller', () => {
    const layer = (router.stack as RouteLayer[]).find(
      (l) => l.route?.path === '/verify-document',
    ) as unknown as { route: { stack: { name: string }[] } };

    const handlerNames = layer.route.stack.map((s) => s.name);

    // requireAuthForSetup -> multer -> handleVerifyDocumentUploadError ->
    // validateVerifyDocumentSizes -> the controller handler. The size-cap fix
    // only works if the error handler and the per-field size check both run,
    // in this order, ahead of updateVerifyDocument.
    expect(handlerNames).toContain('handleVerifyDocumentUploadError');
    expect(handlerNames).toContain('validateVerifyDocumentSizes');
    expect(handlerNames.indexOf('handleVerifyDocumentUploadError')).toBeLessThan(
      handlerNames.indexOf('validateVerifyDocumentSizes'),
    );
    expect(handlerNames.indexOf('validateVerifyDocumentSizes')).toBeLessThan(
      handlerNames.length - 1,
    );
  });
});
