import crypto from 'crypto';
import { Repository } from 'typeorm';
import { PlasgateSmsClient, TelegramGatewayClient, getRedisClient, AppDataSource } from '../config';
import { OtpVerification } from '../entities';
import { AuthError, ErrorCodeUtiles } from '../utils/';
import { enforceSmsOtpRateLimit } from '../utils/smsOtpRateLimitUtiles';
import { Channel, Language } from '../enum';
import { OtpRequestResult, OtpVerifyResult } from './types';

const OTP_TOKEN_TTL_MS = 30 * 60 * 1000; // 30 minutes for profile setup

interface OtpRedisData {
  phone: string;
  userId?: string;
  channel: Channel;
  smsCode?: string; // present only when channel === OTP_SMS
}

const DEFAULT_TTL_SECONDS = 300;
const MIN_TTL_SECONDS = 30;
const MAX_TTL_SECONDS = 3600;
const OTP_CODE_LENGTH = 6;

const VERIFICATION_ERROR_MESSAGES: Record<string, string> = {
  code_invalid: 'Invalid verification code',
  code_max_attempts_exceeded: 'Too many attempts, request a new code',
  expired: 'OTP expired',
};

export class UserOtpService {
  private repo: Repository<OtpVerification>;
  private gatewayClient?: TelegramGatewayClient;
  private smsClient?: PlasgateSmsClient;

  constructor() {
    this.repo = AppDataSource.getRepository(OtpVerification);
  }

  async requestOtp(
    phone: string,
    userId?: string,
    appHash?: string,
    lang?: Language,
  ): Promise<OtpRequestResult> {
    const ttl = this.getTtlSeconds();

    // In test mode bypass all Telegram API calls — the gateway requires balance even
    // for test:true. Store a local mock OTP (code 12345) so verification works offline.
    if (process.env.TELEGRAM_GATEWAY_TEST === 'true') {
      await this.invalidateActiveOtp(phone);
      const requestId = this.generateRequestId();
      const expiresAt = new Date(Date.now() + ttl * 1000);
      const data: OtpRedisData = { phone, userId, channel: Channel.OTP_TELEGRAM, smsCode: '12345' };
      const redis = getRedisClient();
      await redis.set(`otp:${requestId}`, JSON.stringify(data), 'EX', ttl);
      await redis.set(`otp_active:${phone}`, requestId, 'EX', ttl);
      console.log(`[OtpService] TEST MODE — requestId: ${requestId}, code: 12345`);

      return {
        requestId,
        expiresAt: this.formatExpiresAt(expiresAt),
        expiredCodeIn: ttl,
        channel: 'telegram',
      };
    }

    return this.sendViaTelegramWithSmsFallback(phone, userId, ttl, appHash, lang);
  }

  // Shared by requestOtp and resendOtp: try Telegram first, and fall back to
  // SMS when the number has no Telegram account, the gateway errors, or a
  // short flood-wait retry still fails.
  private async sendViaTelegramWithSmsFallback(
    phone: string,
    userId: string | undefined,
    ttl: number,
    appHash?: string,
    lang?: Language,
  ): Promise<OtpRequestResult> {
    try {
      return await this.requestViaTelegram(phone, userId, ttl);
    } catch (err: unknown) {
      const reason = err instanceof Error ? err.message : String(err);

      // No Telegram account on this number — stop trying Telegram, use SMS.
      if (reason.includes('PHONE_NUMBER_NOT_AVAILABLE')) {
        console.log(`[OtpService] ${phone} has no Telegram account, using SMS. code: ${reason}`);
        return this.requestViaSms(phone, userId, ttl, appHash, lang);
      }

      const floodMatch = reason.match(/FLOOD_WAIT_(\d+)/);
      if (floodMatch) {
        const seconds = parseInt(floodMatch[1], 10);
        if (seconds > 60) {
          throw new AuthError(
            'RATE_LIMITED',
            429,
            `Too many OTP requests. Please wait ${seconds} seconds before trying again.`,
          );
        }
        console.warn(
          `[OtpService] Telegram FLOOD_WAIT_${seconds}s for ${phone}, retrying after delay`,
        );
        await new Promise((resolve) => setTimeout(resolve, (seconds + 1) * 1000));
        try {
          return await this.requestViaTelegram(phone, userId, ttl);
        } catch (retryErr: unknown) {
          console.warn(
            `[OtpService] Telegram retry failed for ${phone}, falling back to SMS: ${retryErr instanceof Error ? retryErr.message : String(retryErr)}`,
          );
        }
      } else {
        console.warn(
          `[OtpService] Telegram send failed for ${phone}, falling back to SMS: ${reason}`,
        );
      }
    }

    return this.requestViaSms(phone, userId, ttl, appHash, lang);
  }

