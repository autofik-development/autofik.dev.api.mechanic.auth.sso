import crypto from 'crypto';
import { Repository } from 'typeorm';
import { PlasgateSmsClient, TelegramGatewayClient, getRedisClient, AppDataSource } from '../config';
import { MechanicVerifyOtp } from '../entities';
import { AuthError, ErrorCodeUtiles } from '../utils';
import { enforceSmsOtpRateLimit } from '../utils/smsOtpRateLimitUtiles';
import { Channel, Language } from '../enum';
import { OtpRequestResult, OtpVerifyResult } from './types';

const OTP_TOKEN_TTL_MS = 30 * 60 * 1000;

interface OtpRedisData {
  phone: string;
  mechanicId?: string;
  channel: Channel;
  smsCode?: string;
}

const DEFAULT_TTL_SECONDS = 300;
const MIN_TTL_SECONDS = 30;
const MAX_TTL_SECONDS = 3600;
const OTP_CODE_LENGTH = 6;

// Fixed-OTP phone: no Telegram/SMS is sent. The request id is generated as usual
// and the code is always FIXED_OTP_CODE. Digits only, so spaces/+ don't matter.
const FIXED_OTP_PHONE_DIGITS = '85566381142';
const FIXED_OTP_CODE = '123456';

const VERIFICATION_ERROR_MESSAGES: Record<string, string> = {
  code_invalid: 'Invalid verification code',
  code_max_attempts_exceeded: 'Too many attempts, request a new code',
  expired: 'OTP expired',
};

export class MechanicOtpService {
  private repo: Repository<MechanicVerifyOtp>;
  private gatewayClient?: TelegramGatewayClient;
  private smsClient?: PlasgateSmsClient;

  constructor() {
    this.repo = AppDataSource.getRepository(MechanicVerifyOtp);
  }

  async requestOtp(
    phone: string,
    mechanicId?: string,
    appHash?: string,
    lang?: Language,
  ): Promise<OtpRequestResult> {
    const ttl = this.getTtlSeconds();

    if (process.env.TELEGRAM_GATEWAY_TEST === 'true') {
      await this.invalidateActiveOtp(phone);
      const requestId = this.generateRequestId();
      const expiresAt = new Date(Date.now() + ttl * 1000);
      const data: OtpRedisData = {
        phone,
        mechanicId,
        channel: Channel.OTP_TELEGRAM,
        smsCode: '12345',
      };
      const redis = getRedisClient();
      await redis.set(`otp:${requestId}`, JSON.stringify(data), 'EX', ttl);
      await redis.set(`otp_active:${phone}`, requestId, 'EX', ttl);
      console.log(`[MechanicOtpService] TEST MODE — requestId: ${requestId}, code: 12345`);

      return {
        requestId,
        expiresAt: this.formatExpiresAt(expiresAt),
        expiredCodeIn: ttl,
        channel: 'telegram',
      };
    }

    return this.sendViaTelegramWithSmsFallback(phone, mechanicId, ttl, appHash, lang);
  }

  // Shared by requestOtp and resendOtp: try Telegram first, and fall back to
  // SMS when the number has no Telegram account, the gateway errors, or a
  // short flood-wait retry still fails.
  private async sendViaTelegramWithSmsFallback(
    phone: string,
    mechanicId: string | undefined,
    ttl: number,
    appHash?: string,
    lang?: Language,
  ): Promise<OtpRequestResult> {
    try {
      return await this.requestViaTelegram(phone, mechanicId, ttl);
    } catch (err: unknown) {
      const reason = err instanceof Error ? err.message : String(err);

      // No Telegram account on this number — stop trying Telegram, use SMS.
      if (reason.includes('PHONE_NUMBER_NOT_AVAILABLE')) {
        console.log(
          `[MechanicOtpService] ${phone} has no Telegram account, using SMS. code: ${reason}`,
        );
        return this.requestViaSms(phone, mechanicId, ttl, appHash, lang);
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
          `[MechanicOtpService] Telegram FLOOD_WAIT_${seconds}s for ${phone}, retrying after delay`,
        );
        await new Promise((resolve) => setTimeout(resolve, (seconds + 1) * 1000));
        try {
          return await this.requestViaTelegram(phone, mechanicId, ttl);
        } catch (retryErr: unknown) {
          console.warn(
            `[MechanicOtpService] Telegram retry failed for ${phone}, falling back to SMS: ${retryErr instanceof Error ? retryErr.message : String(retryErr)}`,
          );
        }
      } else {
        console.warn(
          `[MechanicOtpService] Telegram send failed for ${phone}, falling back to SMS: ${reason}`,
        );
      }
    }

