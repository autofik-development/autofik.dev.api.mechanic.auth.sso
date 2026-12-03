import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { req as request } from './helpers/request';
import { authentikMocks, resetAuthentikMocks } from './mocks/authentikServiceUtiles';

// Account deletion against the real database: the cascades, the audit row and
// the row lock cannot be proven with a mocked AppDataSource. Storage is the
// only boundary stubbed here, on top of the Authentik mock from setupEnv.ts.
import { createApp } from '../../src/app';
import { AppDataSource, MinioClient } from '../../src/config';
import {
  DeletedMechanic,
  Mechanic,
  MechanicDevice,
  MechanicKyc,
  MechanicProfile,
  MechanicVerifyProfile,
  MechanicVerifyToken,
} from '../../src/entities';
import { LoginType, Role, TokenStatus } from '../../src/enum';

process.env.S3_ENDPOINT = 'http://minio.test';
process.env.S3_REGION = 'us-east-1';
process.env.S3_ACCESS_KEY_ID = 'test';
process.env.S3_SECRET_ACCESS_KEY = 'test';
process.env.S3_BUCKET_NAME = 'test-bucket';

const deleteFiles = vi.spyOn(MinioClient.prototype, 'deleteMechanicFiles');
const app = createApp();

async function createMechanic(ageDays: number) {
  const mechanic = await AppDataSource.getRepository(Mechanic).save({
    phoneNumber: `+855${Math.floor(1e8 + Math.random() * 8e8)}`,
    authentikUserId: `ak-${Math.floor(Math.random() * 1e9)}`,
    loginType: LoginType.PHONE,
    role: Role.MECHANIC,
  });
  await AppDataSource.query(
    `UPDATE mechanics SET created_at = now() - make_interval(days => $2) WHERE id = $1`,
    [mechanic.id, ageDays],
  );
  const device = await AppDataSource.getRepository(MechanicDevice).save({
    mechanicId: mechanic.id,
    clientDeviceId: 'integration-device',
  });
  const session = await AppDataSource.getRepository(MechanicVerifyToken).save({
    mechanicId: mechanic.id,
    deviceId: device.id,
    status: TokenStatus.SUCCESS,
    refreshToken: 'authentik-refresh-token',
    authentikSessionUuid: 'authentik-session-uuid',
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  });
  const profile = await AppDataSource.getRepository(MechanicProfile).save({
    mechanicId: mechanic.id,
    fullName: 'Chan Dara',
    profileImage: `http://minio.test/test-bucket/profiles/${mechanic.id}/1.jpg`,
  });
  await AppDataSource.getRepository(MechanicVerifyProfile).save({
    mechanicId: mechanic.id,
    mechanicProfileId: profile.id,
    verified: true,
  });
  await AppDataSource.getRepository(MechanicKyc).save({
    mechanicId: mechanic.id,
    selfiePath: `http://minio.test/test-bucket/kyc/selfie/${mechanic.id}/1.jpg`,
  });
  return { mechanic, session };
}

function deleteAccount(sessionId: string, body: object) {
  return request(app)
    .post('/api/mechanic/account/delete')
    .set('Authorization', `Bearer ${sessionId}`)
    .send(body);
}

async function remainingRows(mechanicId: string) {
  const owned = [
    MechanicDevice,
    MechanicVerifyToken,
    MechanicProfile,
    MechanicVerifyProfile,
    MechanicKyc,
  ];
  const counts = await Promise.all(
    owned.map((entity) => AppDataSource.getRepository(entity).countBy({ mechanicId })),
  );
  const mechanics = await AppDataSource.getRepository(Mechanic).countBy({ id: mechanicId });
  return { mechanics, owned: counts };
}