  async verifyOtp(
    requestIdOrPhone: string,
    code: string,
    options?: { fromPhone?: boolean },
  ): Promise<OtpVerifyResult> {
    const redis = getRedisClient();
    const requestId = options?.fromPhone
      ? await redis.get(`otp_active:${requestIdOrPhone}`)
      : requestIdOrPhone;

    if (!requestId) {
      return { status: 'failure', verified: false, error: 'OTP request not found or expired' };
    }

    const key = `otp:${requestId}`;

    if ((await redis.type(key)) !== 'string') {
      return { status: 'failure', verified: false, error: 'OTP request not found or expired' };
    }

    const peeked = await redis.get(key);
    if (!peeked) {
      return { status: 'failure', verified: false, error: 'OTP request not found or expired' };
    }
    const peekedData = JSON.parse(peeked) as OtpRedisData;

    let data: OtpRedisData;

    if (peekedData.channel === Channel.OTP_SMS) {
      const result = await this.verifySmsCode(redis, key, code);
      if (!result.ok) return { status: 'failure', verified: false, error: result.error };
      data = result.data!;
    } else {
      const result = await this.verifyTelegramCode(redis, key, peekedData, code, requestId);
      if (!result.ok) return { status: 'failure', verified: false, error: result.error };
      data = peekedData;
    }

    await redis.del(`otp_active:${data.phone}`);

    const otpToken = crypto.randomUUID();
    const otpTokenExp = new Date(Date.now() + OTP_TOKEN_TTL_MS);
    const record = this.repo.create({
      userId: data.userId,
      channel: data.channel,
      verified: true,
      otpToken,
      otpTokenExp,
    });
    await this.repo.save(record);

    return {
      status: 'success',
      verified: true,
      otpToken,
      channel: data.channel,
      phone: data.phone,
    };
  }

  private async verifySmsCode(
    redis: ReturnType<typeof getRedisClient>,
    key: string,
    code: string,
  ): Promise<{ ok: boolean; data?: OtpRedisData; error?: string }> {
    // Atomically consume so no second request can replay the same key
    const consumed = await redis.getdel(key);
    if (!consumed) return { ok: false, error: 'OTP request not found or expired' };
    const data = JSON.parse(consumed) as OtpRedisData;
    if (!data.smsCode || data.smsCode !== code)
      return { ok: false, error: 'Invalid verification code' };
    return { ok: true, data };
  }

  private async verifyTelegramCode(
    redis: ReturnType<typeof getRedisClient>,
    key: string,
    peekedData: OtpRedisData,
    code: string,
    requestId: string,
  ): Promise<{ ok: boolean; error?: string }> {
    if (peekedData.smsCode) {
      // Test mode: validate against locally stored code, no gateway call
      if (peekedData.smsCode !== code) return { ok: false, error: 'Invalid verification code' };
      await redis.del(key);
      return { ok: true };
    }
    // Production: verify via Telegram gateway
    const status = await this.getGatewayClient().checkVerificationStatus(requestId, code);
    if (!status.success) {
      throw new AuthError(
        ErrorCodeUtiles.TELEGRAM_GATEWAY_ERROR.code,
        ErrorCodeUtiles.TELEGRAM_GATEWAY_ERROR.statusCode,
        status.error || 'Failed to verify code',
      );
    }
    const verificationStatus = status.result.verification_status?.status;
    if (verificationStatus !== 'code_valid') {
      return {
        ok: false,
        error: VERIFICATION_ERROR_MESSAGES[verificationStatus || ''] || 'Verification failed',
      };
    }
    await redis.del(key);
    return { ok: true };
  }

  async linkToUser(otpToken: string, userId: string): Promise<void> {
    await this.repo.update({ otpToken }, { userId });
    await getRedisClient().set(`profile_setup:${userId}`, otpToken, 'EX', 1800);
  }

  async clearSetupToken(userId: string): Promise<void> {
    await getRedisClient().del(`profile_setup:${userId}`);
  }

  async resendOtp(
    phone: string,
    userId?: string,
    appHash?: string,
    lang?: Language,
  ): Promise<OtpRequestResult> {
    return this.sendViaTelegramWithSmsFallback(phone, userId, this.getTtlSeconds(), appHash, lang);
  }

  private async invalidateActiveOtp(phone: string): Promise<void> {
    const redis = getRedisClient();
    const activeRequestId = await redis.get(`otp_active:${phone}`);
    if (activeRequestId) {
      await redis.del(`otp:${activeRequestId}`);
    }
    await redis.del(`otp_active:${phone}`);
    await redis.del(`sms_otp:${phone}`);
  }

