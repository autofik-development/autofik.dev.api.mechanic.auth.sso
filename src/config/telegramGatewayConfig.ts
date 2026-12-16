import axios, { AxiosInstance } from 'axios';
import { traceExternalCall } from '../utils/telemetryUtiles';

export interface TelegramGatewayConfig {
  apiToken: string;
  baseUrl?: string;
  test?: boolean;
}

export interface TelegramGatewayDeliveryStatus {
  status: 'sent' | 'delivered' | 'read' | 'expired' | 'revoked';
  updated_at: number;
}

export interface TelegramGatewayVerificationStatus {
  status: 'code_valid' | 'code_invalid' | 'code_max_attempts_exceeded' | 'expired';
  updated_at: number;
  code_entered?: string;
}

export interface TelegramGatewayRequestStatus {
  request_id: string;
  phone_number: string;
  request_cost?: number;
  is_refunded?: boolean;
  remaining_balance?: number;
  delivery_status?: TelegramGatewayDeliveryStatus;
  verification_status?: TelegramGatewayVerificationStatus;
  payload?: string;
}

export type TelegramGatewayResult<T> =
  { success: true; result: T } | { success: false; error: string };

interface TelegramGatewayResponse<T> {
  ok: boolean;
  result?: T;
  error?: string;
}

const DEFAULT_BASE_URL = 'https://gatewayapi.telegram.org';

export class TelegramGatewayClient {
  private client: AxiosInstance;
  private test: boolean;

  constructor(config: TelegramGatewayConfig) {
    this.test = config.test ?? false;
    this.client = axios.create({
      baseURL: config.baseUrl || DEFAULT_BASE_URL,
      headers: {
        Authorization: `Bearer ${config.apiToken}`,
        'Content-Type': 'application/json',
      },
    });
  }

  async sendVerificationMessage(params: {
    phone_number: string;
    request_id?: string;
    sender_username?: string;
    code?: string;
    code_length?: number;
    callback_url?: string;
    payload?: string;
    ttl?: number;
  }): Promise<TelegramGatewayResult<TelegramGatewayRequestStatus>> {
    const configuredTimeout = process.env.OTP_REQUEST_TIMEOUT_MS?.trim();
    if (!configuredTimeout) {
      return {
        success: false,
        error: 'OTP timeout is missing. Please set OTP_REQUEST_TIMEOUT_MS first.',
      };
    }

    const timeout = Number(configuredTimeout);
    if (!Number.isInteger(timeout)) {
      return {
        success: false,
        error: 'OTP_REQUEST_TIMEOUT_MS must be an integer in milliseconds.',
      };
    }

    return this.call('sendVerificationMessage', params, timeout);
  }

  async checkSendAbility(
    phoneNumber: string,
  ): Promise<TelegramGatewayResult<TelegramGatewayRequestStatus>> {
    return this.call('checkSendAbility', { phone_number: phoneNumber });
  }

  async checkVerificationStatus(
    requestId: string,
    code?: string,
  ): Promise<TelegramGatewayResult<TelegramGatewayRequestStatus>> {
    return this.call('checkVerificationStatus', { request_id: requestId, code });
  }

  async revokeVerificationMessage(requestId: string): Promise<TelegramGatewayResult<boolean>> {
    return this.call('revokeVerificationMessage', { request_id: requestId });
  }

  private async call<T>(
    method: string,
    params: Record<string, unknown>,
    timeout?: number,
  ): Promise<TelegramGatewayResult<T>> {
    return traceExternalCall(
      `telegram.${method}`,
      { 'peer.service': 'telegram-gateway', 'telegram.method': method },
      async () => {
        try {
          const body = this.test ? { ...params, test: true } : params;
          const res = await this.client.post<TelegramGatewayResponse<T>>(`/${method}`, body, {
            timeout,
          });
          if (!res.data.ok || res.data.result === undefined) {
            return { success: false, error: res.data.error || 'Unknown Telegram Gateway error' };
          }
          return { success: true, result: res.data.result };
        } catch (error: any) {
          if (
            timeout !== undefined &&
            (error?.code === 'ECONNABORTED' || error?.code === 'ETIMEDOUT')
          ) {
            return { success: false, error: 'OTP timeout error' };
          }
          const message =
            error?.response?.data?.error || error?.message || 'Unknown Telegram Gateway error';
          return { success: false, error: message };
        }
      },
      (result) => (result.success ? undefined : result.error),
    );
  }
}
