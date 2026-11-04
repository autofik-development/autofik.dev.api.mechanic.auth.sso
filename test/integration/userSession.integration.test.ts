import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { req as request } from './helpers/request';

// Session lifecycle (refresh/logout/logout-all) against real Postgres +
// Redis. Sessions are seeded directly via TypeORM rather than through a full
// OTP login (SessionServiceUtiles.findById requires status: SUCCESS, which a
// brand-new login only reaches once profile+vehicle verification passes —
// see userOtpLogin.integration.test.ts for that path). Authentik is the only
// mocked boundary.
import { createApp } from '../../src/app';
import { AppDataSource, getRedisClient } from '../../src/config';
import { User, Device, VerifyToken } from '../../src/entities';
import { LoginType, Role, TokenStatus, UserStatus } from '../../src/enum';
import { authentikMocks, resetAuthentikMocks } from './mocks/authentikServiceUtiles';

const app = createApp();

async function seedActiveSession(overrides: { authentikUserId?: string } = {}) {
  const userRepo = AppDataSource.getRepository(User);
  const deviceRepo = AppDataSource.getRepository(Device);
  const tokenRepo = AppDataSource.getRepository(VerifyToken);

  const user = await userRepo.save(
    userRepo.create({
      phoneNumber: `+855${Math.floor(1e8 + Math.random() * 8e8)}`,
      loginType: LoginType.PHONE,
      role: Role.USER,
      userStatus: UserStatus.ACTIVE,
      authentikUserId: overrides.authentikUserId,
    }),
  );
  const device = await deviceRepo.save(
    deviceRepo.create({ userId: user.id, clientDeviceId: 'integration-session-device' }),
  );
  const session = await tokenRepo.save(
    tokenRepo.create({
      userId: user.id,
      deviceId: device.id,
      status: TokenStatus.SUCCESS,
      otpVerify: true,
      profileVerify: true,
      refreshToken: 'seed-oauth-refresh-token',
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    }),
  );
  return { user, device, session };
}

describe('user session lifecycle (integration)', () => {
  beforeAll(async () => {
    await AppDataSource.initialize();
  });

  afterAll(async () => {
    await AppDataSource.destroy();
  });

  beforeEach(async () => {
    await AppDataSource.query(
      'TRUNCATE TABLE verify_token, devices, users RESTART IDENTITY CASCADE',
    );
    resetAuthentikMocks();
  });

  afterEach(async () => {
    await getRedisClient().flushdb();
  });

  it('refresh mints new tokens via the mocked Authentik call and updates the row', async () => {
    const { session } = await seedActiveSession();

    const res = await request(app)
      .post('/api/user/token/refresh')
      .set('Authorization', `Bearer ${session.id}`)
      .send({});

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ state: 'refresh', refreshToken: session.id });
    expect(authentikMocks.refreshOAuthToken).toHaveBeenCalledWith('seed-oauth-refresh-token');

    const updated = await AppDataSource.getRepository(VerifyToken).findOne({
      where: { id: session.id },
    });
    expect(updated?.refreshToken).toBe('integration-test-oauth-refresh-token-2');
  });

  it('rejects refresh for an unknown session', async () => {
    const res = await request(app)
      .post('/api/user/token/refresh')
      .set('Authorization', 'Bearer 00000000-0000-4000-8000-000000000000')
      .send({});
    expect(res.status).toBe(401);
  });

  it('logout revokes the row and calls Authentik endSession for just this device', async () => {
    const { user, session } = await seedActiveSession({ authentikUserId: 'ak-user-1' });

    const res = await request(app)
      .post('/api/user/logout')
      .set('Authorization', `Bearer ${session.id}`)
      .send({});

    expect(res.status).toBe(200);
    expect(authentikMocks.endSession).toHaveBeenCalledWith(
      expect.objectContaining({ refreshToken: 'seed-oauth-refresh-token' }),
    );

    const updated = await AppDataSource.getRepository(VerifyToken).findOne({
      where: { id: session.id },
    });
    expect(updated?.status).toBe(TokenStatus.UNAUTH);
    expect(updated?.isLogout).toBe(true);
    expect(updated?.refreshToken).toBeNull();

    // Session is dead — a second request with the same bearer must 401.
    const again = await request(app)
      .post('/api/user/logout')
      .set('Authorization', `Bearer ${session.id}`)
      .send({});
    expect(again.status).toBe(401);
    expect(user.id).toBeTruthy();
  });

  it('logout/all revokes every session for the user, not just the caller device', async () => {
    const { user, session: sessionA } = await seedActiveSession({ authentikUserId: 'ak-user-2' });
    const deviceRepo = AppDataSource.getRepository(Device);
    const tokenRepo = AppDataSource.getRepository(VerifyToken);
    const deviceB = await deviceRepo.save(
      deviceRepo.create({ userId: user.id, clientDeviceId: 'integration-second-device' }),
    );
    const sessionB = await tokenRepo.save(
      tokenRepo.create({
        userId: user.id,
        deviceId: deviceB.id,
        status: TokenStatus.SUCCESS,
        otpVerify: true,
        profileVerify: true,
        refreshToken: 'seed-oauth-refresh-token-b',
        expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      }),
    );

    const res = await request(app)
      .post('/api/user/logout/all')
      .set('Authorization', `Bearer ${sessionA.id}`)
      .send({});

    expect(res.status).toBe(200);
    expect(authentikMocks.endSession).toHaveBeenCalledWith(
      expect.objectContaining({ authentikUserId: 'ak-user-2' }),
    );
    expect(authentikMocks.purgeUserOauthTokens).toHaveBeenCalledWith('ak-user-2');

    const rows = await tokenRepo.find({ where: { userId: user.id } });
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.status === TokenStatus.UNAUTH && r.isLogout)).toBe(true);
    expect(sessionB.id).not.toBe(sessionA.id);
  });
});