  private async requestViaTelegram(
    phone: string,
    userId: string | undefined,
    ttl: number,
  ): Promise<OtpRequestResult> {
    await this.invalidateActiveOtp(phone);

    const sent = await this.getGatewayClient().sendVerificationMessage({
      phone_number: phone,
      code_length: OTP_CODE_LENGTH,
      ttl,
    });

    if (!sent.success) {
      throw new AuthError(
        ErrorCodeUtiles.TELEGRAM_GATEWAY_ERROR.code,
        ErrorCodeUtiles.TELEGRAM_GATEWAY_ERROR.statusCode,
        sent.error || 'Failed to send verification code',
      );
    }

    const requestId = sent.result.request_id;
    const expiresAt = new Date(Date.now() + ttl * 1000);
    const data: OtpRedisData = { phone, userId, channel: Channel.OTP_TELEGRAM };
    const redis = getRedisClient();
    await redis.set(`otp:${requestId}`, JSON.stringify(data), 'EX', ttl);
    await redis.set(`otp_active:${phone}`, requestId, 'EX', ttl);

    return {
      requestId,
      expiresAt: this.formatExpiresAt(expiresAt),
      expiredCodeIn: ttl,
      channel: 'telegram',
    };
  }

  async sendSmsOtp(
    phone: string,
    userId?: string,
    appHash?: string,
    lang?: Language,
  ): Promise<OtpRequestResult> {
    return await this.requestViaSms(phone, userId, this.getTtlSeconds(), appHash, lang);
  }

  private async requestViaSms(
    phone: string,
    userId: string | undefined,
    ttl: number,
    appHash?: string,
    lang?: Language,
  ): Promise<OtpRequestResult> {
    await enforceSmsOtpRateLimit(phone);
    await this.invalidateActiveOtp(phone);

    const code = this.generateCode();
    const sent = await this.getSmsClient().sendOtp(phone, code, appHash, lang);

    if (!sent.success) {
      throw new AuthError(
        'SMS_GATEWAY_ERROR',
        502,
        sent.error || 'Failed to send SMS verification code',
      );
    }

    const requestId = this.generateRequestId();
    const expiresAt = new Date(Date.now() + ttl * 1000);
    const data: OtpRedisData = { phone, userId, channel: Channel.OTP_SMS, smsCode: code };
    const redis = getRedisClient();
    await redis.set(`otp:${requestId}`, JSON.stringify(data), 'EX', ttl);
    await redis.set(`otp_active:${phone}`, requestId, 'EX', ttl);

    return {
      requestId,
      expiresAt: this.formatExpiresAt(expiresAt),
      expiredCodeIn: ttl,
      channel: 'sms',
    };
  }

  private formatExpiresAt(date: Date): string {
    const OFFSET_MS = 7 * 60 * 60 * 1000;
    return new Date(date.getTime() + OFFSET_MS).toISOString().replace('T', ' ').slice(0, 19);
  }

  private generateRequestId(): string {
    // 15-digit numeric string, same format as Telegram Gateway request_id.
    // Combine two reads (16-bit hi + 32-bit lo) to get 48 bits of randomness
    // without exceeding readUIntBE's 6-byte limit.
    const buf = crypto.randomBytes(6);
    const hi = buf.readUInt16BE(0);
    const lo = buf.readUInt32BE(2);
    const combined = hi * 0x100000000 + lo; // stays within Number.MAX_SAFE_INTEGER (2^48 < 2^53)
    return ((combined % 900000000000000) + 100000000000000).toString();
  }

  private generateCode(): string {
    // Use crypto for uniform distribution across 000000-999999
    const bytes = crypto.randomBytes(3);
    const num = bytes.readUIntBE(0, 3) % 1000000;
    return num.toString().padStart(6, '0');
  }

  private getGatewayClient(): TelegramGatewayClient {
    if (!this.gatewayClient) {
      const apiToken = process.env.TELEGRAM_GATEWAY_TOKEN;
      if (!apiToken) {
        throw new Error('Missing required environment variable: TELEGRAM_GATEWAY_TOKEN');
      }
      const test = process.env.TELEGRAM_GATEWAY_TEST === 'true';
      this.gatewayClient = new TelegramGatewayClient({ apiToken, test });
    }
    return this.gatewayClient;
  }

  private getSmsClient(): PlasgateSmsClient {
    if (!this.smsClient) {
      const privateKey = process.env.PLASGATE_PRIVATE_KEY;
      const secretKey = process.env.PLASGATE_SECRET_KEY;
      if (!privateKey || !secretKey) {
        throw new Error(
          'Missing required environment variables: PLASGATE_PRIVATE_KEY, PLASGATE_SECRET_KEY',
        );
      }
      this.smsClient = new PlasgateSmsClient({
        privateKey,
        secretKey,
        sender: process.env.PLASGATE_SENDER,
        baseUrl: process.env.PLASGATE_BASE_URL,
      });
    }
    return this.smsClient;
  }

  private getTtlSeconds(): number {
    const value = parseInt(process.env.TELEGRAM_GATEWAY_TTL || '', 10);
    if (Number.isNaN(value)) return DEFAULT_TTL_SECONDS;
    return Math.min(MAX_TTL_SECONDS, Math.max(MIN_TTL_SECONDS, value));
  }
}
