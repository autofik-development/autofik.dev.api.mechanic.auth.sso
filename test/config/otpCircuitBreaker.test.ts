import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PlasgateSmsClient } from '../../src/config/smsGatewayConfig';
import { TelegramGatewayClient } from '../../src/config/telegramGatewayConfig';

const post = vi.hoisted(() => vi.fn());
vi.mock('axios', () => ({ default: { create: () => ({ post }) } }));

const phone = '+15551234567';
const telegramSuccess = { data: { ok: true, result: { request_id: 'req_1' } } };
const smsSuccess = { status: 200, data: { messageId: 'msg_1' } };

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv('OTP_REQUEST_TIMEOUT_MS', '6000');
  post.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe.each([
  {
    provider: 'Telegram',
    createSend: () => {
      const client = new TelegramGatewayClient({ apiToken: 'test' });
      return () => client.sendVerificationMessage({ phone_number: phone });
    },
    success: telegramSuccess,
    failure: { data: { ok: false, error: 'GATEWAY_ERROR' } },
  },
  {
    provider: 'SMS',
    createSend: () => {
      const client = new PlasgateSmsClient({ privateKey: 'pk', secretKey: 'sk' });
      return () => client.sendOtp(phone, '123456');
    },
    success: smsSuccess,
    failure: { status: 203, data: {} },
  },
])('$provider OTP breaker', ({ provider, createSend, success, failure }) => {
  it('opens after two failures in three sends and recovers after 30 seconds', async () => {
    const send = createSend();
    post
      .mockResolvedValueOnce(success)
      .mockResolvedValueOnce(failure)
      .mockResolvedValueOnce(failure);
    expect((await send()).success).toBe(true);
    expect((await send()).success).toBe(false);
    expect((await send()).success).toBe(false);

    await vi.advanceTimersByTimeAsync(29999);
    expect(await send()).toEqual({
      success: false,
      error: `${provider} OTP gateway temporarily unavailable`,
    });
    expect(post).toHaveBeenCalledTimes(3);

    await vi.advanceTimersByTimeAsync(1);
    post.mockResolvedValue(success);
    expect((await send()).success).toBe(true);
    expect((await send()).success).toBe(true);
    expect(post).toHaveBeenCalledTimes(5);
  });

  it('blocks sends again when the recovery request times out', async () => {
    vi.stubEnv('OTP_REQUEST_TIMEOUT_MS', '500');
    const send = createSend();
    const unavailable = {
      success: false,
      error: `${provider} OTP gateway temporarily unavailable`,
    };
    post.mockImplementation(() => new Promise(() => {}));

    for (let attempt = 0; attempt < 3; attempt++) {
      const pending = send();
      await vi.advanceTimersByTimeAsync(500);
      expect(await pending).toEqual({ success: false, error: 'OTP timeout error' });
    }
    expect(await send()).toEqual(unavailable);
    expect(post).toHaveBeenCalledTimes(3);

    await vi.advanceTimersByTimeAsync(30000);
    const recovery = send();
    expect(await send()).toEqual(unavailable);
    await vi.advanceTimersByTimeAsync(500);
    expect(await recovery).toEqual({ success: false, error: 'OTP timeout error' });
    expect(await send()).toEqual(unavailable);
    expect(post).toHaveBeenCalledTimes(4);

    await vi.advanceTimersByTimeAsync(30000);
    post.mockResolvedValueOnce(success);
    expect((await send()).success).toBe(true);
    expect(post).toHaveBeenCalledTimes(5);
  });

  it.each([undefined, ' '])('rejects missing or blank timeout %s before sending', async (value) => {
    vi.stubEnv('OTP_REQUEST_TIMEOUT_MS', value);
    const send = createSend();
    expect(await send()).toEqual({
      success: false,
      error: 'OTP_REQUEST_TIMEOUT_MS must be a positive integer in milliseconds.',
    });
    expect(post).not.toHaveBeenCalled();
  });

  it.each([2500, 6000, 9000])(
    'uses the same %i ms timeout for Axios and the breaker',
    async (timeout) => {
      vi.stubEnv('OTP_REQUEST_TIMEOUT_MS', String(timeout));
      const send = createSend();
      post.mockReturnValueOnce(new Promise(() => {})).mockResolvedValueOnce(success);
      const slow = send();
      await vi.advanceTimersByTimeAsync(timeout - 1);
      const options = post.mock.calls[0][2];
      expect(options.timeout).toBe(timeout);
      expect(options.signal.aborted).toBe(false);
      expect((await send()).success).toBe(true);
      await vi.advanceTimersByTimeAsync(1);
      expect(options.signal.aborted).toBe(true);
      expect(await slow).toEqual({ success: false, error: 'OTP timeout error' });
      expect(post.mock.calls[1][2].signal.aborted).toBe(false);
    },
  );
});

it('keeps SMS and Telegram verification available while Telegram sends are blocked', async () => {
  const telegram = new TelegramGatewayClient({ apiToken: 'test' });
  const sms = new PlasgateSmsClient({ privateKey: 'pk', secretKey: 'sk' });
  const send = () => telegram.sendVerificationMessage({ phone_number: phone });
  post.mockRejectedValue(new Error('offline'));
  for (let i = 0; i < 3; i++) {
    expect(await send()).toEqual({ success: false, error: 'offline' });
  }
  post.mockResolvedValueOnce(smsSuccess).mockResolvedValueOnce(telegramSuccess);
  expect((await send()).success).toBe(false);
  expect((await sms.sendOtp(phone, '123456')).success).toBe(true);
  expect((await telegram.checkVerificationStatus('req_1', '123456')).success).toBe(true);
  expect(post).toHaveBeenCalledTimes(5);
});

it('keeps sending after recipient errors and Telegram flood waits', async () => {
  const telegram = new TelegramGatewayClient({ apiToken: 'test' });
  const sms = new PlasgateSmsClient({ privateKey: 'pk', secretKey: 'sk' });
  for (const error of ['PHONE_NUMBER_INVALID', 'PHONE_NUMBER_NOT_AVAILABLE', 'FLOOD_WAIT_5']) {
    post.mockResolvedValueOnce({ data: { ok: false, error } });
    expect(await telegram.sendVerificationMessage({ phone_number: phone })).toEqual({
      success: false,
      error,
    });
    post.mockRejectedValueOnce({ response: { data: { message: { to: 'Invalid phone number' } } } });
    expect((await sms.sendOtp(phone, '123456')).success).toBe(false);
  }
  post.mockResolvedValueOnce(telegramSuccess).mockResolvedValueOnce(smsSuccess);
  expect((await telegram.sendVerificationMessage({ phone_number: phone })).success).toBe(true);
  expect((await sms.sendOtp(phone, '123456')).success).toBe(true);
});
