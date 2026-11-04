import { OneSignalClient } from '../config';
import { KycStatus } from '../enum';

// Push text per review outcome; `pending` is never pushed.
const KYC_STATUS_PUSH: Partial<Record<KycStatus, { heading: string; content: string }>> = {
  [KycStatus.APPROVED]: {
    heading: 'Verification approved',
    content: 'Your documents have been approved. You can now start receiving jobs.',
  },
  [KycStatus.REJECTED]: {
    heading: 'Verification rejected',
    content: 'Your documents were not approved. Please check them and upload them again.',
  },
};

// Push notifications to mechanics through OneSignal, addressed to the
// `external_id` alias = the mechanic's internal uuid (what the mechanic app
// passes to OneSignal.login()), never the public 8-digit mechanicId.
// Best-effort: callers fire and forget, so nothing here may throw — a
// rejection would be unhandled — and a push problem never fails the request
// that triggered it.
export class MechanicNotificationService {
  private client?: OneSignalClient | null;

  async notifyKycStatus(mechanicUuid: string, status: KycStatus): Promise<void> {
    const logTag = '[KycPush]';
    const push = KYC_STATUS_PUSH[status];
    if (!push) return;

    try {
      const client = this.getClient();
      if (!client) {
        console.warn(
          `${logTag} OneSignal not configured (ONESIGNAL_APP_ID, ONESIGNAL_API_KEY); skipped mechanic=${mechanicUuid} status=${status}`,
        );
        return;
      }

      const result = await client.sendPush({
        externalIds: [mechanicUuid],
        heading: push.heading,
        content: push.content,
        data: { type: 'KYC_STATUS', status },
      });
      if (result.success) {
        console.log(
          `${logTag} sent mechanic=${mechanicUuid} status=${status} notificationId=${result.id}`,
        );
      } else {
        console.warn(
          `${logTag} not delivered mechanic=${mechanicUuid} status=${status}: ${result.error}`,
        );
      }
    } catch (err) {
      console.error(
        `${logTag} failed mechanic=${mechanicUuid} status=${status}:`,
        err instanceof Error ? err.message : err,
      );
    }
  }

  // Built on first use; null when either variable is unset, so a missing
  // OneSignal setup only turns the pushes off.
  private getClient(): OneSignalClient | null {
    if (this.client === undefined) {
      const appId = process.env.ONESIGNAL_APP_ID?.trim();
      const apiKey = process.env.ONESIGNAL_API_KEY?.trim();
      this.client = appId && apiKey ? new OneSignalClient({ appId, apiKey }) : null;
    }
    return this.client;
  }
}
