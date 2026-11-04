import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => {
  const mockSendPush = vi.fn();
  const MockOneSignalClient = vi.fn().mockImplementation(function () {
    return { sendPush: mockSendPush };
  });
  return { mockSendPush, MockOneSignalClient };
});

vi.mock('../../src/config', () => ({
  OneSignalClient: hoisted.MockOneSignalClient,
}));

import { MechanicNotificationService } from '../../src/services/mechanicNotificationService';
import { KycStatus } from '../../src/enum';

const MECHANIC_UUID = 'mechanic-uuid-1';

describe('MechanicNotificationService.notifyKycStatus', () => {
  let logSpy: ReturnType<typeof vi.spyOn>;
  let warnSpy: ReturnType<typeof vi.spyOn>;
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('ONESIGNAL_APP_ID', 'app-id');
    vi.stubEnv('ONESIGNAL_API_KEY', 'rest-key');
    hoisted.mockSendPush.mockResolvedValue({ success: true, id: 'notif-1' });
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('pushes the approval to the mechanic uuid with a KYC_STATUS payload', async () => {
    await new MechanicNotificationService().notifyKycStatus(MECHANIC_UUID, KycStatus.APPROVED);

    expect(hoisted.MockOneSignalClient).toHaveBeenCalledWith({
      appId: 'app-id',
      apiKey: 'rest-key',
    });
    expect(hoisted.mockSendPush).toHaveBeenCalledWith({
      externalIds: [MECHANIC_UUID],
      heading: 'Verification approved',
      content: 'Your documents have been approved. You can now start receiving jobs.',
      data: { type: 'KYC_STATUS', status: 'approved' },
    });
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('notificationId=notif-1'));
  });

  it('pushes the rejection with its own text', async () => {
    await new MechanicNotificationService().notifyKycStatus(MECHANIC_UUID, KycStatus.REJECTED);

    expect(hoisted.mockSendPush).toHaveBeenCalledWith(
      expect.objectContaining({
        heading: 'Verification rejected',
        data: { type: 'KYC_STATUS', status: 'rejected' },
      }),
    );
  });

  it('never pushes a pending status', async () => {
    await new MechanicNotificationService().notifyKycStatus(MECHANIC_UUID, KycStatus.PENDING);

    expect(hoisted.MockOneSignalClient).not.toHaveBeenCalled();
    expect(hoisted.mockSendPush).not.toHaveBeenCalled();
  });

  it('skips with a warning when the OneSignal credentials are not set', async () => {
    vi.stubEnv('ONESIGNAL_API_KEY', '  ');

    await new MechanicNotificationService().notifyKycStatus(MECHANIC_UUID, KycStatus.APPROVED);

    expect(hoisted.MockOneSignalClient).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('OneSignal not configured'));
  });

  it('skips when the app id is missing', async () => {
    vi.stubEnv('ONESIGNAL_APP_ID', '');

    await new MechanicNotificationService().notifyKycStatus(MECHANIC_UUID, KycStatus.APPROVED);

    expect(hoisted.MockOneSignalClient).not.toHaveBeenCalled();
  });

  it('builds the client once and reuses it', async () => {
    const service = new MechanicNotificationService();

    await service.notifyKycStatus(MECHANIC_UUID, KycStatus.APPROVED);
    await service.notifyKycStatus(MECHANIC_UUID, KycStatus.REJECTED);

    expect(hoisted.MockOneSignalClient).toHaveBeenCalledTimes(1);
    expect(hoisted.mockSendPush).toHaveBeenCalledTimes(2);
  });

  it('logs a warning when OneSignal did not deliver the push', async () => {
    hoisted.mockSendPush.mockResolvedValue({ success: false, error: 'not subscribed' });

    await new MechanicNotificationService().notifyKycStatus(MECHANIC_UUID, KycStatus.APPROVED);

    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('not delivered'));
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('not subscribed'));
  });

  it('never rejects, even when sending throws an Error', async () => {
    hoisted.mockSendPush.mockRejectedValue(new Error('boom'));

    await expect(
      new MechanicNotificationService().notifyKycStatus(MECHANIC_UUID, KycStatus.APPROVED),
    ).resolves.toBeUndefined();
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('[KycPush] failed'), 'boom');
  });

  it('never rejects when a non-Error value is thrown', async () => {
    hoisted.mockSendPush.mockRejectedValue('weird');

    await expect(
      new MechanicNotificationService().notifyKycStatus(MECHANIC_UUID, KycStatus.APPROVED),
    ).resolves.toBeUndefined();
    expect(errorSpy).toHaveBeenCalledWith(expect.any(String), 'weird');
  });
});
