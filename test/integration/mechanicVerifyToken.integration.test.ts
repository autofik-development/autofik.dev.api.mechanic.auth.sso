import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { req as request } from './helpers/request';

// Same UUID-session bearer pattern as mechanicProfile.integration.test.ts —
// see src/middleware/mechanicMiddleware.ts requireAuthForVerifyToken. Pure
// DB, no third-party involved.
import { createApp } from '../../src/app';
import { AppDataSource } from '../../src/config';
import { Mechanic, MechanicDevice, MechanicVerifyToken } from '../../src/entities';
import { LoginType, Role, TokenStatus } from '../../src/enum';

const app = createApp();

async function seedMechanicWithToken(overrides: {
  otpVerified?: boolean;
  profileVerified?: boolean;
}) {
  const mechanicRepo = AppDataSource.getRepository(Mechanic);
  const deviceRepo = AppDataSource.getRepository(MechanicDevice);
  const tokenRepo = AppDataSource.getRepository(MechanicVerifyToken);

  const mechanic = await mechanicRepo.save(
    mechanicRepo.create({
      phoneNumber: `+855${Math.floor(1e8 + Math.random() * 8e8)}`,
      loginType: LoginType.PHONE,
      role: Role.MECHANIC,
    }),
  );
  const device = await deviceRepo.save(
    deviceRepo.create({ mechanicId: mechanic.id, clientDeviceId: 'integration-billing-device' }),
  );
  const token = await tokenRepo.save(
    tokenRepo.create({
      mechanicId: mechanic.id,
      deviceId: device.id,
      status: TokenStatus.SUCCESS,
      otpVerified: overrides.otpVerified ?? true,
      profileVerified: overrides.profileVerified ?? true,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    }),
  );
  return { mechanic, token };
}

describe('GET /api/mechanic/verify-token (integration)', () => {
  beforeAll(async () => {
    await AppDataSource.initialize();
  });

  afterAll(async () => {
    await AppDataSource.destroy();
  });

  beforeEach(async () => {
    await AppDataSource.query(
      'TRUNCATE TABLE mechanic_verify_token, mechanic_devices, mechanics RESTART IDENTITY CASCADE',
    );
  });

  it("returns the authenticated mechanic's own verify-token rows", async () => {
    const { mechanic, token } = await seedMechanicWithToken({});

    const res = await request(app)
      .get('/api/mechanic/verify-token')
      .set('Authorization', `Bearer ${token.id}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([
      expect.objectContaining({
        uuid: mechanic.id,
        otpVerify: true,
        profileVerify: true,
      }),
    ]);
  });

  it('401s an incomplete profile (otpVerify or profileVerify false)', async () => {
    const { token } = await seedMechanicWithToken({ profileVerified: false });

    const res = await request(app)
      .get('/api/mechanic/verify-token')
      .set('Authorization', `Bearer ${token.id}`);

    expect(res.status).toBe(401);
  });

  it('rejects a missing or invalid bearer token', async () => {
    const noToken = await request(app).get('/api/mechanic/verify-token');
    expect(noToken.status).toBe(401);

    const wrongToken = await request(app)
      .get('/api/mechanic/verify-token')
      .set('Authorization', 'Bearer 00000000-0000-4000-8000-000000000000');
    expect(wrongToken.status).toBe(401);
  });
});
