import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({
  mockRepo: {
    create: vi.fn((x: unknown) => x),
    save: vi.fn(async (x: unknown) => x),
    findOne: vi.fn(),
    update: vi.fn(),
  },
  mockRedis: {
    set: vi.fn(async () => 'OK'),
    get: vi.fn(async (): Promise<string | null> => null),
    ttl: vi.fn(async (): Promise<number> => 60),
    del: vi.fn(async () => 1),
    getdel: vi.fn(async (): Promise<string | null> => null),
    type: vi.fn(async () => 'string'),
  },
  mockCheckSendAbility: vi.fn(),
  mockSendVerificationMessage: vi.fn(),
  mockCheckVerificationStatus: vi.fn(),
  mockSendOtp: vi.fn(),
}));

vi.mock('../../src/config', () => ({
  AppDataSource: { getRepository: vi.fn(() => hoisted.mockRepo) },
  getRedisClient: vi.fn(() => hoisted.mockRedis),
  TelegramGatewayClient: vi.fn().mockImplementation(function () {
    return {
      checkSendAbility: hoisted.mockCheckSendAbility,
      sendVerificationMessage: hoisted.mockSendVerificationMessage,
      checkVerificationStatus: hoisted.mockCheckVerificationStatus,
    };
  }),
  PlasgateSmsClient: vi.fn().mockImplementation(function () {
    return { sendOtp: hoisted.mockSendOtp };
  }),
}));

import { Channel, Language } from '../../src/enum';
import { MechanicOtpService } from '../../src/services/mechanicOtpService';

