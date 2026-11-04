import {
  ApiException,
  Configuration,
  Notification,
  createConfiguration,
  createNotificationWithRetry,
} from '@onesignal/node-onesignal';
import { traceExternalCall } from '../utils/telemetryUtiles';

export interface OneSignalConfig {
  appId: string;
  apiKey: string;
}

export interface OneSignalPush {
  // OneSignal `external_id` aliases: the SSO account uuids the apps pass to
  // OneSignal.login() (the SOS service pushes to the same alias).
  externalIds: string[];
  heading: string;
  content: string;
  data?: Record<string, unknown>;
}

export type OneSignalResult = { success: true; id: string } | { success: false; error: string };

// OneSignal reports errors either as a list of messages or, for unknown
// aliases, as an object keyed by alias type.
function describeErrors(errors: unknown): string | undefined {
  if (Array.isArray(errors)) return errors.length > 0 ? errors.join('; ') : undefined;
  if (errors && typeof errors === 'object') return JSON.stringify(errors);
  return undefined;
}

function describeFailure(error: unknown): string {
  if (error instanceof ApiException) {
    return error.errorMessages.join('; ') || `HTTP ${error.code}`;
  }
  return (error as Error | undefined)?.message || 'Unknown OneSignal error';
}

export class OneSignalClient {
  private configuration: Configuration;
  private appId: string;

  constructor(config: OneSignalConfig) {
    this.appId = config.appId;
    // Sending only needs the REST API key; the organization API key is for
    // managing apps and keys, which this service never does.
    this.configuration = createConfiguration({ restApiKey: config.apiKey });
  }

  // Never throws. The SDK retries 429/503 and network errors under one
  // idempotency key, so a retry never delivers the push twice. A 200 without
  // a notification id is how OneSignal says none of the external ids has a
  // subscribed device, so it is a failure too.
  async sendPush(push: OneSignalPush): Promise<OneSignalResult> {
    return traceExternalCall(
      'onesignal.createNotification',
      { 'peer.service': 'onesignal', 'onesignal.recipients': push.externalIds.length },
      async (): Promise<OneSignalResult> => {
        try {
          const notification = new Notification();
          notification.app_id = this.appId;
          notification.include_aliases = { external_id: push.externalIds };
          notification.target_channel = 'push';
          notification.headings = { en: push.heading };
          notification.contents = { en: push.content };
          notification.data = push.data;

          const { response } = await createNotificationWithRetry(this.configuration, notification);
          if (!response?.id) {
            return {
              success: false,
              error: describeErrors(response?.errors) || 'No subscribed device for the recipients',
            };
          }
          return { success: true, id: response.id };
        } catch (error) {
          return { success: false, error: describeFailure(error) };
        }
      },
      (result) => (result.success ? undefined : result.error),
    );
  }
}
