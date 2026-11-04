import { beforeEach, describe, expect, it } from 'vitest';
import { req as request } from './helpers/request';

// The only route on the webhooks router that's DB-free and safe to drive
// fully (see src/routers/webhooks.ts) — auth is a static bearer compared via
// timingSafeEqual (AUTHENTIK_SMS_WEBHOOK_TOKEN), and the actual SMS send is
// the same mocked PlasgateSmsClient boundary as the SMS OTP flow.
import { createApp } from '../../src/app';
import { smsGatewayMocks, resetSmsGatewayMocks } from './mocks/smsGateway';

const app = createApp();
const WEBHOOK_TOKEN = process.env.AUTHENTIK_SMS_WEBHOOK_TOKEN as string;

describe('POST /webhook/authentik/sms (integration)', () => {
  beforeEach(() => {
    resetSmsGatewayMocks();
  });

  it("forwards Authentik's SMS payload to Plasgate", async () => {
    const res = await request(app)
      .post('/webhook/authentik/sms')
      .set('Authorization', `Bearer ${WEBHOOK_TOKEN}`)
      .send({ From: 'authentik', To: '85512345678', Body: 'Your code is 123456' });

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ sent: true });
    expect(smsGatewayMocks.send).toHaveBeenCalledWith('85512345678', 'Your code is 123456');
  });

  it('rejects a missing/incorrect webhook token', async () => {
    const res = await request(app)
      .post('/webhook/authentik/sms')
      .set('Authorization', 'Bearer wrong-token')
      .send({ To: '85512345678', Body: 'code' });

    expect(res.status).toBe(401);
    expect(smsGatewayMocks.send).not.toHaveBeenCalled();
  });

  it('rejects a payload missing To/Body', async () => {
    const res = await request(app)
      .post('/webhook/authentik/sms')
      .set('Authorization', `Bearer ${WEBHOOK_TOKEN}`)
      .send({ From: 'authentik' });

    expect(res.status).toBe(400);
  });

  it('surfaces a Plasgate failure as a 502', async () => {
    smsGatewayMocks.send.mockResolvedValueOnce({ success: false, error: 'gateway down' });

    const res = await request(app)
      .post('/webhook/authentik/sms')
      .set('Authorization', `Bearer ${WEBHOOK_TOKEN}`)
      .send({ To: '85512345678', Body: 'code' });

    expect(res.status).toBe(502);
  });
});
