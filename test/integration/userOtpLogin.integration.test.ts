import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { req as request } from './helpers/request';

// Full registration/login flow through real Postgres + Redis. Telegram
// Gateway needs no mock — TELEGRAM_GATEWAY_TEST=true (.env.integration)
// makes UserOtpService store/verify a fixed local code ('12345') — see
// src/services/userOtpService.ts. Authentik is mocked (setupEnv.ts).
import { createApp } from '../../src/app';
import { AppDataSource, getRedisClient } from '../../src/config';
import { User, Device, VerifyToken, VerifyProfile, UserProfile } from '../../src/entities';
import { authentikMocks, resetAuthentikMocks } from './mocks/authentikServiceUtiles';

const app = createApp();

function randomPhone() {
  return `+855${Math.floor(1e8 + Math.random() * 8e8)}`;
}

describe('Telegram OTP register/login (integration)', () => {
  beforeAll(async () => {
    await AppDataSource.initialize();
  });

  afterAll(async () => {
    await AppDataSource.destroy();
  });

  beforeEach(async () => {
    await AppDataSource.query(
      'TRUNCATE TABLE verify_profile, vehicles, verify_token, devices, users RESTART IDENTITY CASCADE',
    );
    resetAuthentikMocks();
  });

  afterEach(async () => {
    await getRedisClient().flushdb();
  });

  it('registers a brand-new user end to end', async () => {
    const phone = randomPhone();

    const requestRes = await request(app).post('/api/user/otp/request').send({ phone });
    expect(requestRes.status).toBe(200);
    const { requestId, channel } = requestRes.body.data;
    expect(channel).toBe('telegram');
    expect(requestId).toBeTruthy();

    const verifyRes = await request(app)
      .post('/api/user/otp/verify')
      .set('service-code', 'booking')
      .send({ requestId, code: '12345', deviceId: 'integration-device-1' });

    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.data).toMatchObject({ state: 'register', isNewUser: true });
    expect(verifyRes.body.data.accessToken).toBeTruthy();
    expect(verifyRes.body.data.refreshToken).toBeTruthy();

    const userRepo = AppDataSource.getRepository(User);
    const user = await userRepo.findOne({ where: { phoneNumber: phone } });
    expect(user).toBeTruthy();
    expect(user?.loginType).toBe('telegram');

    const deviceRepo = AppDataSource.getRepository(Device);
    const device = await deviceRepo.findOne({ where: { userId: user!.id } });
    expect(device?.clientDeviceId).toBe('integration-device-1');

    const tokenRepo = AppDataSource.getRepository(VerifyToken);
    const session = await tokenRepo.findOne({ where: { id: verifyRes.body.data.refreshToken } });
    expect(session?.userId).toBe(user!.id);
    expect(session?.refreshToken).toBe('integration-test-oauth-refresh-token');

    // Third-party boundary was actually exercised, not skipped.
    expect(authentikMocks.provisionUser).toHaveBeenCalledWith(phone, user!.id);
    expect(authentikMocks.getTokensForUser).toHaveBeenCalledTimes(1);
  });

  it('rejects verify with the wrong code and creates nothing', async () => {
    const phone = randomPhone();
    const requestRes = await request(app).post('/api/user/otp/request').send({ phone });
    const { requestId } = requestRes.body.data;

    const verifyRes = await request(app)
      .post('/api/user/otp/verify')
      .set('service-code', 'booking')
      .send({ requestId, code: '00000', deviceId: 'integration-device-1' });

    expect(verifyRes.status).toBe(400);
    const userRepo = AppDataSource.getRepository(User);
    expect(await userRepo.findOne({ where: { phoneNumber: phone } })).toBeNull();
    expect(authentikMocks.provisionUser).not.toHaveBeenCalled();
  });

  it('still reports "register" on a second login for the same device before the profile step is done', async () => {
    const phone = randomPhone();

    const firstRequest = await request(app).post('/api/user/otp/request').send({ phone });
    const firstVerify = await request(app)
      .post('/api/user/otp/verify')
      .set('service-code', 'booking')
      .send({ requestId: firstRequest.body.data.requestId, code: '12345', deviceId: 'device-a' });
    expect(firstVerify.body.data.state).toBe('register');

    const secondRequest = await request(app).post('/api/user/otp/request').send({ phone });
    const secondVerify = await request(app)
      .post('/api/user/otp/verify')
      .set('service-code', 'booking')
      .send({ requestId: secondRequest.body.data.requestId, code: '12345', deviceId: 'device-a' });

    expect(secondVerify.status).toBe(200);
    expect(secondVerify.body.data.state).toBe('register');
    expect(secondVerify.body.data.isNewUser).toBe(false);
  });

  it('reports "resume_onboarding" once the profile step is done but no vehicle is set yet', async () => {
    const phone = randomPhone();
    const requestRes = await request(app).post('/api/user/otp/request').send({ phone });
    const verifyRes = await request(app)
      .post('/api/user/otp/verify')
      .set('service-code', 'booking')
      .send({ requestId: requestRes.body.data.requestId, code: '12345', deviceId: 'device-a' });

    const userId = (await AppDataSource.getRepository(User).findOne({
      where: { phoneNumber: phone },
    }))!.id;

    // Finish the profile step only (username + image), no vehicle — profileImage
    // is seeded directly since a real upload is out of scope for this test.
    await request(app)
      .put('/api/user/profile')
      .set('Authorization', `Bearer ${verifyRes.body.data.refreshToken}`)
      .send({ username: 'Returning User' });
    await AppDataSource.getRepository(UserProfile).update(
      { userId },
      { profileImage: 'seeded.jpg' },
    );

    const secondRequest = await request(app).post('/api/user/otp/request').send({ phone });
    const secondVerify = await request(app)
      .post('/api/user/otp/verify')
      .set('service-code', 'booking')
      .send({ requestId: secondRequest.body.data.requestId, code: '12345', deviceId: 'device-a' });

    expect(secondVerify.status).toBe(200);
    expect(secondVerify.body.data.state).toBe('resume_onboarding');
    expect(secondVerify.body.data.isNewUser).toBe(false);
  });

  it('reports "login" once the user has a verified profile + vehicle', async () => {
    const phone = randomPhone();
    const requestRes = await request(app).post('/api/user/otp/request').send({ phone });
    const verifyRes = await request(app)
      .post('/api/user/otp/verify')
      .set('service-code', 'booking')
      .send({ requestId: requestRes.body.data.requestId, code: '12345', deviceId: 'device-a' });

    const userId = (await AppDataSource.getRepository(User).findOne({
      where: { phoneNumber: phone },
    }))!.id;

    // ensureVerificationRecord requires username + profileImage + >=1 vehicle
    // (userService.ts meetsVerificationBar). Vehicle + username go through
    // the real API; profileImage is seeded directly since setting it for
    // real requires an S3 upload, out of scope for this DB-only test.
    await request(app)
      .post('/api/user/vehicles')
      .set('Authorization', `Bearer ${verifyRes.body.data.refreshToken}`)
      .send({ carBrand: 'Toyota' });
    await request(app)
      .put('/api/user/profile')
      .set('Authorization', `Bearer ${verifyRes.body.data.refreshToken}`)
      .send({ username: 'Returning User' });
    await AppDataSource.getRepository(UserProfile).update(
      { userId },
      { profileImage: 'seeded.jpg' },
    );
    // ensureVerificationRecord runs as a side effect of updateProfile — call
    // it again now that all three criteria are actually met.
    await request(app)
      .put('/api/user/profile')
      .set('Authorization', `Bearer ${verifyRes.body.data.refreshToken}`)
      .send({ username: 'Returning User' });

    const verifyProfileRepo = AppDataSource.getRepository(VerifyProfile);
    expect(await verifyProfileRepo.findOne({ where: { userId } })).toBeTruthy();

    const secondRequest = await request(app).post('/api/user/otp/request').send({ phone });
    const secondVerify = await request(app)
      .post('/api/user/otp/verify')
      .set('service-code', 'booking')
      .send({ requestId: secondRequest.body.data.requestId, code: '12345', deviceId: 'device-a' });

    expect(secondVerify.body.data.state).toBe('login');
  });
});
