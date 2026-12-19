import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PlasgateSmsClient } from '../../src/config/smsGatewayConfig';
import { TelegramGatewayClient } from '../../src/config/telegramGatewayConfig';

describe('OTP gateway HTTP timeouts', () => {
  const disconnected = new Set<string>();
  const server = createServer((request, response) => {
    // Read the POST but never reply. The client must close the connection.
    request.resume();
    response.on('close', () => disconnected.add((request.url ?? '').split('?')[0]));
  });
  let baseUrl: string;

  beforeAll(async () => {
    vi.stubEnv('no_proxy', '127.0.0.1');
    vi.stubEnv('OTP_REQUEST_TIMEOUT_MS', '250');
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterAll(() => {
    server.close();
    server.closeAllConnections();
    vi.unstubAllEnvs();
  });

  it('cancels a stalled Telegram OTP request', async () => {
    const client = new TelegramGatewayClient({ apiToken: 'test', baseUrl });
    const result = await client.sendVerificationMessage({ phone_number: '+15551234567' });

    expect(result).toEqual({ success: false, error: 'OTP timeout error' });
    await vi.waitFor(() => expect(disconnected).toContain('/sendVerificationMessage'));
  });

  it('cancels a stalled SMS OTP request', async () => {
    const client = new PlasgateSmsClient({ privateKey: 'pk', secretKey: 'sk', baseUrl });
    const result = await client.sendOtp('+15551234567', '123456');

    expect(result).toEqual({ success: false, error: 'OTP timeout error' });
    await vi.waitFor(() => expect(disconnected).toContain('/rest/send'));
  });
});
