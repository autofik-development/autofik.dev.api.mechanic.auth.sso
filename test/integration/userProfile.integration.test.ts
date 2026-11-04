import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { req as request } from './helpers/request';

// Real Postgres, no Authentik call: the seeded user has no authentikUserId,
// so updateProfile's `if (user?.authentikUserId)` branch (setProfileVerified/
// assignRoleGroup) never fires — see src/controller/userProfileController.ts.
import { createApp } from '../../src/app';
import { AppDataSource } from '../../src/config';
import { User, Device, VerifyToken, UserProfile } from '../../src/entities';
import { LoginType, Role, TokenStatus, UserStatus, UserGender } from '../../src/enum';

const app = createApp();

async function createAuthenticatedSession() {
  const userRepo = AppDataSource.getRepository(User);
  const deviceRepo = AppDataSource.getRepository(Device);
  const tokenRepo = AppDataSource.getRepository(VerifyToken);

  const user = await userRepo.save(
    userRepo.create({
      phoneNumber: `+855${Math.floor(1e8 + Math.random() * 8e8)}`,
      loginType: LoginType.PHONE,
      role: Role.USER,
      userStatus: UserStatus.ACTIVE,
      referralCode: `REF${Math.floor(Math.random() * 1e6)}`,
    }),
  );
  const device = await deviceRepo.save(
    deviceRepo.create({ userId: user.id, clientDeviceId: 'integration-test-device' }),
  );
  const session = await tokenRepo.save(
    tokenRepo.create({
      userId: user.id,
      deviceId: device.id,
      status: TokenStatus.SUCCESS,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    }),
  );
  return { user, device, session };
}

describe('user profile + info routes (integration)', () => {
  beforeAll(async () => {
    await AppDataSource.initialize();
  });

  afterAll(async () => {
    await AppDataSource.destroy();
  });

  beforeEach(async () => {
    await AppDataSource.query(
      'TRUNCATE TABLE user_profiles, verify_token, devices, users RESTART IDENTITY CASCADE',
    );
  });

  it('GET /verify-profile rejects a user who has not completed the profile', async () => {
    const { session } = await createAuthenticatedSession();

    const res = await request(app)
      .get('/api/user/verify-profile')
      .set('Authorization', `Bearer ${session.id}`);

    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({
      message: 'profile not complete',
      code: 'unauthorized',
    });
  });

  it('PUT /profile writes to Postgres with no Authentik call, then GET /verify-profile reflects it', async () => {
    const { user, session } = await createAuthenticatedSession();

    const putRes = await request(app)
      .put('/api/user/profile')
      .set('Authorization', `Bearer ${session.id}`)
      .send({ username: 'Sokha', gender: UserGender.FEMALE, dob: '1998-04-12' });

    expect(putRes.status).toBe(200);

    const profileRepo = AppDataSource.getRepository(UserProfile);
    const stored = await profileRepo.findOne({ where: { userId: user.id } });
    expect(stored?.username).toBe('Sokha');
    expect(stored?.gender).toBe(UserGender.FEMALE);
    await profileRepo.update({ userId: user.id }, { profileImage: 'seeded.jpg' });

    const vehicleRes = await request(app)
      .post('/api/user/vehicles')
      .set('Authorization', `Bearer ${session.id}`)
      .send({ carBrand: 'Toyota' });
    expect(vehicleRes.status).toBe(201);

    const getRes = await request(app)
      .get('/api/user/verify-profile')
      .set('Authorization', `Bearer ${session.id}`);

    expect(getRes.status).toBe(200);
    expect(getRes.body.data.user.profile).toMatchObject({
      username: 'Sokha',
      gender: UserGender.FEMALE,
      dob: '1998-04-12',
    });
  });

  it('PUT /profile silently drops an invalid gender value instead of writing it', async () => {
    const { user, session } = await createAuthenticatedSession();

    const res = await request(app)
      .put('/api/user/profile')
      .set('Authorization', `Bearer ${session.id}`)
      .send({ username: 'Dara', gender: 'not-a-real-gender' });

    expect(res.status).toBe(200);
    const profileRepo = AppDataSource.getRepository(UserProfile);
    const stored = await profileRepo.findOne({ where: { userId: user.id } });
    expect(stored?.username).toBe('Dara');
    expect(stored?.gender ?? null).toBeNull();
  });

  it('GET /info returns role alongside profile (unlike GET /verify-profile)', async () => {
    const { user, session } = await createAuthenticatedSession();

    const res = await request(app)
      .get('/api/user/info')
      .set('Authorization', `Bearer ${session.id}`);

    expect(res.status).toBe(200);
    expect(res.body.data.user).toMatchObject({
      id: user.id,
      role: Role.USER,
      phoneNumber: user.phoneNumber,
    });
  });

  it('rejects profile/info requests with no session', async () => {
    const profileRes = await request(app).get('/api/user/verify-profile');
    const infoRes = await request(app).get('/api/user/info');
    expect(profileRes.status).toBe(401);
    expect(infoRes.status).toBe(401);
  });
});
