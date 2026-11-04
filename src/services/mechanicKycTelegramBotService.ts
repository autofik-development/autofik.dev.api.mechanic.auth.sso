import { TelegramBotClient } from '../config';

const CAMBODIA_TIME_ZONE = 'Asia/Phnom_Penh';

export interface MechanicKycSubmissionNotification {
  mechanicId: string;
  mechanicName: string;
  mechanicPhoneNumber: string;
  documentTypes: string[];
}

export class MechanicKycTelegramBotService {
  private telegramClient?: TelegramBotClient | null;

  async notifyKycSubmission(notification: MechanicKycSubmissionNotification): Promise<void> {
    const logTag = '[KycTelegram]';
    const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
    const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
    const messageThreadId = process.env.TELEGRAM_MESSAGE_THREAD_ID?.trim();

    if (!botToken || !chatId || !messageThreadId) {
      console.warn(
        `${logTag} not configured (TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, TELEGRAM_MESSAGE_THREAD_ID); skipped mechanic=${notification.mechanicId}`,
      );
      return;
    }

    try {
      const client = this.getTelegramClient(botToken);
      if (!client) return;

      const result = await client.sendMessage(
        chatId,
        this.buildKycSubmissionMessage(notification),
        { messageThreadId },
      );
      if (result.success) {
        console.log(
          `${logTag} sent mechanic=${notification.mechanicId} documents=${notification.documentTypes.join(',')}`,
        );
      } else {
        console.warn(
          `${logTag} not delivered mechanic=${notification.mechanicId}: ${result.error}`,
        );
      }
    } catch (err) {
      console.error(
        `${logTag} failed mechanic=${notification.mechanicId}:`,
        err instanceof Error ? err.message : err,
      );
    }
  }

  private buildKycSubmissionMessage(notification: MechanicKycSubmissionNotification): string {
    return [
      '🚨 NEW MECHANIC KYC SUBMISSION',
      '━━━━━━━━━━━━━━━━━━━━',
      `🆔 Mechanic ID: ${notification.mechanicId}`,
      `👤 Mechanic name: ${notification.mechanicName}`,
      `📱 Mechanic phone number: ${notification.mechanicPhoneNumber}`,
      `📄 Mechanic document: ${notification.documentTypes.join(', ')}`,
      `🕒 Submitted: ${this.formatDate(new Date())}`,
      '━━━━━━━━━━━━━━━━━━━━',
    ].join('\n');
  }

  private formatDate(date: Date): string {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: CAMBODIA_TIME_ZONE,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).format(date);
  }

  private getTelegramClient(botToken: string): TelegramBotClient | null {
    if (this.telegramClient === undefined) {
      this.telegramClient = new TelegramBotClient({ botToken });
    }
    return this.telegramClient;
  }
}
