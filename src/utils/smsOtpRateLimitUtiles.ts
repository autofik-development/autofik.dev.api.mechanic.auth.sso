import { getRedisClient } from '../config';
import { AuthError } from './errorsUtiles';

const DEFAULT_COOLDOWN_SECONDS = 60;
const MIN_COOLDOWN_SECONDS = 1;
const MAX_COOLDOWN_SECONDS = 3600;
const SMS_OTP_COOLDOWN_PREFIX = 'otp_sms_cooldown:';

function getCooldownSeconds(): number {
  const value = parseInt(process.env.SMS_OTP_COOLDOWN_SECONDS || '', 10);
  if (Number.isNaN(value)) return DEFAULT_COOLDOWN_SECONDS;
  return Math.min(MAX_COOLDOWN_SECONDS, Math.max(MIN_COOLDOWN_SECONDS, value));
}

/**
 * Allows one SMS OTP attempt per phone during the configured cooldown.
 * The Redis SET NX operation makes this safe across multiple API instances.
 */
export async function enforceSmsOtpRateLimit(phone: string): Promise<void> {
  const cooldownSeconds = getCooldownSeconds();
  const key = `${SMS_OTP_COOLDOWN_PREFIX}${phone}`;
  const redis = getRedisClient();
  const acquired = await redis.set(key, '1', 'EX', cooldownSeconds, 'NX');

  if (acquired === 'OK') return;

  const remaining = await redis.ttl(key);
  const retryAfter = remaining > 0 ? remaining : cooldownSeconds;
  throw new AuthError(
    'RATE_LIMITED',
    429,
    `Too many OTP requests. Please wait ${retryAfter} seconds before trying again.`,
  );
}
