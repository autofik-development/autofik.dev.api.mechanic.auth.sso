import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { req as request } from './helpers/request';

// Full-stack integration test: real Express app (routers + middleware +
// controllers + services + repositories) against a real Postgres, no mocks.
// Requires docker/docker-compose.test.yaml (or the CI services block) to be
// running — see test/integration/README.md.
import { createApp } from '../../src/app';
import { AppDataSource } from '../../src/config';
import { User, Device, Vehicle, VerifyToken } from '../../src/entities';
import { LoginType, Role, TokenStatus, UserStatus } from '../../src/enum';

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

describe('GET/POST /api/user/vehicles (integration)', () => {
  beforeAll(async () => {
    await AppDataSource.initialize();
  });

  afterAll(async () => {
    await AppDataSource.destroy();
  });

  beforeEach(async () => {
    // Tables are truncated (not dropped) between tests so schema sync from
    // `AppDataSource.initialize()` only ever has to run once per file.
    await AppDataSource.query(
      'TRUNCATE TABLE vehicles, verify_token, devices, users RESTART IDENTITY CASCADE',
    );
  });

  it('rejects requests with no bearer token', async () => {
    const res = await request(app).get('/api/user/vehicles');
    expect(res.status).toBe(401);
  });

  it('creates a vehicle row in Postgres and returns it from the real DB', async () => {
    const { session } = await createAuthenticatedSession();

    const createRes = await request(app)
      .post('/api/user/vehicles')
      .set('Authorization', `Bearer ${session.id}`)
      .send({ carBrand: 'Toyota', carModel: 'Camry', licensePlate: '2A-1234' });

    expect(createRes.status).toBe(201);
    expect(createRes.body.data.vehicle.carBrand).toBe('Toyota');
    // isActive defaults to true (DB column default) when not provided.
    expect(createRes.body.data.vehicle.isActive).toBe(true);

    const vehicleRepo = AppDataSource.getRepository(Vehicle);
    const stored = await vehicleRepo.findOne({ where: { userId: session.userId } });
    expect(stored?.carModel).toBe('Camry');
    expect(stored?.isActive).toBe(true);

    const listRes = await request(app)
      .get('/api/user/vehicles')
      .set('Authorization', `Bearer ${session.id}`);

    expect(listRes.status).toBe(200);
    expect(listRes.body.data.vehicles).toHaveLength(1);
    expect(listRes.body.data.vehicles[0].licensePlate).toBe('2A-1234');
  });

  it('toggles isActive through PATCH without touching other fields', async () => {
    const { session } = await createAuthenticatedSession();

    const createRes = await request(app)
      .post('/api/user/vehicles')
      .set('Authorization', `Bearer ${session.id}`)
      .send({ carBrand: 'Honda', carModel: 'Civic' });
    const vehicleId = createRes.body.data.vehicle.id;

    const patchRes = await request(app)
      .patch(`/api/user/vehicles/${vehicleId}`)
      .set('Authorization', `Bearer ${session.id}`)
      .send({ isActive: false });

    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.vehicle.isActive).toBe(false);
    expect(patchRes.body.data.vehicle.carBrand).toBe('Honda');
  });

  it('rejects an expired session token', async () => {
    const { session } = await createAuthenticatedSession();
    const tokenRepo = AppDataSource.getRepository(VerifyToken);
    await tokenRepo.update(session.id, { expiresAt: new Date(Date.now() - 1000) });

    const res = await request(app)
      .get('/api/user/vehicles')
      .set('Authorization', `Bearer ${session.id}`);

    expect(res.status).toBe(401);
  });
});