    return this.requestViaSms(phone, mechanicId, ttl, appHash, lang);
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
      mechanicId: data.mechanicId,
      channel: data.channel,
      verified: true,
      otpToken,
      expiresAt: otpTokenExp,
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
      if (peekedData.smsCode !== code) return { ok: false, error: 'Invalid verification code' };
      await redis.del(key);
      return { ok: true };
    }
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

  async linkToMechanic(otpToken: string, mechanicId: string): Promise<void> {
    await this.repo.update({ otpToken }, { mechanicId });
    await getRedisClient().set(`profile_setup:${mechanicId}`, otpToken, 'EX', 1800);
  }

  async clearSetupToken(mechanicId: string): Promise<void> {
    await getRedisClient().del(`profile_setup:${mechanicId}`);
  }

  async resendOtp(
    phone: string,
    mechanicId?: string,
    appHash?: string,
    lang?: Language,
  ): Promise<OtpRequestResult> {
    return this.sendViaTelegramWithSmsFallback(
      phone,
      mechanicId,
      this.getTtlSeconds(),
      appHash,
      lang,
    );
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
    mechanicId: string | undefined,
    ttl: number,
  ): Promise<OtpRequestResult> {
    await this.invalidateActiveOtp(phone);

    if (this.isFixedOtpPhone(phone)) {
      return this.issueFixedOtp(phone, mechanicId, ttl);
    }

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
    const data: OtpRedisData = { phone, mechanicId, channel: Channel.OTP_TELEGRAM };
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
    mechanicId?: string,
    appHash?: string,
    lang?: Language,
  ): Promise<OtpRequestResult> {
    return await this.requestViaSms(phone, mechanicId, this.getTtlSeconds(), appHash, lang);
  }

  private async requestViaSms(
    phone: string,
    mechanicId: string | undefined,
    ttl: number,
    appHash?: string,
    lang?: Language,
  ): Promise<OtpRequestResult> {
    if (this.isFixedOtpPhone(phone)) {
      return this.issueFixedOtp(phone, mechanicId, ttl);
    }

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
    const data: OtpRedisData = { phone, mechanicId, channel: Channel.OTP_SMS, smsCode: code };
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

  private isFixedOtpPhone(phone: string): boolean {
    return phone.replace(/\D/g, '') === FIXED_OTP_PHONE_DIGITS;
  }

  // Same Redis shape as a real request, so verifyOtp and the Authentik login
  // that follows it run unchanged. Nothing is sent to Telegram or SMS.
  private async issueFixedOtp(
    phone: string,
    mechanicId: string | undefined,
    ttl: number,
  ): Promise<OtpRequestResult> {
    await this.invalidateActiveOtp(phone);
    const requestId = this.generateRequestId();
    const expiresAt = new Date(Date.now() + ttl * 1000);
    const data: OtpRedisData = {
      phone,
      mechanicId,
      channel: Channel.OTP_TELEGRAM,
      smsCode: FIXED_OTP_CODE,
    };
    const redis = getRedisClient();
    await redis.set(`otp:${requestId}`, JSON.stringify(data), 'EX', ttl);
    await redis.set(`otp_active:${phone}`, requestId, 'EX', ttl);
    console.log(`[MechanicOtpService] fixed-OTP phone ${phone}, requestId: ${requestId}`);

    return {
      requestId,
      expiresAt: this.formatExpiresAt(expiresAt),
      expiredCodeIn: ttl,
      channel: 'telegram',
    };
  }

  private formatExpiresAt(date: Date): string {
    const OFFSET_MS = 7 * 60 * 60 * 1000;
    return new Date(date.getTime() + OFFSET_MS).toISOString().replace('T', ' ').slice(0, 19);
  }

  private generateRequestId(): string {
    const buf = crypto.randomBytes(6);
    const hi = buf.readUInt16BE(0);
    const lo = buf.readUInt32BE(2);
    const combined = hi * 0x100000000 + lo;
    return ((combined % 900000000000000) + 100000000000000).toString();
  }

  private generateCode(): string {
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
