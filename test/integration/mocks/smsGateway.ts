import { vi } from 'vitest';

// The Plasgate SMS gateway boundary. Shared the same way as
// authentikServiceUtiles.ts: setupEnv.ts's `vi.mock` makes every
// `new PlasgateSmsClient(...)` (in UserOtpService and the SMS webhook
// handler) return this same object.
export const smsGatewayMocks = {
  sendOtp: vi.fn(async () => ({
    success: true as const,
    result: { to: '85512345678', messageId: 'integration-test-message-id' },
  })),
  send: vi.fn(async () => ({
    success: true as const,
    result: { to: '85512345678', messageId: 'integration-test-message-id' },
  })),
};

export function resetSmsGatewayMocks(): void {
  Object.values(smsGatewayMocks).forEach((fn) => fn.mockClear());
}
