import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { req as request } from './helpers/request';

// SMS OTP has no TELEGRAM_GATEWAY_TEST-style bypass — PlasgateSmsClient is
// always called on request (src/services/userOtpService.ts sendSmsOtp), so
// this test intercepts the code from the mocked sendOtp call instead of
// having the API hand it back (a real SMS never round-trips the code to the
// caller — it's delivered out of band to the phone).
import { createApp } from '../../src/app';
import { AppDataSource, getRedisClient } from '../../src/config';
import { User, VerifyToken } from '../../src/entities';
import { resetAuthentikMocks } from './mocks/authentikServiceUtiles';
import { smsGatewayMocks, resetSmsGatewayMocks } from './mocks/smsGateway';

const app = createApp();

function randomPhone() {
  return `+855${Math.floor(1e8 + Math.random() * 8e8)}`;
}

describe('SMS OTP login (integration)', () => {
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
    resetSmsGatewayMocks();
  });

  afterEach(async () => {
    await getRedisClient().flushdb();
  });

  it('sends a real Plasgate call and logs in with the code it carried', async () => {
    const phone = randomPhone();

    const requestRes = await request(app).post('/api/user/otp/sms/request').send({ phone });
    expect(requestRes.status).toBe(200);
    expect(smsGatewayMocks.sendOtp).toHaveBeenCalledTimes(1);
    const [sentPhone, sentCode] = smsGatewayMocks.sendOtp.mock.calls[0];
    expect(sentPhone).toBe(phone);
    expect(sentCode).toMatch(/^\d{6}$/);

    const { requestId } = requestRes.body.data;
    const verifyRes = await request(app)
      .post('/api/user/otp/sms/verify')
      .send({ requestId, code: sentCode, deviceId: 'integration-sms-device' });

    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.data).toMatchObject({ state: 'register', isNewUser: true });

    const user = await AppDataSource.getRepository(User).findOne({ where: { phoneNumber: phone } });
    expect(user?.loginType).toBe('phone');

    const session = await AppDataSource.getRepository(VerifyToken).findOne({
      where: { id: verifyRes.body.data.refreshToken },
    });
    expect(session?.userId).toBe(user!.id);
  });

  it('rejects a verify with a code that does not match what was sent', async () => {
    const phone = randomPhone();
    const requestRes = await request(app).post('/api/user/otp/sms/request').send({ phone });
    const { requestId } = requestRes.body.data;

    const verifyRes = await request(app)
      .post('/api/user/otp/sms/verify')
      .send({ requestId, code: '000000', deviceId: 'integration-sms-device' });

    expect(verifyRes.status).toBe(400);
  });

  it('rejects re-verifying the same requestId twice (single-use, atomic getdel)', async () => {
    const phone = randomPhone();
    const requestRes = await request(app).post('/api/user/otp/sms/request').send({ phone });
    const { requestId } = requestRes.body.data;
    const [, sentCode] = smsGatewayMocks.sendOtp.mock.calls[0];

    const first = await request(app)
      .post('/api/user/otp/sms/verify')
      .send({ requestId, code: sentCode, deviceId: 'device-1' });
    expect(first.status).toBe(200);

    const second = await request(app)
      .post('/api/user/otp/sms/verify')
      .send({ requestId, code: sentCode, deviceId: 'device-1' });
    expect(second.status).toBe(400);
  });
});