describe('MechanicOtpService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.mockRepo.create.mockImplementation((x: unknown) => x);
    hoisted.mockRepo.save.mockImplementation(async (x: unknown) => x);
    process.env.TELEGRAM_GATEWAY_TOKEN = 'tg-token';
    process.env.PLASGATE_PRIVATE_KEY = 'pk';
    process.env.PLASGATE_SECRET_KEY = 'sk';
    process.env.TELEGRAM_GATEWAY_TTL = '300';
    // Default: redis get returns null (no active OTP)
    hoisted.mockRedis.get.mockResolvedValue(null);
    hoisted.mockRedis.ttl.mockResolvedValue(60);
    // Default: redis type returns 'string' so verifyOtp proceeds past the guard
    hoisted.mockRedis.type.mockResolvedValue('string');
    // Default: getdel delegates to get so SMS verify tests see the same data as get
    hoisted.mockRedis.getdel.mockImplementation(async (key: string) => hoisted.mockRedis.get(key));
  });

  describe('requestOtp — Telegram path', () => {
    it('falls back to SMS and logs a warning when sendVerificationMessage fails with a non-FLOOD_WAIT error', async () => {
      hoisted.mockSendVerificationMessage.mockResolvedValue({
        success: false,
        error: 'PHONE_NUMBER_INVALID',
      });
      hoisted.mockSendOtp.mockResolvedValue({ success: true, result: { to: '15551234567' } });
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const service = new MechanicOtpService();
      const result = await service.requestOtp('+15551234567', 'mech-1');

      expect(hoisted.mockSendOtp).toHaveBeenCalledWith(
        '+15551234567',
        expect.any(String),
        undefined,
        undefined,
      );
      expect(result.requestId).toBeDefined();
      expect(result.expiresAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('+15551234567'));
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('PHONE_NUMBER_INVALID'));
      warnSpy.mockRestore();
    });

    it('stringifies a non-Error rejection from the Telegram send before falling back to SMS', async () => {
      hoisted.mockSendVerificationMessage.mockRejectedValue('raw-thrown-value');
      hoisted.mockSendOtp.mockResolvedValue({ success: true, result: { to: '15551234567' } });
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const service = new MechanicOtpService();
      await service.requestOtp('+15551234567', 'mech-1');

      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('raw-thrown-value'));
      expect(hoisted.mockSendOtp).toHaveBeenCalled();
      warnSpy.mockRestore();
    });

    it('throws RATE_LIMITED (429) when Telegram returns FLOOD_WAIT > 60s and does NOT fall back to SMS', async () => {
      hoisted.mockSendVerificationMessage.mockResolvedValue({
        success: false,
        error: 'FLOOD_WAIT_61',
      });

      const service = new MechanicOtpService();
      await expect(service.requestOtp('+15551234567', 'mech-1')).rejects.toMatchObject({
        code: 'RATE_LIMITED',
        statusCode: 429,
        message: 'Too many OTP requests. Please wait 61 seconds before trying again.',
      });
      expect(hoisted.mockSendOtp).not.toHaveBeenCalled();
    });

    it('includes the correct wait time in the FLOOD_WAIT message', async () => {
      hoisted.mockSendVerificationMessage.mockResolvedValue({
        success: false,
        error: 'FLOOD_WAIT_90',
      });

      const service = new MechanicOtpService();
      await expect(service.requestOtp('+15551234567')).rejects.toMatchObject({
        message: 'Too many OTP requests. Please wait 90 seconds before trying again.',
      });
    });

    it('stores OTP state in Redis and returns the gateway request id', async () => {
      hoisted.mockSendVerificationMessage.mockResolvedValue({
        success: true,
        result: { request_id: 'req_123', phone_number: '+15551234567' },
      });

      const service = new MechanicOtpService();
      const result = await service.requestOtp('+15551234567', 'mech-1');

      expect(result.requestId).toBe('req_123');
      expect(result.expiresAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
      expect(hoisted.mockRedis.set).toHaveBeenCalledWith(
        'otp:req_123',
        expect.stringContaining('+15551234567'),
        'EX',
        300,
      );
      const otpCall = hoisted.mockRedis.set.mock.calls.find((c: unknown[]) =>
        (c[0] as string).startsWith('otp:req_123'),
      )!;
      const stored = JSON.parse(otpCall[1] as string);
      expect(stored.channel).toBe(Channel.OTP_TELEGRAM);
      expect(stored.smsCode).toBeUndefined();
      expect(hoisted.mockRepo.save).not.toHaveBeenCalled();
    });

    it('also writes the otp_active key for the phone', async () => {
      hoisted.mockSendVerificationMessage.mockResolvedValue({
        success: true,
        result: { request_id: 'req_123', phone_number: '+15551234567' },
      });

      const service = new MechanicOtpService();
      await service.requestOtp('+15551234567', 'mech-1');

      expect(hoisted.mockRedis.set).toHaveBeenCalledWith(
        'otp_active:+15551234567',
        'req_123',
        'EX',
        300,
      );
    });

    it('clamps TELEGRAM_GATEWAY_TTL to the 30-3600 second range', async () => {
      process.env.TELEGRAM_GATEWAY_TTL = '10';
      hoisted.mockSendVerificationMessage.mockResolvedValue({
        success: true,
        result: { request_id: 'req_low', phone_number: '+15551234567' },
      });

      const service = new MechanicOtpService();
      await service.requestOtp('+15551234567');

      expect(hoisted.mockSendVerificationMessage).toHaveBeenCalledWith(
        expect.objectContaining({ ttl: 30 }),
      );
    });

    it('clamps TELEGRAM_GATEWAY_TTL to the max 3600 seconds when set too high', async () => {
      process.env.TELEGRAM_GATEWAY_TTL = '999999';
      hoisted.mockSendVerificationMessage.mockResolvedValue({
        success: true,
        result: { request_id: 'req_high', phone_number: '+15551234567' },
      });

      const service = new MechanicOtpService();
      await service.requestOtp('+15551234567');

      expect(hoisted.mockSendVerificationMessage).toHaveBeenCalledWith(
        expect.objectContaining({ ttl: 3600 }),
      );
    });
  });

  describe('requestOtp — TEST MODE bypass', () => {
    afterEach(() => {
      delete process.env.TELEGRAM_GATEWAY_TEST;
    });

    it('bypasses the gateway entirely, stores a local mock OTP, and returns a telegram-channel result', async () => {
      process.env.TELEGRAM_GATEWAY_TEST = 'true';
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      const service = new MechanicOtpService();
      const result = await service.requestOtp('+15551234567', 'mech-1');

      expect(hoisted.mockSendVerificationMessage).not.toHaveBeenCalled();
      expect(hoisted.mockSendOtp).not.toHaveBeenCalled();
      expect(result.channel).toBe('telegram');
      expect(result.requestId).toBeDefined();
      expect(result.expiresAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);

      const otpCall = hoisted.mockRedis.set.mock.calls.find((c: unknown[]) =>
        (c[0] as string).startsWith('otp:'),
      )!;
      const stored = JSON.parse(otpCall[1] as string);
      expect(stored.smsCode).toBe('12345');
      expect(stored.channel).toBe(Channel.OTP_TELEGRAM);
      expect(hoisted.mockRedis.set).toHaveBeenCalledWith(
        'otp_active:+15551234567',
        result.requestId,
        'EX',
        300,
      );
      expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('TEST MODE'));
      logSpy.mockRestore();
    });

    it('invalidates any previously active OTP for the phone before storing the new one', async () => {
      process.env.TELEGRAM_GATEWAY_TEST = 'true';
      hoisted.mockRedis.get.mockResolvedValue('old-req-id');
      vi.spyOn(console, 'log').mockImplementation(() => {});

      const service = new MechanicOtpService();
      await service.requestOtp('+15551234567', 'mech-1');

      expect(hoisted.mockRedis.del).toHaveBeenCalledWith('otp:old-req-id');
      expect(hoisted.mockRedis.del).toHaveBeenCalledWith('otp_active:+15551234567');
    });
  });

  describe('requestOtp — Telegram FLOOD_WAIT <= 60s retry path', () => {
    let setTimeoutSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      // Run the retry delay synchronously so these tests don't sleep in real time.
      setTimeoutSpy = vi.spyOn(global, 'setTimeout').mockImplementation(((fn: () => void) => {
        fn();
        return 0 as unknown as NodeJS.Timeout;
      }) as unknown as typeof setTimeout);
    });

    afterEach(() => {
      setTimeoutSpy.mockRestore();
    });

    it('retries once after a short FLOOD_WAIT and succeeds via Telegram again', async () => {
      hoisted.mockSendVerificationMessage
        .mockResolvedValueOnce({ success: false, error: 'FLOOD_WAIT_5' })
        .mockResolvedValueOnce({
          success: true,
          result: { request_id: 'req_after_retry', phone_number: '+15551234567' },
        });
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const service = new MechanicOtpService();
      const result = await service.requestOtp('+15551234567', 'mech-1');

      expect(hoisted.mockSendVerificationMessage).toHaveBeenCalledTimes(2);
      expect(result.requestId).toBe('req_after_retry');
      expect(result.channel).toBe('telegram');
      expect(hoisted.mockSendOtp).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('retrying after delay'));
      warnSpy.mockRestore();
    });

    it('falls back to SMS when the retry after a short FLOOD_WAIT also fails', async () => {
      hoisted.mockSendVerificationMessage
        .mockResolvedValueOnce({ success: false, error: 'FLOOD_WAIT_5' })
        .mockResolvedValueOnce({ success: false, error: 'FLOOD_WAIT_5' });
      hoisted.mockSendOtp.mockResolvedValue({ success: true, result: { to: '15551234567' } });
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const service = new MechanicOtpService();
      const result = await service.requestOtp('+15551234567', 'mech-1');

      expect(hoisted.mockSendVerificationMessage).toHaveBeenCalledTimes(2);
      expect(hoisted.mockSendOtp).toHaveBeenCalled();
      expect(result.channel).toBe('sms');
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('retry failed'));
      warnSpy.mockRestore();
    });

    it('stringifies a non-Error rejection from the retry attempt itself', async () => {
      hoisted.mockSendVerificationMessage
        .mockResolvedValueOnce({ success: false, error: 'FLOOD_WAIT_5' })
        .mockRejectedValueOnce('retry-raw-error');
      hoisted.mockSendOtp.mockResolvedValue({ success: true, result: { to: '15551234567' } });
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const service = new MechanicOtpService();
      const result = await service.requestOtp('+15551234567', 'mech-1');

      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('retry-raw-error'));
      expect(result.channel).toBe('sms');
      warnSpy.mockRestore();
    });
  });

  describe('requestOtp — SMS fallback path', () => {
    beforeEach(() => {
      // Trigger SMS fallback by making the Telegram send fail
      hoisted.mockSendVerificationMessage.mockResolvedValue({
        success: false,
        error: 'NO_TELEGRAM_ACCOUNT',
      });
    });

    it('sends via SMS when Telegram send fails', async () => {
      hoisted.mockSendOtp.mockResolvedValue({ success: true, result: { to: '15551234567' } });

      const service = new MechanicOtpService();
      await service.requestOtp('+15551234567', 'mech-1');

      expect(hoisted.mockSendOtp).toHaveBeenCalledWith(
        '+15551234567',
        expect.any(String),
        undefined,
        undefined,
      );
    });

    it('returns RATE_LIMITED without calling SMS when the phone is cooling down', async () => {
      hoisted.mockRedis.set.mockResolvedValueOnce(null);
      hoisted.mockRedis.ttl.mockResolvedValue(42);
      hoisted.mockSendVerificationMessage.mockResolvedValue({
        success: false,
        error: 'NO_TELEGRAM_ACCOUNT',
      });

      const service = new MechanicOtpService();
      await expect(service.requestOtp('+15551234567', 'mech-1')).rejects.toMatchObject({
        code: 'RATE_LIMITED',
        statusCode: 429,
        message: 'Too many OTP requests. Please wait 42 seconds before trying again.',
      });

      expect(hoisted.mockSendOtp).not.toHaveBeenCalled();
      expect(hoisted.mockRedis.ttl).toHaveBeenCalledWith('otp_sms_cooldown:+15551234567');
    });

    it('logs a warning that includes the phone and error reason when Telegram send fails', async () => {
      hoisted.mockSendOtp.mockResolvedValue({ success: true, result: { to: '15551234567' } });
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const service = new MechanicOtpService();
      await service.requestOtp('+15551234567', 'mech-1');

      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('+15551234567'));
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('NO_TELEGRAM_ACCOUNT'));
      warnSpy.mockRestore();
    });

    it('stores channel: OTP_SMS and the generated code in Redis', async () => {
      hoisted.mockSendOtp.mockResolvedValue({ success: true, result: { to: '15551234567' } });

      const service = new MechanicOtpService();
      const result = await service.requestOtp('+15551234567', 'mech-1');

      const otpSetCall = hoisted.mockRedis.set.mock.calls.find((c: unknown[]) =>
        (c[0] as string).startsWith('otp:'),
      )!;
      const [redisKey, redisValue, , ttl] = otpSetCall;
      const stored = JSON.parse(redisValue as string);

      expect(stored.channel).toBe(Channel.OTP_SMS);
      expect(stored.smsCode).toMatch(/^\d{6}$/);
      expect(stored.phone).toBe('+15551234567');
      expect(stored.mechanicId).toBe('mech-1');
      expect(redisKey as string).toMatch(/^otp:/);
      expect(ttl).toBe(300);

      expect(result.requestId).toMatch(/^\d{15}$/);
      expect(result.expiresAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    });

    it('also writes the otp_active key for the phone on SMS path', async () => {
      hoisted.mockSendOtp.mockResolvedValue({ success: true, result: { to: '15551234567' } });

      const service = new MechanicOtpService();
      const result = await service.requestOtp('+15551234567', 'mech-1');

      expect(hoisted.mockRedis.set).toHaveBeenCalledWith(
        'otp_active:+15551234567',
        result.requestId,
        'EX',
        300,
      );
    });

    it('throws SMS_GATEWAY_ERROR when the SMS send fails', async () => {
      hoisted.mockSendOtp.mockResolvedValue({ success: false, error: 'INVALID_PRIVATE_KEY' });

      const service = new MechanicOtpService();
      await expect(service.requestOtp('+15551234567')).rejects.toMatchObject({
        code: 'SMS_GATEWAY_ERROR',
        statusCode: 502,
        message: 'INVALID_PRIVATE_KEY',
      });
    });

    it('falls back to a generic message when the SMS send fails without an error string', async () => {
      hoisted.mockSendOtp.mockResolvedValue({ success: false });

      const service = new MechanicOtpService();
      await expect(service.requestOtp('+15551234567')).rejects.toMatchObject({
        code: 'SMS_GATEWAY_ERROR',
        statusCode: 502,
        message: 'Failed to send SMS verification code',
      });
    });

    it('passes lang through to the SMS client when Telegram fails', async () => {
      hoisted.mockSendOtp.mockResolvedValue({ success: true, result: { to: '15551234567' } });

      const service = new MechanicOtpService();
      await service.requestOtp('+15551234567', 'mech-1', undefined, Language.KM);

      expect(hoisted.mockSendOtp).toHaveBeenCalledWith(
        '+15551234567',
        expect.any(String),
        undefined,
        Language.KM,
      );
    });

    it('generates a different 6-digit code on each call', async () => {
      hoisted.mockSendOtp.mockResolvedValue({ success: true, result: { to: '15551234567' } });

      const service = new MechanicOtpService();
      await service.requestOtp('+15551234567');
      await service.requestOtp('+15551234567');

      const otpCalls = hoisted.mockRedis.set.mock.calls.filter((c: unknown[]) =>
        (c[0] as string).startsWith('otp:'),
      );
      const code1 = JSON.parse(otpCalls[0][1] as string).smsCode;
      const code2 = JSON.parse(otpCalls[1][1] as string).smsCode;
      expect(code1).toMatch(/^\d{6}$/);
      expect(code2).toMatch(/^\d{6}$/);
    });
  });

  // Regression coverage: this specific error string takes a different code
  // path than the generic fallback above (an early return, before the
  // shared `else` branch), and previously dropped `appHash`/`lang` on the
  // floor because that early return never forwarded them.
  describe('requestOtp — PHONE_NUMBER_NOT_AVAILABLE fallback path', () => {
    beforeEach(() => {
      hoisted.mockSendVerificationMessage.mockResolvedValue({
        success: false,
        error: 'PHONE_NUMBER_NOT_AVAILABLE',
      });
    });

    it('passes appHash and lang through to the SMS client', async () => {
      hoisted.mockSendOtp.mockResolvedValue({ success: true, result: { to: '15551234567' } });

      const service = new MechanicOtpService();
      await service.requestOtp('+15551234567', 'mech-1', 'FA+9qCX9VSu', Language.KM);

      expect(hoisted.mockSendOtp).toHaveBeenCalledWith(
        '+15551234567',
        expect.any(String),
        'FA+9qCX9VSu',
        Language.KM,
      );
    });
  });

  describe('OTP timeouts', () => {
    it.each(['requestOtp', 'resendOtp'] as const)(
      'uses SMS when Telegram times out during %s',
      async (method) => {
        hoisted.mockSendVerificationMessage.mockResolvedValueOnce({
          success: false,
          error: 'OTP timeout error',
        });
        hoisted.mockSendOtp.mockResolvedValueOnce({ success: true, result: { to: '15551234567' } });

        const result = await new MechanicOtpService()[method]('+15551234567');

        expect(result.channel).toBe('sms');
        expect(hoisted.mockSendVerificationMessage).toHaveBeenCalledTimes(1);
        expect(hoisted.mockSendOtp).toHaveBeenCalledTimes(1);
      },
    );

    it.each(['requestOtp', 'resendOtp', 'sendSmsOtp'] as const)(
      'reports the SMS timeout during %s without storing a new OTP',
      async (method) => {
        const timeout = { success: false, error: 'OTP timeout error' };
        hoisted.mockSendVerificationMessage.mockResolvedValue(timeout);
        hoisted.mockSendOtp.mockResolvedValueOnce(timeout);

        await expect(new MechanicOtpService()[method]('+15551234567')).rejects.toMatchObject({
          statusCode: 502,
          code: 'SMS_GATEWAY_ERROR',
          message: 'OTP timeout error',
        });
        expect(hoisted.mockSendOtp).toHaveBeenCalledTimes(1);
        expect(hoisted.mockRedis.set.mock.calls).not.toContainEqual(
          expect.arrayContaining([expect.stringMatching(/^otp(_active)?:/)]),
        );
      },
    );
  });

  describe('sendSmsOtp', () => {
    it('sends SMS directly and returns a requestId', async () => {
      hoisted.mockSendOtp.mockResolvedValue({ success: true, result: { to: '15551234567' } });

      const service = new MechanicOtpService();
      const result = await service.sendSmsOtp('+15551234567', 'mech-1');

      expect(hoisted.mockSendOtp).toHaveBeenCalledWith(
        '+15551234567',
        expect.any(String),
        undefined,
        undefined,
      );
      expect(result.requestId).toMatch(/^\d{15}$/);
      expect(result.channel).toBe('sms');
    });

    it('passes the appHash through to the SMS client when provided', async () => {
      hoisted.mockSendOtp.mockResolvedValue({ success: true, result: { to: '15551234567' } });

      const service = new MechanicOtpService();
      await service.sendSmsOtp('+15551234567', 'mech-1', 'app-hash-value');

      expect(hoisted.mockSendOtp).toHaveBeenCalledWith(
        '+15551234567',
        expect.any(String),
        'app-hash-value',
        undefined,
      );
    });

    it('passes lang through to the SMS client', async () => {
      hoisted.mockSendOtp.mockResolvedValue({ success: true, result: { to: '15551234567' } });

      const service = new MechanicOtpService();
      await service.sendSmsOtp('+15551234567', 'mech-1', undefined, Language.KM);

      expect(hoisted.mockSendOtp).toHaveBeenCalledWith(
        '+15551234567',
        expect.any(String),
        undefined,
        Language.KM,
      );
    });
  });

  describe('resendOtp', () => {
    it('invalidates the previous OTP and sends a new Telegram OTP', async () => {
      hoisted.mockRedis.get.mockResolvedValue('old-req-id');
      hoisted.mockSendVerificationMessage.mockResolvedValue({
        success: true,
        result: { request_id: 'new-req-id', phone_number: '+15551234567' },
      });

      const service = new MechanicOtpService();
      const result = await service.resendOtp('+15551234567', 'mech-1');

      expect(hoisted.mockRedis.del).toHaveBeenCalledWith('otp:old-req-id');
      expect(hoisted.mockRedis.del).toHaveBeenCalledWith('otp_active:+15551234567');
      expect(result.requestId).toBe('new-req-id');
      expect(result.channel).toBe('telegram');
    });

    it('falls back to SMS when the phone has no Telegram account', async () => {
      hoisted.mockRedis.get.mockResolvedValue('old-req-id');
      hoisted.mockSendVerificationMessage.mockResolvedValue({
        success: false,
        error: 'PHONE_NUMBER_NOT_AVAILABLE',
      });
      hoisted.mockSendOtp.mockResolvedValue({ success: true, result: { to: '15551234567' } });

      const service = new MechanicOtpService();
      const result = await service.resendOtp('+15551234567', 'mech-1');

      expect(hoisted.mockSendOtp).toHaveBeenCalled();
      expect(result.channel).toBe('sms');
    });

    it('passes lang through to the SMS fallback', async () => {
      hoisted.mockRedis.get.mockResolvedValue('old-req-id');
      hoisted.mockSendVerificationMessage.mockResolvedValue({
        success: false,
        error: 'PHONE_NUMBER_NOT_AVAILABLE',
      });
      hoisted.mockSendOtp.mockResolvedValue({ success: true, result: { to: '15551234567' } });

      const service = new MechanicOtpService();
      await service.resendOtp('+15551234567', 'mech-1', undefined, Language.KM);

      expect(hoisted.mockSendOtp).toHaveBeenCalledWith(
        '+15551234567',
        expect.any(String),
        undefined,
        Language.KM,
      );
    });

    it('passes appHash through to the SMS fallback', async () => {
      hoisted.mockRedis.get.mockResolvedValue('old-req-id');
      hoisted.mockSendVerificationMessage.mockResolvedValue({
        success: false,
        error: 'PHONE_NUMBER_NOT_AVAILABLE',
      });
      hoisted.mockSendOtp.mockResolvedValue({ success: true, result: { to: '15551234567' } });

      const service = new MechanicOtpService();
      await service.resendOtp('+15551234567', 'mech-1', 'FA+9qCX9VSu');

      expect(hoisted.mockSendOtp).toHaveBeenCalledWith(
        '+15551234567',
        expect.any(String),
        'FA+9qCX9VSu',
        undefined,
      );
    });

    it('falls back to SMS when the Telegram gateway send fails for another reason', async () => {
      hoisted.mockRedis.get.mockResolvedValue('old-req-id');
      hoisted.mockSendVerificationMessage.mockResolvedValue({
        success: false,
        error: 'PHONE_NUMBER_INVALID',
      });
      hoisted.mockSendOtp.mockResolvedValue({ success: true, result: { to: '15551234567' } });

      const service = new MechanicOtpService();
      const result = await service.resendOtp('+15551234567', 'mech-1');

      expect(hoisted.mockSendOtp).toHaveBeenCalled();
      expect(result.channel).toBe('sms');
    });

    it('falls back to a generic message when the SMS gateway send fails without an error string', async () => {
      hoisted.mockSendVerificationMessage.mockResolvedValue({
        success: false,
        error: 'PHONE_NUMBER_NOT_AVAILABLE',
      });
      hoisted.mockSendOtp.mockResolvedValue({ success: false });

      const service = new MechanicOtpService();
      await expect(service.resendOtp('+15551234567', 'mech-1')).rejects.toMatchObject({
        code: 'SMS_GATEWAY_ERROR',
        statusCode: 502,
        message: 'Failed to send SMS verification code',
      });
    });
  });

  describe('verifyOtp — Telegram channel', () => {
    it('returns an error when the request id is not in Redis', async () => {
      hoisted.mockRedis.get.mockResolvedValue(null);

      const service = new MechanicOtpService();
      const result = await service.verifyOtp('req_missing', '123456');

      expect(result).toMatchObject({ verified: false, error: 'OTP request not found or expired' });
      expect(hoisted.mockCheckVerificationStatus).not.toHaveBeenCalled();
    });

    it('returns an error when resolving by phone finds no active request id', async () => {
      hoisted.mockRedis.get.mockResolvedValue(null);

      const service = new MechanicOtpService();
      const result = await service.verifyOtp('+15551234567', '123456', { fromPhone: true });

      expect(result).toMatchObject({ verified: false, error: 'OTP request not found or expired' });
      expect(hoisted.mockRedis.get).toHaveBeenCalledWith('otp_active:+15551234567');
      expect(hoisted.mockRedis.type).not.toHaveBeenCalled();
    });

    it('returns an error when the redis key exists but is not a plain string (already consumed/expired type)', async () => {
      hoisted.mockRedis.get.mockResolvedValue('req_1');
      hoisted.mockRedis.type.mockResolvedValue('none');

      const service = new MechanicOtpService();
      const result = await service.verifyOtp('req_1', '123456');

      expect(result).toMatchObject({ verified: false, error: 'OTP request not found or expired' });
      expect(hoisted.mockCheckVerificationStatus).not.toHaveBeenCalled();
    });

    it('returns an error when the peeked redis value is falsy despite the type check passing', async () => {
      hoisted.mockRedis.get.mockResolvedValueOnce(null);
      hoisted.mockRedis.type.mockResolvedValue('string');

      const service = new MechanicOtpService();
      const result = await service.verifyOtp('req_1', '123456');

      expect(result).toMatchObject({ verified: false, error: 'OTP request not found or expired' });
    });

    it('throws an AuthError when the gateway check fails', async () => {
      hoisted.mockRedis.get.mockResolvedValue(
        JSON.stringify({ phone: '+15551234567', channel: Channel.OTP_TELEGRAM }),
      );
      hoisted.mockCheckVerificationStatus.mockResolvedValue({
        success: false,
        error: 'REQUEST_NOT_FOUND',
      });

      const service = new MechanicOtpService();
      await expect(service.verifyOtp('req_1', '123456')).rejects.toMatchObject({
        code: 'TELEGRAM_GATEWAY_ERROR',
        statusCode: 502,
        message: 'REQUEST_NOT_FOUND',
      });
    });

    it('falls back to a generic message when the gateway check fails without an error string', async () => {
      hoisted.mockRedis.get.mockResolvedValue(
        JSON.stringify({ phone: '+15551234567', channel: Channel.OTP_TELEGRAM }),
      );
      hoisted.mockCheckVerificationStatus.mockResolvedValue({ success: false });

      const service = new MechanicOtpService();
      await expect(service.verifyOtp('req_1', '123456')).rejects.toMatchObject({
        code: 'TELEGRAM_GATEWAY_ERROR',
        statusCode: 502,
        message: 'Failed to verify code',
      });
    });

    it('maps a missing verification_status.status to a generic "Verification failed" error', async () => {
      hoisted.mockRedis.get.mockResolvedValue(
        JSON.stringify({ phone: '+15551234567', channel: Channel.OTP_TELEGRAM }),
      );
      hoisted.mockCheckVerificationStatus.mockResolvedValue({
        success: true,
        result: {},
      });

      const service = new MechanicOtpService();
      const result = await service.verifyOtp('req_1', '123456');

      expect(result).toMatchObject({ verified: false, error: 'Verification failed' });
    });

    it('maps an unrecognized (but present) verification status to a generic "Verification failed" error', async () => {
      hoisted.mockRedis.get.mockResolvedValue(
        JSON.stringify({ phone: '+15551234567', channel: Channel.OTP_TELEGRAM }),
      );
      hoisted.mockCheckVerificationStatus.mockResolvedValue({
        success: true,
        result: { verification_status: { status: 'something_unrecognized', updated_at: 0 } },
      });

      const service = new MechanicOtpService();
      const result = await service.verifyOtp('req_1', '123456');

      expect(result).toMatchObject({ verified: false, error: 'Verification failed' });
    });

    it('maps a non-valid verification status to a friendly error', async () => {
      hoisted.mockRedis.get.mockResolvedValue(
        JSON.stringify({ phone: '+15551234567', channel: Channel.OTP_TELEGRAM }),
      );
      hoisted.mockCheckVerificationStatus.mockResolvedValue({
        success: true,
        result: { verification_status: { status: 'code_invalid', updated_at: 0 } },
      });

      const service = new MechanicOtpService();
      const result = await service.verifyOtp('req_1', '000000');

      expect(result).toMatchObject({ verified: false, error: 'Invalid verification code' });
      expect(hoisted.mockRedis.del).not.toHaveBeenCalled();
    });

    it('maps code_max_attempts_exceeded to the friendly "too many attempts" message', async () => {
      hoisted.mockRedis.get.mockResolvedValue(
        JSON.stringify({ phone: '+15551234567', channel: Channel.OTP_TELEGRAM }),
      );
      hoisted.mockCheckVerificationStatus.mockResolvedValue({
        success: true,
        result: { verification_status: { status: 'code_max_attempts_exceeded', updated_at: 0 } },
      });

      const service = new MechanicOtpService();
      const result = await service.verifyOtp('req_1', '000000');

      expect(result).toMatchObject({
        verified: false,
        error: 'Too many attempts, request a new code',
      });
    });

    it('maps expired to the friendly "OTP expired" message', async () => {
      hoisted.mockRedis.get.mockResolvedValue(
        JSON.stringify({ phone: '+15551234567', channel: Channel.OTP_TELEGRAM }),
      );
      hoisted.mockCheckVerificationStatus.mockResolvedValue({
        success: true,
        result: { verification_status: { status: 'expired', updated_at: 0 } },
      });

      const service = new MechanicOtpService();
      const result = await service.verifyOtp('req_1', '000000');

      expect(result).toMatchObject({ verified: false, error: 'OTP expired' });
    });

    it('deletes both OTP keys, writes an audit record, and returns verified on code_valid', async () => {
      hoisted.mockRedis.get.mockResolvedValue(
        JSON.stringify({
          phone: '+15551234567',
          mechanicId: 'mech-1',
          channel: Channel.OTP_TELEGRAM,
        }),
      );
      hoisted.mockCheckVerificationStatus.mockResolvedValue({
        success: true,
        result: { verification_status: { status: 'code_valid', updated_at: 0 } },
      });

      const service = new MechanicOtpService();
      const before = Date.now();
      const result = await service.verifyOtp('req_1', '123456');

      expect(result.verified).toBe(true);
      expect(result.otpToken).toBeTypeOf('string');
      expect(result.otpToken).not.toBe('req_1');
      expect(result.phone).toBe('+15551234567');
      expect(result.channel).toBe(Channel.OTP_TELEGRAM);
      expect(hoisted.mockRedis.del).toHaveBeenCalledWith('otp:req_1');
      expect(hoisted.mockRedis.del).toHaveBeenCalledWith('otp_active:+15551234567');
      expect(hoisted.mockRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          mechanicId: 'mech-1',
          channel: Channel.OTP_TELEGRAM,
          verified: true,
          otpToken: result.otpToken,
          expiresAt: expect.any(Date),
        }),
      );
      const created = hoisted.mockRepo.create.mock.calls[0][0] as any;
      const expMs = created.expiresAt.getTime() - before;
      expect(expMs).toBeGreaterThan(29 * 60 * 1000);
      expect(expMs).toBeLessThanOrEqual(30 * 60 * 1000 + 1000);
      expect(hoisted.mockRepo.save).toHaveBeenCalled();
    });
  });

  describe('verifyOtp — Telegram channel, TEST MODE local code (no gateway call)', () => {
    it('verifies against the locally stored smsCode without calling the Telegram gateway', async () => {
      hoisted.mockRedis.get.mockResolvedValue(
        JSON.stringify({
          phone: '+15551234567',
          mechanicId: 'mech-1',
          channel: Channel.OTP_TELEGRAM,
          smsCode: '12345',
        }),
      );

      const service = new MechanicOtpService();
      const result = await service.verifyOtp('req_1', '12345');

      expect(result.verified).toBe(true);
      expect(hoisted.mockCheckVerificationStatus).not.toHaveBeenCalled();
      expect(hoisted.mockRedis.del).toHaveBeenCalledWith('otp:req_1');
    });

    it('rejects a mismatched code without deleting the key or calling the gateway', async () => {
      hoisted.mockRedis.get.mockResolvedValue(
        JSON.stringify({
          phone: '+15551234567',
          mechanicId: 'mech-1',
          channel: Channel.OTP_TELEGRAM,
          smsCode: '12345',
        }),
      );

      const service = new MechanicOtpService();
      const result = await service.verifyOtp('req_1', '00000');

      expect(result).toMatchObject({ verified: false, error: 'Invalid verification code' });
      expect(hoisted.mockCheckVerificationStatus).not.toHaveBeenCalled();
      expect(hoisted.mockRedis.del).not.toHaveBeenCalledWith('otp:req_1');
    });
  });

  describe('verifyOtp — SMS channel', () => {
    const smsRedisData = (smsCode: string) =>
      JSON.stringify({
        phone: '+15551234567',
        mechanicId: 'mech-1',
        channel: Channel.OTP_SMS,
        smsCode,
      });

    it('returns verified: true, atomically consumes OTP key, deletes active key, and writes audit record when code matches', async () => {
      hoisted.mockRedis.get.mockResolvedValue(smsRedisData('123456'));

      const service = new MechanicOtpService();
      const before = Date.now();
      const result = await service.verifyOtp('req_sms', '123456');

      expect(result.verified).toBe(true);
      expect(result.otpToken).toBeTypeOf('string');
      // SMS path uses getdel (atomic consume) for the OTP key, not del
      expect(hoisted.mockRedis.getdel).toHaveBeenCalledWith('otp:req_sms');
      expect(hoisted.mockRedis.del).toHaveBeenCalledWith('otp_active:+15551234567');
      expect(hoisted.mockCheckVerificationStatus).not.toHaveBeenCalled();
      expect(hoisted.mockRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          mechanicId: 'mech-1',
          channel: Channel.OTP_SMS,
          verified: true,
          otpToken: result.otpToken,
          expiresAt: expect.any(Date),
        }),
      );
      const created = hoisted.mockRepo.create.mock.calls[0][0] as any;
      const expMs = created.expiresAt.getTime() - before;
      expect(expMs).toBeGreaterThan(29 * 60 * 1000);
      expect(expMs).toBeLessThanOrEqual(30 * 60 * 1000 + 1000);
    });

    it('returns verified: false when the submitted code does not match', async () => {
      hoisted.mockRedis.get.mockResolvedValue(smsRedisData('123456'));

      const service = new MechanicOtpService();
      const result = await service.verifyOtp('req_sms', '999999');

      expect(result).toMatchObject({ verified: false, error: 'Invalid verification code' });
      expect(hoisted.mockRedis.del).not.toHaveBeenCalled();
      expect(hoisted.mockRepo.save).not.toHaveBeenCalled();
    });

    it('does not call the Telegram gateway for SMS channel verification', async () => {
      hoisted.mockRedis.get.mockResolvedValue(smsRedisData('123456'));

      const service = new MechanicOtpService();
      await service.verifyOtp('req_sms', '123456');

      expect(hoisted.mockCheckVerificationStatus).not.toHaveBeenCalled();
    });

    it('returns verified: false when the Redis data has no smsCode', async () => {
      hoisted.mockRedis.get.mockResolvedValue(
        JSON.stringify({ phone: '+15551234567', channel: Channel.OTP_SMS }),
      );

      const service = new MechanicOtpService();
      const result = await service.verifyOtp('req_sms', '123456');

      expect(result).toMatchObject({ verified: false, error: 'Invalid verification code' });
    });

    it('returns an error when the key was already consumed by a concurrent request (getdel races the peek)', async () => {
      hoisted.mockRedis.get.mockResolvedValue(smsRedisData('123456'));
      hoisted.mockRedis.getdel.mockResolvedValueOnce(null);

      const service = new MechanicOtpService();
      const result = await service.verifyOtp('req_sms', '123456');

      expect(result).toMatchObject({ verified: false, error: 'OTP request not found or expired' });
      expect(hoisted.mockRepo.save).not.toHaveBeenCalled();
    });

    it('resolves the requestId from the phone via otp_active when fromPhone is true', async () => {
      hoisted.mockRedis.get.mockImplementation(async (key: string) => {
        if (key === 'otp_active:+15551234567') return 'req_sms';
        if (key === 'otp:req_sms') return smsRedisData('123456');
        return null;
      });

      const service = new MechanicOtpService();
      const result = await service.verifyOtp('+15551234567', '123456', { fromPhone: true });

      expect(result.verified).toBe(true);
    });
  });

  describe('fixed-OTP phone (+855 66381142)', () => {
    const FIXED_VARIANTS = ['+85566381142', '+855 66381142', '855 66 381 142', '+855-66-381-142'];

    it.each(FIXED_VARIANTS)(
      'requestOtp(%s) skips Telegram and SMS and stores code 123456 under a generated requestId',
      async (phone) => {
        const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

        const service = new MechanicOtpService();
        const result = await service.requestOtp(phone, 'mech-1');

        expect(hoisted.mockSendVerificationMessage).not.toHaveBeenCalled();
        expect(hoisted.mockSendOtp).not.toHaveBeenCalled();
        expect(result.requestId).toMatch(/^\d{15}$/);
        expect(result.channel).toBe('telegram');
        expect(result.expiredCodeIn).toBe(300);
        expect(result.expiresAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);

        const otpCall = hoisted.mockRedis.set.mock.calls.find((c: unknown[]) =>
          (c[0] as string).startsWith('otp:'),
        )!;
        expect(otpCall[0]).toBe(`otp:${result.requestId}`);
        const stored = JSON.parse(otpCall[1] as string);
        expect(stored).toMatchObject({
          phone,
          mechanicId: 'mech-1',
          channel: Channel.OTP_TELEGRAM,
          smsCode: '123456',
        });
        expect(hoisted.mockRedis.set).toHaveBeenCalledWith(
          `otp_active:${phone}`,
          result.requestId,
          'EX',
          300,
        );
        logSpy.mockRestore();
      },
    );

    it('resendOtp also skips Telegram and SMS', async () => {
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      const service = new MechanicOtpService();
      const result = await service.resendOtp('+85566381142', 'mech-1');

      expect(hoisted.mockSendVerificationMessage).not.toHaveBeenCalled();
      expect(hoisted.mockSendOtp).not.toHaveBeenCalled();
      expect(result.requestId).toMatch(/^\d{15}$/);
      logSpy.mockRestore();
    });

    it('sendSmsOtp does not send an SMS for the fixed phone', async () => {
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      const service = new MechanicOtpService();
      const result = await service.sendSmsOtp('+85566381142', 'mech-1');

      expect(hoisted.mockSendOtp).not.toHaveBeenCalled();
      expect(result.requestId).toMatch(/^\d{15}$/);
      logSpy.mockRestore();
    });

    it('invalidates any previous active OTP for the fixed phone', async () => {
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
      hoisted.mockRedis.get.mockResolvedValue('old-req-id');

      const service = new MechanicOtpService();
      await service.requestOtp('+85566381142');

      expect(hoisted.mockRedis.del).toHaveBeenCalledWith('otp:old-req-id');
      expect(hoisted.mockRedis.del).toHaveBeenCalledWith('otp_active:+85566381142');
      logSpy.mockRestore();
    });

    it('verifyOtp accepts 123456 for the fixed phone without calling the gateway', async () => {
      hoisted.mockRedis.get.mockResolvedValue(
        JSON.stringify({
          phone: '+85566381142',
          mechanicId: 'mech-1',
          channel: Channel.OTP_TELEGRAM,
          smsCode: '123456',
        }),
      );

      const service = new MechanicOtpService();
      const result = await service.verifyOtp('req_fixed', '123456');

      expect(result.verified).toBe(true);
      expect(result.phone).toBe('+85566381142');
      expect(result.otpToken).toBeTypeOf('string');
      expect(hoisted.mockCheckVerificationStatus).not.toHaveBeenCalled();
      expect(hoisted.mockRedis.del).toHaveBeenCalledWith('otp:req_fixed');
    });

    it('verifyOtp rejects any other code for the fixed phone', async () => {
      hoisted.mockRedis.get.mockResolvedValue(
        JSON.stringify({
          phone: '+85566381142',
          channel: Channel.OTP_TELEGRAM,
          smsCode: '123456',
        }),
      );

      const service = new MechanicOtpService();
      const result = await service.verifyOtp('req_fixed', '654321');

      expect(result).toMatchObject({ verified: false, error: 'Invalid verification code' });
      expect(hoisted.mockRepo.save).not.toHaveBeenCalled();
    });

    it('does not affect other phone numbers (similar numbers still use Telegram)', async () => {
      hoisted.mockSendVerificationMessage.mockResolvedValue({
        success: true,
        result: { request_id: 'req_other', phone_number: '+85566381143' },
      });

      const service = new MechanicOtpService();
      const result = await service.requestOtp('+85566381143', 'mech-2');

      expect(hoisted.mockSendVerificationMessage).toHaveBeenCalled();
      expect(result.requestId).toBe('req_other');
      const otpCall = hoisted.mockRedis.set.mock.calls.find((c: unknown[]) =>
        (c[0] as string).startsWith('otp:req_other'),
      )!;
      expect(JSON.parse(otpCall[1] as string).smsCode).toBeUndefined();
    });
  });

  describe('linkToMechanic', () => {
    it('updates the audit record and stores the setup token in Redis', async () => {
      const service = new MechanicOtpService();
      await service.linkToMechanic('otp-token-uuid', 'mech-1');

      expect(hoisted.mockRepo.update).toHaveBeenCalledWith(
        { otpToken: 'otp-token-uuid' },
        { mechanicId: 'mech-1' },
      );
      expect(hoisted.mockRedis.set).toHaveBeenCalledWith(
        'profile_setup:mech-1',
        'otp-token-uuid',
        'EX',
        1800,
      );
    });
  });

  describe('clearSetupToken', () => {
    it('deletes the profile_setup Redis key for the given mechanic', async () => {
      const service = new MechanicOtpService();
      await service.clearSetupToken('mech-1');

      expect(hoisted.mockRedis.del).toHaveBeenCalledWith('profile_setup:mech-1');
    });
  });

  describe('missing gateway configuration', () => {
    it('falls back to SMS successfully when TELEGRAM_GATEWAY_TOKEN is not configured', async () => {
      delete process.env.TELEGRAM_GATEWAY_TOKEN;
      hoisted.mockSendOtp.mockResolvedValue({ success: true, result: { to: '15551234567' } });

      const service = new MechanicOtpService();
      const result = await service.resendOtp('+15551234567', 'mech-1');

      expect(hoisted.mockSendOtp).toHaveBeenCalled();
      expect(result.channel).toBe('sms');
    });

    it('throws when Telegram fails and PLASGATE_PRIVATE_KEY/PLASGATE_SECRET_KEY are not configured', async () => {
      delete process.env.PLASGATE_PRIVATE_KEY;
      delete process.env.PLASGATE_SECRET_KEY;
      hoisted.mockSendVerificationMessage.mockResolvedValue({
        success: false,
        error: 'PHONE_NUMBER_NOT_AVAILABLE',
      });

      const service = new MechanicOtpService();
      await expect(service.resendOtp('+15551234567', 'mech-1')).rejects.toThrow(
        'Missing required environment variables: PLASGATE_PRIVATE_KEY, PLASGATE_SECRET_KEY',
      );
    });
  });

  describe('getTtlSeconds default', () => {
    it('falls back to the 300s default when TELEGRAM_GATEWAY_TTL is unset or not numeric', async () => {
      delete process.env.TELEGRAM_GATEWAY_TTL;
      hoisted.mockSendVerificationMessage.mockResolvedValue({
        success: true,
        result: { request_id: 'req_default_ttl', phone_number: '+15551234567' },
      });

      const service = new MechanicOtpService();
      const result = await service.requestOtp('+15551234567');

      expect(result.expiredCodeIn).toBe(300);
    });

    it('falls back to the 300s default when TELEGRAM_GATEWAY_TTL is a non-numeric string', async () => {
      process.env.TELEGRAM_GATEWAY_TTL = 'not-a-number';
      hoisted.mockSendVerificationMessage.mockResolvedValue({
        success: true,
        result: { request_id: 'req_default_ttl2', phone_number: '+15551234567' },
      });

      const service = new MechanicOtpService();
      const result = await service.requestOtp('+15551234567');

      expect(result.expiredCodeIn).toBe(300);
    });
  });
});
