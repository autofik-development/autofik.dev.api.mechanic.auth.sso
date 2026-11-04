import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => {
  const mockSendMessage = vi.fn();
  const MockTelegramBotClient = vi.fn().mockImplementation(function () {
    return { sendMessage: mockSendMessage };
  });
  return { mockSendMessage, MockTelegramBotClient };
});

vi.mock('../../src/config', () => ({
  TelegramBotClient: hoisted.MockTelegramBotClient,
}));

import { MechanicKycTelegramBotService } from '../../src/services/mechanicKycTelegramBotService';

describe('MechanicKycTelegramBotService', () => {
  let logSpy: ReturnType<typeof vi.spyOn>;
  let warnSpy: ReturnType<typeof vi.spyOn>;
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('TELEGRAM_BOT_TOKEN', 'bot-token');
    vi.stubEnv('TELEGRAM_CHAT_ID', '-1001234567890');
    vi.stubEnv('TELEGRAM_MESSAGE_THREAD_ID', '10572');
    hoisted.mockSendMessage.mockResolvedValue({
      success: true,
      result: { message_id: 1, chat: { id: 123456, type: 'private' } },
    });
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('sends one review notification with the submitted document types', async () => {
    await new MechanicKycTelegramBotService().notifyKycSubmission({
      mechanicId: '87654321',
      mechanicName: 'John Doe',
      mechanicPhoneNumber: '+855123456789',
      documentTypes: ['selfie', 'national-id'],
    });

    expect(hoisted.MockTelegramBotClient).toHaveBeenCalledWith({ botToken: 'bot-token' });
    expect(hoisted.mockSendMessage).toHaveBeenCalledWith(
      '-1001234567890',
      expect.stringContaining('🚨 NEW MECHANIC KYC SUBMISSION'),
      { messageThreadId: '10572' },
    );
    const message = hoisted.mockSendMessage.mock.calls[0][1] as string;
    expect(message).toContain('🆔 Mechanic ID: 87654321');
    expect(message).toContain('👤 Mechanic name: John Doe');
    expect(message).toContain('📱 Mechanic phone number: +855123456789');
    expect(message).toContain('📄 Mechanic document: selfie, national-id');
    expect(message).toMatch(/🕒 Submitted: \d{1,2}\/\d{1,2}\/\d{4}, \d{2}:\d{2}:\d{2}/);
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('[KycTelegram] sent'));
  });

  it('skips when bot credentials are missing', async () => {
    vi.stubEnv('TELEGRAM_BOT_TOKEN', '');

    await new MechanicKycTelegramBotService().notifyKycSubmission({
      mechanicId: '87654321',
      mechanicName: 'John Doe',
      mechanicPhoneNumber: '+855123456789',
      documentTypes: ['selfie'],
    });

    expect(hoisted.MockTelegramBotClient).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('[KycTelegram] not configured'));
  });

  it('logs a rejected Bot API result without throwing', async () => {
    hoisted.mockSendMessage.mockResolvedValue({ success: false, error: 'chat not found' });

    await expect(
      new MechanicKycTelegramBotService().notifyKycSubmission({
        mechanicId: '87654321',
        mechanicName: 'John Doe',
        mechanicPhoneNumber: '+855123456789',
        documentTypes: ['selfie'],
      }),
    ).resolves.toBeUndefined();

    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('chat not found'));
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('never rejects when Telegram throws', async () => {
    hoisted.mockSendMessage.mockRejectedValue(new Error('telegram down'));

    await expect(
      new MechanicKycTelegramBotService().notifyKycSubmission({
        mechanicId: '87654321',
        mechanicName: 'John Doe',
        mechanicPhoneNumber: '+855123456789',
        documentTypes: ['selfie'],
      }),
    ).resolves.toBeUndefined();

    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('[KycTelegram] failed'),
      'telegram down',
    );
  });
});
