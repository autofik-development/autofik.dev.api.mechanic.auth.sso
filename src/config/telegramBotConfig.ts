import axios, { AxiosInstance } from 'axios';
import { traceExternalCall } from '../utils/telemetryUtiles';

export interface TelegramBotConfig {
  botToken: string;
  baseUrl?: string;
}

export interface TelegramBotMessage {
  message_id: number;
  chat: {
    id: number;
    type: string;
  };
  text?: string;
}

export interface TelegramBotSendMessageOptions {
  messageThreadId?: string | number;
}

export type TelegramBotResult<T> = { success: true; result: T } | { success: false; error: string };

interface TelegramBotResponse<T> {
  ok: boolean;
  result?: T;
  description?: string;
}

const DEFAULT_BASE_URL = 'https://api.telegram.org';

/** Small Telegram Bot API client for server-to-chat notifications. */
export class TelegramBotClient {
  private client: AxiosInstance;
  private botToken: string;

  constructor(config: TelegramBotConfig) {
    this.botToken = config.botToken;
    this.client = axios.create({
      baseURL: config.baseUrl || DEFAULT_BASE_URL,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  async sendMessage(
    chatId: string | number,
    text: string,
    options?: TelegramBotSendMessageOptions,
  ): Promise<TelegramBotResult<TelegramBotMessage>> {
    const body: Record<string, unknown> = {
      chat_id: chatId,
      text,
      disable_web_page_preview: true,
    };
    if (options?.messageThreadId !== undefined) {
      body.message_thread_id = options.messageThreadId;
    }

    return this.call<TelegramBotMessage>(`/bot${this.botToken}/sendMessage`, body);
  }

  private async call<T>(
    endpoint: string,
    body: Record<string, unknown>,
  ): Promise<TelegramBotResult<T>> {
    return traceExternalCall(
      'telegram-bot.sendMessage',
      { 'peer.service': 'telegram-bot' },
      async () => {
        try {
          const response = await this.client.post<TelegramBotResponse<T>>(endpoint, body);
          if (!response.data.ok || response.data.result === undefined) {
            return {
              success: false,
              error: response.data.description || 'Unknown Telegram Bot API error',
            };
          }
          return { success: true, result: response.data.result };
        } catch (error: any) {
          const message =
            error?.response?.data?.description ||
            error?.response?.data?.error ||
            error?.message ||
            'Unknown Telegram Bot API error';
          return { success: false, error: message };
        }
      },
      (result) => (result.success ? undefined : result.error),
    );
  }
}
