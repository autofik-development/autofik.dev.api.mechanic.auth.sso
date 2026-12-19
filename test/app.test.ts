import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';

describe('development routes', () => {
  let app: ReturnType<typeof createApp>;

  beforeAll(() => {
    // Development was the only environment that mounted the documentation routes.
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('AUTHENTIK_SMS_WEBHOOK_TOKEN', 'test-webhook-token');
    app = createApp();
  });

  afterAll(() => {
    vi.unstubAllEnvs();
  });

  it.each(['/api-docs', '/api-docs/', '/api-docs.json', '/api-docs/swagger-ui.css'])(
    'GET %s returns the standard JSON 404',
    async (path) => {
      const res = await request(app).get(path).expect(404);
      expect(res.body).toMatchObject({ status: 'failure', code: 'NOT_FOUND' });
    },
  );

  it.each(['/api/mechanic/info', '/api/mechanic/verify-billing/token'])(
    'GET %s still requires a bearer token',
    async (path) => {
      const res = await request(app).get(path).expect(401);
      expect(res.body).toMatchObject({ status: 'failure', code: 'INVALID_TOKEN' });
    },
  );

  it('POST /webhook/authentik/sms still requires the webhook token', async () => {
    const res = await request(app).post('/webhook/authentik/sms').expect(401);
    expect(res.body).toMatchObject({ status: 'failure', code: 'UNAUTHORIZED' });
  });
});
