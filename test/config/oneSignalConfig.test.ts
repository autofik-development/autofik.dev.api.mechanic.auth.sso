import { beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => {
  const sdkConfiguration = { marker: 'sdk-configuration' };
  const mockCreateConfiguration = vi.fn(() => sdkConfiguration);
  const mockCreateNotification = vi.fn();
  return { sdkConfiguration, mockCreateConfiguration, mockCreateNotification };
});

vi.mock('@onesignal/node-onesignal', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@onesignal/node-onesignal')>()),
  createConfiguration: hoisted.mockCreateConfiguration,
  createNotificationWithRetry: hoisted.mockCreateNotification,
}));

import { ApiException } from '@onesignal/node-onesignal';
import { OneSignalClient } from '../../src/config/oneSignalConfig';

const PUSH = {
  externalIds: ['mechanic-uuid-1'],
  heading: 'Verification approved',
  content: 'Your documents have been approved.',
  data: { type: 'KYC_STATUS', status: 'approved' },
};

describe('OneSignalClient', () => {
  beforeEach(() => {
    hoisted.mockCreateNotification.mockReset();
    hoisted.mockCreateConfiguration.mockClear();
  });

  it('configures the SDK with the REST API key only', () => {
    new OneSignalClient({ appId: 'app-id', apiKey: 'rest-key' });

    expect(hoisted.mockCreateConfiguration).toHaveBeenCalledWith({ restApiKey: 'rest-key' });
  });

  it('sends a push to the external_id aliases and returns the notification id', async () => {
    hoisted.mockCreateNotification.mockResolvedValue({
      response: { id: 'notif-1' },
      wasReplayed: false,
    });

    const client = new OneSignalClient({ appId: 'app-id', apiKey: 'rest-key' });
    const result = await client.sendPush(PUSH);

    expect(result).toEqual({ success: true, id: 'notif-1' });
    expect(hoisted.mockCreateNotification).toHaveBeenCalledWith(
      hoisted.sdkConfiguration,
      expect.objectContaining({
        app_id: 'app-id',
        include_aliases: { external_id: ['mechanic-uuid-1'] },
        target_channel: 'push',
        headings: { en: 'Verification approved' },
        contents: { en: 'Your documents have been approved.' },
        data: { type: 'KYC_STATUS', status: 'approved' },
      }),
    );
  });

  it('returns a failure with the error list when OneSignal answers without an id', async () => {
    hoisted.mockCreateNotification.mockResolvedValue({
      response: { id: '', errors: ['All included players are not subscribed'] },
      wasReplayed: false,
    });

    const client = new OneSignalClient({ appId: 'app-id', apiKey: 'rest-key' });
    const result = await client.sendPush(PUSH);

    expect(result).toEqual({ success: false, error: 'All included players are not subscribed' });
  });

  it('serializes object-shaped errors (unknown aliases)', async () => {
    hoisted.mockCreateNotification.mockResolvedValue({
      response: { id: '', errors: { invalid_aliases: { external_id: ['mechanic-uuid-1'] } } },
      wasReplayed: false,
    });

    const client = new OneSignalClient({ appId: 'app-id', apiKey: 'rest-key' });
    const result = await client.sendPush(PUSH);

    expect(result).toEqual({
      success: false,
      error: '{"invalid_aliases":{"external_id":["mechanic-uuid-1"]}}',
    });
  });

  it('falls back to a generic message when there is no id and no errors', async () => {
    hoisted.mockCreateNotification.mockResolvedValue({ response: {}, wasReplayed: false });

    const client = new OneSignalClient({ appId: 'app-id', apiKey: 'rest-key' });
    const result = await client.sendPush(PUSH);

    expect(result).toEqual({ success: false, error: 'No subscribed device for the recipients' });
  });

  it('treats an empty response body as a failure', async () => {
    hoisted.mockCreateNotification.mockResolvedValue({ response: undefined, wasReplayed: false });

    const client = new OneSignalClient({ appId: 'app-id', apiKey: 'rest-key' });
    const result = await client.sendPush(PUSH);

    expect(result).toEqual({ success: false, error: 'No subscribed device for the recipients' });
  });

  it("returns OneSignal's error messages when the request is rejected", async () => {
    hoisted.mockCreateNotification.mockRejectedValue(
      new ApiException(
        403,
        'Unexpected error',
        { errors: ['Access denied', 'Invalid API key'] },
        {},
      ),
    );

    const client = new OneSignalClient({ appId: 'app-id', apiKey: 'rest-key' });
    const result = await client.sendPush(PUSH);

    expect(result).toEqual({ success: false, error: 'Access denied; Invalid API key' });
  });

  it('falls back to the HTTP status when a rejection has no error messages', async () => {
    hoisted.mockCreateNotification.mockRejectedValue(
      new ApiException(500, 'Unexpected error', { errors: [] }, {}),
    );

    const client = new OneSignalClient({ appId: 'app-id', apiKey: 'rest-key' });
    const result = await client.sendPush(PUSH);

    expect(result).toEqual({ success: false, error: 'HTTP 500' });
  });

  it('returns the transport error message when the request never reached OneSignal', async () => {
    hoisted.mockCreateNotification.mockRejectedValue(new TypeError('fetch failed'));

    const client = new OneSignalClient({ appId: 'app-id', apiKey: 'rest-key' });
    const result = await client.sendPush(PUSH);

    expect(result).toEqual({ success: false, error: 'fetch failed' });
  });

  it('handles a rejection with no value at all', async () => {
    hoisted.mockCreateNotification.mockRejectedValue(undefined);

    const client = new OneSignalClient({ appId: 'app-id', apiKey: 'rest-key' });
    const result = await client.sendPush(PUSH);

    expect(result).toEqual({ success: false, error: 'Unknown OneSignal error' });
  });
});
