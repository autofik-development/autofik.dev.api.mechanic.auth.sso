import CircuitBreaker from 'opossum';

export interface OtpRequestOptions {
  timeout: number;
  signal: AbortSignal;
}

export type OtpGatewayResult<T> = { success: true; result: T } | { success: false; error: string };

type OtpSend<T> = (options: OtpRequestOptions) => Promise<OtpGatewayResult<T>>;

export function createOtpSender<T>(
  provider: string,
  isRecipientError: (error: string) => boolean,
): (send: OtpSend<T>) => Promise<OtpGatewayResult<T>> {
  const timeout = Number(process.env.OTP_REQUEST_TIMEOUT_MS?.trim());
  if (!Number.isInteger(timeout) || timeout <= 0) {
    return async () => ({
      success: false,
      error: 'OTP_REQUEST_TIMEOUT_MS must be a positive integer in milliseconds.',
    });
  }

  // Gateway clients return failure results. Only provider failures should trip the breaker.
  const breaker = new CircuitBreaker(
    async (send: () => Promise<OtpGatewayResult<T>>) => {
      const result = await send();
      if (!result.success && !isRecipientError(result.error)) {
        throw new Error(result.error);
      }
      return result;
    },
    {
      name: provider,
      timeout,
      resetTimeout: 30000,
      errorThresholdPercentage: 50,
      volumeThreshold: 3,
    },
  );

  return async (send) => {
    // Each send needs its own signal so one slow request can't cancel concurrent sends.
    const controller = new AbortController();
    try {
      return await breaker.fire(() => send({ timeout, signal: controller.signal }));
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code === 'ETIMEDOUT') {
        controller.abort();
        return { success: false, error: 'OTP timeout error' };
      }
      if (code === 'EOPENBREAKER') {
        return { success: false, error: `${provider} OTP gateway temporarily unavailable` };
      }
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  };
}
