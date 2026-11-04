import { beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => {
  const mockPost = vi.fn();
  const mockCreate = vi.fn(() => ({ post: mockPost }));
  return { mockPost, mockCreate };
});

vi.mock('axios', () => ({
  default: { create: hoisted.mockCreate },
}));

import { TelegramBotClient } from '../../src/config/telegramBotConfig';

describe('TelegramBotClient', () => {
  beforeEach(() => {
    hoisted.mockPost.mockReset();
    hoisted.mockCreate.mockClear();
  });

  it('configures the Telegram Bot API base URL', () => {
    new TelegramBotClient({ botToken: 'bot-token' });

    expect(hoisted.mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        baseURL: 'https://api.telegram.org',
        headers: { 'Content-Type': 'application/json' },
      }),
    );
  });

  it('sends a message to the configured chat', async () => {
    hoisted.mockPost.mockResolvedValue({
      data: { ok: true, result: { message_id: 1, chat: { id: 123, type: 'private' } } },
    });

    const result = await new TelegramBotClient({ botToken: 'bot-token' }).sendMessage(
      '123',
      'KYC submitted',
    );

    expect(result).toEqual({
      success: true,
      result: { message_id: 1, chat: { id: 123, type: 'private' } },
    });
    expect(hoisted.mockPost).toHaveBeenCalledWith('/botbot-token/sendMessage', {
      chat_id: '123',
      text: 'KYC submitted',
      disable_web_page_preview: true,
    });
  });

  it('returns the Bot API description for a rejected request', async () => {
    hoisted.mockPost.mockResolvedValue({ data: { ok: false, description: 'Bad Request' } });

    await expect(
      new TelegramBotClient({ botToken: 'bot-token' }).sendMessage(123, 'KYC submitted'),
    ).resolves.toEqual({ success: false, error: 'Bad Request' });
  });

  it('returns the network error when the request throws', async () => {
    hoisted.mockPost.mockRejectedValue(new Error('network down'));

    await expect(
      new TelegramBotClient({ botToken: 'bot-token' }).sendMessage(123, 'KYC submitted'),
    ).resolves.toEqual({ success: false, error: 'network down' });
  });

  it('includes the message thread ID when sending to a channel topic', async () => {
    hoisted.mockPost.mockResolvedValue({
      data: { ok: true, result: { message_id: 1, chat: { id: -100123, type: 'channel' } } },
    });

    await new TelegramBotClient({ botToken: 'bot-token' }).sendMessage('-100123', 'KYC submitted', {
      messageThreadId: '10572',
    });

    expect(hoisted.mockPost).toHaveBeenCalledWith('/botbot-token/sendMessage', {
      chat_id: '-100123',
      text: 'KYC submitted',
      disable_web_page_preview: true,
      message_thread_id: '10572',
    });
  });
});
