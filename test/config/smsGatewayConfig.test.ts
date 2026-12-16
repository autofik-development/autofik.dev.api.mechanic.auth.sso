import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Language } from '../../src/enum';

const hoisted = vi.hoisted(() => {
  const mockPost = vi.fn();
  const mockCreate = vi.fn(() => ({ post: mockPost }));
  return { mockPost, mockCreate };
});

vi.mock('axios', () => ({
  default: { create: hoisted.mockCreate },
}));

import { PlasgateSmsClient } from '../../src/config/smsGatewayConfig';

describe('PlasgateSmsClient', () => {
  beforeEach(() => {
    hoisted.mockPost.mockReset();
    hoisted.mockCreate.mockClear();
    vi.stubEnv('OTP_REQUEST_TIMEOUT_MS', '2500');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('configures axios with the correct baseURL and X-Secret header', () => {
    new PlasgateSmsClient({ privateKey: 'pk', secretKey: 'sk' });

    expect(hoisted.mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        baseURL: 'https://cloudapi.plasgate.com',
        headers: expect.objectContaining({ 'X-Secret': 'sk' }),
      }),
    );
  });

  it('uses a custom baseUrl when provided', () => {
    new PlasgateSmsClient({
      privateKey: 'pk',
      secretKey: 'sk',
      baseUrl: 'https://custom.example.com',
    });

    expect(hoisted.mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({ baseURL: 'https://custom.example.com' }),
    );
  });

  describe('sendOtp', () => {
    it.each([
      { timeout: '', error: 'OTP timeout is missing. Please set OTP_REQUEST_TIMEOUT_MS first.' },
      {
        timeout: 'five seconds',
        error: 'OTP_REQUEST_TIMEOUT_MS must be an integer in milliseconds.',
      },
    ])('returns an error for OTP timeout $timeout', async ({ timeout, error }) => {
      vi.stubEnv('OTP_REQUEST_TIMEOUT_MS', timeout);
      const client = new PlasgateSmsClient({ privateKey: 'pk', secretKey: 'sk' });

      await expect(client.sendOtp('+85512345678', '123456')).resolves.toEqual({
        success: false,
        error,
      });
      expect(hoisted.mockPost).not.toHaveBeenCalled();
    });

    it('strips the leading + from the phone number', async () => {
      hoisted.mockPost.mockResolvedValue({ data: { to: '85512345678' } });

      const client = new PlasgateSmsClient({ privateKey: 'pk', secretKey: 'sk' });
      await client.sendOtp('+85512345678', '123456');

      expect(hoisted.mockPost).toHaveBeenCalledWith(
        '/rest/send',
        expect.objectContaining({ to: '85512345678' }),
        { params: { private_key: 'pk' }, timeout: 2500 },
      );
    });

    it('passes the phone number unchanged when there is no leading +', async () => {
      hoisted.mockPost.mockResolvedValue({ data: { to: '85512345678' } });

      const client = new PlasgateSmsClient({ privateKey: 'pk', secretKey: 'sk' });
      await client.sendOtp('85512345678', '123456');

      expect(hoisted.mockPost).toHaveBeenCalledWith(
        '/rest/send',
        expect.objectContaining({ to: '85512345678' }),
        expect.anything(),
      );
    });

    it('embeds the OTP code in the message content', async () => {
      hoisted.mockPost.mockResolvedValue({ data: {} });

      const client = new PlasgateSmsClient({ privateKey: 'pk', secretKey: 'sk' });
      await client.sendOtp('+85512345678', '654321');

      expect(hoisted.mockPost).toHaveBeenCalledWith(
        '/rest/send',
        expect.objectContaining({ content: expect.stringContaining('654321') }),
        expect.anything(),
      );
    });

    it('uses the default sender when none is configured', async () => {
      hoisted.mockPost.mockResolvedValue({ data: {} });

      const client = new PlasgateSmsClient({ privateKey: 'pk', secretKey: 'sk' });
      await client.sendOtp('+85512345678', '123456');

      expect(hoisted.mockPost).toHaveBeenCalledWith(
        '/rest/send',
        expect.objectContaining({ sender: 'SMS OTP' }),
        expect.anything(),
      );
    });

    it('uses a custom sender when configured', async () => {
      hoisted.mockPost.mockResolvedValue({ data: {} });

      const client = new PlasgateSmsClient({ privateKey: 'pk', secretKey: 'sk', sender: 'MyApp' });
      await client.sendOtp('+85512345678', '123456');

      expect(hoisted.mockPost).toHaveBeenCalledWith(
        '/rest/send',
        expect.objectContaining({ sender: 'MyApp' }),
        expect.anything(),
      );
    });

    it('prefixes the content with "<#>" for SMS Retriever detection', async () => {
      hoisted.mockPost.mockResolvedValue({ data: {} });

      const client = new PlasgateSmsClient({ privateKey: 'pk', secretKey: 'sk' });
      await client.sendOtp('+85512345678', '123456');

      expect(hoisted.mockPost).toHaveBeenCalledWith(
        '/rest/send',
        expect.objectContaining({ content: expect.stringMatching(/^<#>/) }),
        expect.anything(),
      );
    });

    it('omits the hash suffix when no appHash is configured', async () => {
      hoisted.mockPost.mockResolvedValue({ data: {} });

      const client = new PlasgateSmsClient({ privateKey: 'pk', secretKey: 'sk' });
      await client.sendOtp('+85512345678', '123456');

      const content = hoisted.mockPost.mock.calls[0][1].content as string;
      expect(content).not.toContain('\n');
    });

    it('appends the app hash on its own trailing line when passed per-call', async () => {
      hoisted.mockPost.mockResolvedValue({ data: {} });

      const client = new PlasgateSmsClient({ privateKey: 'pk', secretKey: 'sk' });
      await client.sendOtp('+85512345678', '123456', 'FA+9qCX9VSu');

      const content = hoisted.mockPost.mock.calls[0][1].content as string;
      const lines = content.split('\n');
      expect(lines[lines.length - 1]).toBe('FA+9qCX9VSu');
    });

    it('returns success: true with the response data on a successful send', async () => {
      const responseData = { messageId: 'msg-1', to: '85512345678' };
      hoisted.mockPost.mockResolvedValue({ data: responseData });

      const client = new PlasgateSmsClient({ privateKey: 'pk', secretKey: 'sk' });
      const result = await client.sendOtp('+85512345678', '123456');

      expect(result).toEqual({ success: true, result: responseData });
    });

    it('returns success: false with the error message when axios throws with a response body', async () => {
      hoisted.mockPost.mockRejectedValue({
        response: { data: { message: 'INVALID_PRIVATE_KEY' } },
      });

      const client = new PlasgateSmsClient({ privateKey: 'bad', secretKey: 'bad' });
      const result = await client.sendOtp('+85512345678', '123456');

      expect(result).toEqual({ success: false, error: 'INVALID_PRIVATE_KEY' });
    });

    it('falls back to response.data.error when response.data.message is absent', async () => {
      hoisted.mockPost.mockRejectedValue({
        response: { data: { error: 'UNAUTHORIZED' } },
      });

      const client = new PlasgateSmsClient({ privateKey: 'bad', secretKey: 'bad' });
      const result = await client.sendOtp('+85512345678', '123456');

      expect(result).toEqual({ success: false, error: 'UNAUTHORIZED' });
    });

    it.each(['ECONNABORTED', 'ETIMEDOUT'])('reports OTP timeout for %s', async (code) => {
      hoisted.mockPost.mockRejectedValue({ code, message: 'timeout of 2500ms exceeded' });
      const client = new PlasgateSmsClient({ privateKey: 'pk', secretKey: 'sk' });
      const result = await client.sendOtp('+85512345678', '123456');

      expect(result).toEqual({ success: false, error: 'OTP timeout error' });
    });

    it('falls back to error.message when no response body is present', async () => {
      hoisted.mockPost.mockRejectedValue(new Error('network timeout'));

      const client = new PlasgateSmsClient({ privateKey: 'pk', secretKey: 'sk' });
      const result = await client.sendOtp('+85512345678', '123456');

      expect(result).toEqual({ success: false, error: 'network timeout' });
    });

    it('falls back to a generic message when no error details are available', async () => {
      hoisted.mockPost.mockRejectedValue({});

      const client = new PlasgateSmsClient({ privateKey: 'pk', secretKey: 'sk' });
      const result = await client.sendOtp('+85512345678', '123456');

      expect(result).toEqual({ success: false, error: 'Unknown SMS Gateway error' });
    });

    it('treats a 203 response as a failure — Plasgate rejects credentials with 203, not 4xx', async () => {
      hoisted.mockPost.mockResolvedValue({
        status: 203,
        data: { message: '203 Non-Authoritative Information' },
      });

      const client = new PlasgateSmsClient({ privateKey: 'pk', secretKey: 'wrong' });
      const result = await client.sendOtp('+85512345678', '123456');

      expect(result.success).toBe(false);
    });

    it('flattens Plasgate field errors returned as an object', async () => {
      hoisted.mockPost.mockRejectedValue({
        response: { status: 400, data: { message: { to: 'Invalid phone number' } } },
      });

      const client = new PlasgateSmsClient({ privateKey: 'pk', secretKey: 'sk' });
      const result = await client.sendOtp('+85512345678', '123456');

      expect(result).toEqual({ success: false, error: 'to: Invalid phone number' });
    });

    it('joins multiple field errors', async () => {
      hoisted.mockPost.mockRejectedValue({
        response: { data: { message: { to: 'Invalid phone number', sender: 'Invalid sender' } } },
      });

      const client = new PlasgateSmsClient({ privateKey: 'pk', secretKey: 'sk' });
      const result = await client.sendOtp('+85512345678', '123456');

      expect(result).toEqual({
        success: false,
        error: 'to: Invalid phone number; sender: Invalid sender',
      });
    });

    it('JSON-stringifies a field error detail that is not itself a string', async () => {
      hoisted.mockPost.mockRejectedValue({
        response: { data: { message: { to: ['Invalid phone number', 'too short'] } } },
      });

      const client = new PlasgateSmsClient({ privateKey: 'pk', secretKey: 'sk' });
      const result = await client.sendOtp('+85512345678', '123456');

      expect(result).toEqual({
        success: false,
        error: `to: ${JSON.stringify(['Invalid phone number', 'too short'])}`,
      });
    });

    it('falls back to the generic message when the raw error is neither a string nor an object', async () => {
      hoisted.mockPost.mockRejectedValue({ response: { data: { message: 12345 } } });

      const client = new PlasgateSmsClient({ privateKey: 'pk', secretKey: 'sk' });
      const result = await client.sendOtp('+85512345678', '123456');

      expect(result).toEqual({ success: false, error: 'Unknown SMS Gateway error' });
    });

    it('falls back to a generic message when the error object is empty', async () => {
      hoisted.mockPost.mockRejectedValue({ response: { data: { message: {} } } });

      const client = new PlasgateSmsClient({ privateKey: 'pk', secretKey: 'sk' });
      const result = await client.sendOtp('+85512345678', '123456');

      expect(result).toEqual({ success: false, error: 'Unknown SMS Gateway error' });
    });

    it('defaults to English content when no language is passed', async () => {
      hoisted.mockPost.mockResolvedValue({ data: {} });

      const client = new PlasgateSmsClient({ privateKey: 'pk', secretKey: 'sk' });
      await client.sendOtp('+85512345678', '123456');

      const content = hoisted.mockPost.mock.calls[0][1].content as string;
      expect(content).toContain('Your phone number verification code is 123456');
    });

    it('sends Khmer content and still embeds the code when lang is "km"', async () => {
      hoisted.mockPost.mockResolvedValue({ data: {} });

      const client = new PlasgateSmsClient({ privateKey: 'pk', secretKey: 'sk' });
      await client.sendOtp('+85512345678', '123456', undefined, Language.KM);

      const content = hoisted.mockPost.mock.calls[0][1].content as string;
      expect(content).toContain('123456');
      expect(content).toMatch(/^<#>/);
      expect(content).not.toContain('Your phone number verification code');
    });

    it('still appends the app hash on its own trailing line for Khmer content', async () => {
      hoisted.mockPost.mockResolvedValue({ data: {} });

      const client = new PlasgateSmsClient({ privateKey: 'pk', secretKey: 'sk' });
      await client.sendOtp('+85512345678', '123456', 'FA+9qCX9VSu', Language.KM);

      const content = hoisted.mockPost.mock.calls[0][1].content as string;
      const lines = content.split('\n');
      expect(lines[lines.length - 1]).toBe('FA+9qCX9VSu');
    });

    it('warns when the appHash-appended OTP content exceeds the 250-byte SMS Retriever limit', async () => {
      hoisted.mockPost.mockResolvedValue({ status: 200, data: { to: '+85512345678' } });
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

      const client = new PlasgateSmsClient({ privateKey: 'pk', secretKey: 'sk' });
      await client.sendOtp('+85512345678', '123456', 'a'.repeat(170));

      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('exceeds the 250-byte'));
      warnSpy.mockRestore();
    });

    it('does not warn when the English content with a real appHash is under the 250-byte limit', async () => {
      hoisted.mockPost.mockResolvedValue({ status: 200, data: { to: '+85512345678' } });
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

      const client = new PlasgateSmsClient({ privateKey: 'pk', secretKey: 'sk' });
      await client.sendOtp('+85512345678', '123456', 'FA+9qCX9VSu');

      expect(warnSpy).not.toHaveBeenCalled();
      warnSpy.mockRestore();
    });

    it('does not warn when the Khmer content with a real appHash is under the 250-byte limit', async () => {
      hoisted.mockPost.mockResolvedValue({ status: 200, data: { to: '+85512345678' } });
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

      const client = new PlasgateSmsClient({ privateKey: 'pk', secretKey: 'sk' });
      await client.sendOtp('+85512345678', '123456', 'FA+9qCX9VSu', Language.KM);

      expect(warnSpy).not.toHaveBeenCalled();
      warnSpy.mockRestore();
    });
  });

  describe('send', () => {
    it('strips a leading + from the phone number', async () => {
      hoisted.mockPost.mockResolvedValue({ status: 200, data: { to: '85512345678' } });

      const client = new PlasgateSmsClient({ privateKey: 'pk', secretKey: 'sk' });
      await client.send('+85512345678', 'hello');

      expect(hoisted.mockPost).toHaveBeenCalledWith(
        '/rest/send',
        expect.objectContaining({ to: '85512345678', content: 'hello' }),
        expect.anything(),
      );
    });

    it('leaves a phone number without a leading + untouched', async () => {
      hoisted.mockPost.mockResolvedValue({ status: 200, data: { to: '85512345678' } });

      const client = new PlasgateSmsClient({ privateKey: 'pk', secretKey: 'sk' });
      await client.send('85512345678', 'hello');

      expect(hoisted.mockPost).toHaveBeenCalledWith(
        '/rest/send',
        expect.objectContaining({ to: '85512345678' }),
        expect.anything(),
      );
    });
  });
});