describe('POST /api/mechanic/account/delete (integration)', () => {
  beforeAll(async () => {
    await AppDataSource.initialize();
  });

  afterAll(async () => {
    await AppDataSource.destroy();
  });

  beforeEach(async () => {
    resetAuthentikMocks();
    // A developer's .env may shorten the wait; these tests are about 30 days.
    delete process.env.ACCOUNT_DELETE_MIN_AGE_MINUTES;
    deleteFiles.mockReset().mockResolvedValue([]);
    await AppDataSource.query(
      'TRUNCATE TABLE deleted_mechanic, mechanics RESTART IDENTITY CASCADE',
    );
  });

  it('deletes an old enough account and keeps only the audit record', async () => {
    const { mechanic, session } = await createMechanic(31);
    const other = await createMechanic(31);

    const res = await deleteAccount(session.id, { reason: 'moving away' });

    expect(res.status).toBe(200);
    expect(res.body.code).toBe('ACCOUNT_DELETE_SUCCESS');
    expect(await remainingRows(mechanic.id)).toEqual({ mechanics: 0, owned: [0, 0, 0, 0, 0] });
    expect(await remainingRows(other.mechanic.id)).toEqual({
      mechanics: 1,
      owned: [1, 1, 1, 1, 1],
    });

    const records = await AppDataSource.getRepository(DeletedMechanic).find();
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      mechanicUuid: mechanic.id,
      MechanicId: null,
      authentikUserId: mechanic.authentikUserId,
      phoneNumber: mechanic.phoneNumber,
      fullName: 'Chan Dara',
      reason: 'moving away',
    });
    const ageDays = (Date.now() - records[0].accountCreatedAt.getTime()) / 86400000;
    expect(ageDays).toBeCloseTo(31, 1);

    expect(authentikMocks.purgeMechanicAppTokens).toHaveBeenCalledWith(mechanic.authentikUserId);
    expect(authentikMocks.endSession).toHaveBeenCalledTimes(1);
    expect(authentikMocks.endSession).toHaveBeenCalledWith({
      refreshToken: 'authentik-refresh-token',
      sessionUuid: 'authentik-session-uuid',
    });
    expect(authentikMocks.terminateUserSessions).not.toHaveBeenCalled();
    expect(authentikMocks.purgeUserOauthTokens).not.toHaveBeenCalled();
    expect(deleteFiles).toHaveBeenCalledWith(mechanic.id, [
      `http://minio.test/test-bucket/profiles/${mechanic.id}/1.jpg`,
      `http://minio.test/test-bucket/kyc/selfie/${mechanic.id}/1.jpg`,
    ]);

    // The session died with the account.
    const again = await deleteAccount(session.id, { reason: 'again' });
    expect(again.status).toBe(401);
  });

  it('answers 403 with the earliest deletion date for a young account', async () => {
    const { mechanic, session } = await createMechanic(10);

    const res = await deleteAccount(session.id, { reason: 'changed my mind' });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('ACCOUNT_TOO_NEW');
    // 20 days from now, shown in UTC+7.
    const expected = new Date(Date.now() + 20 * 86400000 + 7 * 3600000).toISOString().slice(0, 10);
    expect(res.body.data.canDeleteAt.slice(0, 10)).toBe(expected);
    expect(res.body.message).toContain(res.body.data.canDeleteAt);
    expect(await remainingRows(mechanic.id)).toEqual({ mechanics: 1, owned: [1, 1, 1, 1, 1] });
    expect(await AppDataSource.getRepository(DeletedMechanic).count()).toBe(0);
    expect(authentikMocks.purgeMechanicAppTokens).not.toHaveBeenCalled();
    expect(authentikMocks.endSession).not.toHaveBeenCalled();
    expect(deleteFiles).not.toHaveBeenCalled();
  });

  it('still deletes the account when Authentik and storage fail', async () => {
    const { mechanic, session } = await createMechanic(31);
    authentikMocks.purgeMechanicAppTokens.mockRejectedValueOnce(new Error('Authentik down'));
    deleteFiles.mockRejectedValueOnce(new Error('storage down'));

    const res = await deleteAccount(session.id, { reason: 'moving away' });

    expect(res.status).toBe(200);
    expect((await remainingRows(mechanic.id)).mechanics).toBe(0);
    expect(await AppDataSource.getRepository(DeletedMechanic).count()).toBe(1);
  });

  it('deletes only once when two requests race', async () => {
    const { session } = await createMechanic(31);

    const results = await Promise.all([
      deleteAccount(session.id, { reason: 'first' }),
      deleteAccount(session.id, { reason: 'second' }),
    ]);

    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(await AppDataSource.getRepository(DeletedMechanic).count()).toBe(1);
    expect(authentikMocks.purgeMechanicAppTokens).toHaveBeenCalledTimes(1);
  });

  it('stores a 500 character Khmer reason and rejects 501', async () => {
    const { session } = await createMechanic(31);

    const tooLong = await deleteAccount(session.id, { reason: 'ក'.repeat(501) });
    expect(tooLong.status).toBe(400);

    const ok = await deleteAccount(session.id, { reason: 'ក'.repeat(500) });
    expect(ok.status).toBe(200);
    const [record] = await AppDataSource.getRepository(DeletedMechanic).find();
    expect(record.reason).toHaveLength(500);
  });

  it('requires a fully verified session', async () => {
    const { mechanic, session } = await createMechanic(31);
    await AppDataSource.getRepository(MechanicVerifyToken).update(session.id, {
      status: TokenStatus.UNAUTH,
    });

    const res = await deleteAccount(session.id, { reason: 'moving away' });

    expect(res.status).toBe(401);
    expect((await remainingRows(mechanic.id)).mechanics).toBe(1);
  });
});
