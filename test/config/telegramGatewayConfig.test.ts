import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => {
  const mockPost = vi.fn();
  const mockCreate = vi.fn(() => ({ post: mockPost }));
  return { mockPost, mockCreate };
});

vi.mock('axios', () => ({
  default: { create: hoisted.mockCreate },
}));

import { TelegramGatewayClient } from '../../src/config/telegramGatewayConfig';

describe('TelegramGatewayClient', () => {
  beforeEach(() => {
    hoisted.mockPost.mockReset();
    hoisted.mockCreate.mockClear();
    vi.stubEnv('OTP_REQUEST_TIMEOUT_MS', '2500');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('configures axios with a Bearer authorization header', () => {
    new TelegramGatewayClient({ apiToken: 'my-token' });

    expect(hoisted.mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        baseURL: 'https://gatewayapi.telegram.org',
        headers: expect.objectContaining({ Authorization: 'Bearer my-token' }),
      }),
    );
  });

  it('returns the result payload when the gateway responds with ok=true', async () => {
    hoisted.mockPost.mockResolvedValue({
      data: { ok: true, result: { request_id: 'req_1', phone_number: '+15551234567' } },
    });

    const client = new TelegramGatewayClient({ apiToken: 'token' });
    const result = await client.sendVerificationMessage({
      phone_number: '+15551234567',
      code_length: 6,
    });

    expect(result).toEqual({
      success: true,
      result: { request_id: 'req_1', phone_number: '+15551234567' },
    });
    expect(hoisted.mockPost).toHaveBeenCalledWith(
      '/sendVerificationMessage',
      expect.objectContaining({ phone_number: '+15551234567', code_length: 6 }),
      { timeout: 2500 },
    );
  });

  it.each([
    {
      timeout: undefined,
      error: 'OTP timeout is missing. Please set OTP_REQUEST_TIMEOUT_MS first.',
    },
    { timeout: '2500.5', error: 'OTP_REQUEST_TIMEOUT_MS must be an integer in milliseconds.' },
  ])('returns an error for OTP timeout $timeout', async ({ timeout, error }) => {
    vi.stubEnv('OTP_REQUEST_TIMEOUT_MS', timeout);
    const client = new TelegramGatewayClient({ apiToken: 'token' });

    await expect(client.sendVerificationMessage({ phone_number: '+15551234567' })).resolves.toEqual(
      {
        success: false,
        error,
      },
    );
    expect(hoisted.mockPost).not.toHaveBeenCalled();
  });

  it.each(['ECONNABORTED', 'ETIMEDOUT'])('reports OTP timeout for %s', async (code) => {
    hoisted.mockPost.mockRejectedValue({ code, message: 'timeout of 2500ms exceeded' });
    const client = new TelegramGatewayClient({ apiToken: 'token' });
    const result = await client.sendVerificationMessage({ phone_number: '+15551234567' });

    expect(result).toEqual({ success: false, error: 'OTP timeout error' });
  });

  it('returns a failure result when the gateway responds with ok=false', async () => {
    hoisted.mockPost.mockResolvedValue({ data: { ok: false, error: 'PHONE_NUMBER_INVALID' } });

    const client = new TelegramGatewayClient({ apiToken: 'token' });
    const result = await client.checkSendAbility('+15551234567');

    expect(result).toEqual({ success: false, error: 'PHONE_NUMBER_INVALID' });
  });

  it('returns a failure result when ok=true but no result payload is present', async () => {
    hoisted.mockPost.mockResolvedValue({ data: { ok: true, result: undefined } });

    const client = new TelegramGatewayClient({ apiToken: 'token' });
    const result = await client.checkSendAbility('+15551234567');

    expect(result).toEqual({ success: false, error: 'Unknown Telegram Gateway error' });
  });

  it('returns a failure result when the request throws', async () => {
    hoisted.mockPost.mockRejectedValue({ response: { data: { error: 'UNAUTHORIZED' } } });

    const client = new TelegramGatewayClient({ apiToken: 'token' });
    const result = await client.checkVerificationStatus('req_1', '123456');

    expect(result).toEqual({ success: false, error: 'UNAUTHORIZED' });
  });

  it('falls back to a generic error message when none is provided', async () => {
    hoisted.mockPost.mockRejectedValue(new Error('network down'));

    const client = new TelegramGatewayClient({ apiToken: 'token' });
    const result = await client.revokeVerificationMessage('req_1');

    expect(result).toEqual({ success: false, error: 'network down' });
  });

  it('falls back to the default message when the rejection has neither a response nor a message', async () => {
    hoisted.mockPost.mockRejectedValue({});

    const client = new TelegramGatewayClient({ apiToken: 'token' });
    const result = await client.revokeVerificationMessage('req_1');

    expect(result).toEqual({ success: false, error: 'Unknown Telegram Gateway error' });
  });

  describe('test mode', () => {
    it('appends test: true to every request body when constructed with test: true', async () => {
      hoisted.mockPost.mockResolvedValue({
        data: { ok: true, result: { request_id: 'req_1', phone_number: '+15551234567' } },
      });

      const client = new TelegramGatewayClient({ apiToken: 'token', test: true });
      await client.sendVerificationMessage({ phone_number: '+15551234567', code_length: 6 });

      expect(hoisted.mockPost).toHaveBeenCalledWith(
        '/sendVerificationMessage',
        expect.objectContaining({ phone_number: '+15551234567', code_length: 6, test: true }),
        { timeout: 2500 },
      );
    });

    it('appends test: true to checkSendAbility calls in test mode', async () => {
      hoisted.mockPost.mockResolvedValue({ data: { ok: true, result: {} } });

      const client = new TelegramGatewayClient({ apiToken: 'token', test: true });
      await client.checkSendAbility('+15551234567');

      expect(hoisted.mockPost).toHaveBeenCalledWith(
        '/checkSendAbility',
        expect.objectContaining({ phone_number: '+15551234567', test: true }),
        { timeout: undefined },
      );
    });

    it('does NOT include test in the request body when test is false (default)', async () => {
      hoisted.mockPost.mockResolvedValue({
        data: { ok: true, result: { request_id: 'req_1', phone_number: '+15551234567' } },
      });

      const client = new TelegramGatewayClient({ apiToken: 'token' });
      await client.sendVerificationMessage({ phone_number: '+15551234567', code_length: 6 });

      const body = hoisted.mockPost.mock.calls[0][1] as Record<string, unknown>;
      expect(body).not.toHaveProperty('test');
    });

    it('does NOT include test in the request body when test is explicitly false', async () => {
      hoisted.mockPost.mockResolvedValue({ data: { ok: true, result: {} } });

      const client = new TelegramGatewayClient({ apiToken: 'token', test: false });
      await client.checkSendAbility('+15551234567');

      const body = hoisted.mockPost.mock.calls[0][1] as Record<string, unknown>;
      expect(body).not.toHaveProperty('test');
    });
  });
});
