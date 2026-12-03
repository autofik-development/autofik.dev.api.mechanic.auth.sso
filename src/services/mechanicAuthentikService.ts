import crypto from 'crypto';
import { Repository } from 'typeorm';
import { AuthentikClient, AppDataSource, getRedisClient } from '../config';
import { Mechanic } from '../entities';

export interface ProvisionResult {
  authentikUserId: string;
}

export class MechanicAuthentikServiceUtiles {
  private mechanicRepo: Repository<Mechanic>;
  private client?: AuthentikClient;

  constructor() {
    this.mechanicRepo = AppDataSource.getRepository(Mechanic);
  }

  async provisionMechanic(phone: string, mechanicId: string): Promise<ProvisionResult> {
    try {
      const strippedPhone = phone.replace(/^\+/, '');
      if (!strippedPhone) {
        console.warn(
          `[MechanicAuthentikService] provisionMechanic called with empty phone for mechanicId=${mechanicId}`,
        );
        return { authentikUserId: '' };
      }
      const result = await this.getClient().loginUserByPhone(
        strippedPhone,
        `${strippedPhone}@phone.autofik.dev`,
        crypto.randomUUID(),
      );

      if (!result.success) {
        console.warn(
          `[MechanicAuthentikService] provisionMechanic failed for mechanicId=${mechanicId}: ${result.error}`,
        );
        return { authentikUserId: '' };
      }

      const pk = String(result.user.pk);
      await this.mechanicRepo.update(mechanicId, { authentikUserId: pk });

      return { authentikUserId: pk };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.warn(
        `[MechanicAuthentikService] provisionMechanic threw for mechanicId=${mechanicId}: ${message}`,
      );
      return { authentikUserId: '' };
    }
  }

  async getTokensForUser(
    authentikPk: string,
    phone: string,
  ): Promise<{
    accessToken: string;
    refreshToken: string;
    expiresIn: number;
    sessionUuid?: string;
  }> {
    return this.withMechanicLock(authentikPk, async () => {
      const username = phone.replace(/^\+/, '');
      const freshPassword = crypto.randomBytes(24).toString('base64url');
      await this.getClient().setUserPassword(authentikPk, freshPassword);
      const state = Buffer.from(
        JSON.stringify({ deviceId: phone, nonce: crypto.randomUUID() }),
      ).toString('base64url');
      const { code, codeVerifier } = await this.getClient().getAuthCodeViaRecovery(
        authentikPk,
        state,
        username,
        freshPassword,
      );
      const tokens = await this.getClient().exchangeAuthCode(code, codeVerifier);

      let sessionUuid: string | undefined;
      const found = await this.getClient().findNewestSessionUuid(username, authentikPk);
      if (found.success) {
        sessionUuid = found.uuid;
      } else {
        console.warn(
          '[MechanicAuthentikService] could not capture login session uuid:',
          found.error,
        );
      }

      return { ...tokens, sessionUuid };
    });
  }

  private async withMechanicLock<T>(authentikPk: string, fn: () => Promise<T>): Promise<T> {
    const key = `lock:authentik:mechanic:${authentikPk}`;
    const token = crypto.randomUUID();
    let acquired = false;
    try {
      acquired = (await getRedisClient().set(key, token, 'PX', 30000, 'NX')) === 'OK';
    } catch {
      // Redis unavailable — proceed without lock
    }
    try {
      return await fn();
    } finally {
      if (acquired) {
        try {
          const current = await getRedisClient().get(key);
          if (current === token) await getRedisClient().del(key);
        } catch (err) {
          console.warn(
            '[MechanicAuthentikService] failed to release lock for authentikPk:',
            authentikPk,
            err,
          );
        }
      }
    }
  }

  buildAuthUrl(deviceId: string, nonce: string): string {
    const state = Buffer.from(JSON.stringify({ deviceId, nonce })).toString('base64url');
    return this.getClient().buildAuthUrl(state);
  }

  async exchangeCode(
    code: string,
    codeVerifier?: string,
  ): Promise<{
    accessToken: string;
    refreshToken: string;
    expiresIn: number;
    preferredUsername: string;
    authentikPk: string;
    sessionUuid?: string;
  }> {
    const tokens = await this.getClient().exchangeAuthCode(code, codeVerifier);
    const userInfo = await this.getClient().getUserInfo(tokens.accessToken);
    if (!userInfo.success) {
      throw new Error('Failed to get user info from Authentik after code exchange');
    }
    const preferredUsername: string = userInfo.user.preferred_username || '';
    const found = await this.getClient().findUserByUsername(preferredUsername);
    if (!found.success || !found.user) {
      throw new Error(`Authentik user not found for username: ${preferredUsername}`);
    }

    let sessionUuid: string | undefined;
    const session = await this.getClient().findNewestSessionUuid(
      preferredUsername,
      String(found.user.pk),
    );
    if (session.success) {
      sessionUuid = session.uuid;
    } else {
      console.warn(
        '[MechanicAuthentikService] could not capture login session uuid:',
        session.error,
      );
    }

    return {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresIn: tokens.expiresIn,
      preferredUsername,
      authentikPk: String(found.user.pk),
      sessionUuid,
    };
  }

  async refreshOAuthToken(
    refreshToken: string,
  ): Promise<{ accessToken: string; refreshToken: string; expiresIn: number }> {
    return await this.getClient().refreshOAuthToken(refreshToken);
  }

  async revokeAccessToken(accessToken: string): Promise<void> {
    const result = await this.getClient().revokeToken(accessToken, 'access_token');
    if (!result.success) {
      console.warn('[MechanicAuthentikService] revokeAccessToken failed:', result.error);
    }
  }

  async revokeRefreshToken(refreshToken: string): Promise<void> {
    const result = await this.getClient().revokeToken(refreshToken, 'refresh_token');
    if (!result.success) {
      console.warn('[MechanicAuthentikService] revokeRefreshToken failed:', result.error);
    }
  }

  async terminateUserSessions(username: string, authentikPk: string): Promise<void> {
    const result = await this.getClient().deleteUserSessions(username, authentikPk);
    if (!result.success) {
      console.warn('[MechanicAuthentikService] terminateUserSessions failed:', result.error);
    }
  }

  async terminateSession(sessionUuid: string): Promise<void> {
    const result = await this.getClient().deleteSessionByUuid(sessionUuid);
    if (!result.success) {
      console.warn('[MechanicAuthentikService] terminateSession failed:', result.error);
    }
  }

  async getLatestAccessTokenPk(authentikPk: string): Promise<number | null> {
    const result = await this.getClient().getLatestAccessTokenPk(authentikPk);
    if (!result.success) {
      console.warn('[MechanicAuthentikService] getLatestAccessTokenPk failed:', result.error);
    }
    return result.pk;
  }

  async deleteAccessTokenByPk(pk: number): Promise<void> {
    const result = await this.getClient().deleteAccessTokenByPk(pk);
    if (!result.success) {
      console.warn('[MechanicAuthentikService] deleteAccessTokenByPk failed:', result.error);
    }
  }

  async purgeUserOauthTokens(authentikPk: string): Promise<void> {
    const result = await this.getClient().deleteUserOauthTokens(authentikPk);
    if (!result.success) {
      console.warn('[MechanicAuthentikService] purgeUserOauthTokens failed:', result.error);
    }
  }

  // Deletes this application's tokens only. The Authentik user and any other
  // application's tokens stay.
  async purgeMechanicAppTokens(authentikPk: string): Promise<void> {
    const result = await this.getClient().deleteUserAppTokens(
      authentikPk,
      process.env.AUTHENTIK_MECHANIC_FREELAND_APP_SLUG || '',
    );
    if (!result.success) {
      console.warn('[MechanicAuthentikService] purgeMechanicAppTokens failed:', result.error);
    }
  }

  async endSession(params: {
    accessTokens?: string[];
    refreshToken?: string;
    sessionUuid?: string;
    username?: string;
    authentikUserId?: string;
  }): Promise<void> {
    const steps: Promise<void>[] = (params.accessTokens ?? []).map((token) =>
      this.revokeAccessToken(token),
    );
    if (params.refreshToken) {
      steps.push(this.revokeRefreshToken(params.refreshToken));
    }
    if (params.sessionUuid) {
      steps.push(this.terminateSession(params.sessionUuid));
    } else if (params.username && params.authentikUserId) {
      steps.push(this.terminateUserSessions(params.username, params.authentikUserId));
    }
    await Promise.allSettled(steps);
  }

  private getClient(): AuthentikClient {
    if (!this.client) {
      const env = (name: string) => {
        const v = process.env[name];
        if (!v) throw new Error(`Missing required environment variable: ${name}`);
        return v;
      };
      this.client = new AuthentikClient({
        baseUrl: env('AUTHENTIK_URL'),
        clientId: env('AUTHENTIK_MECHANIC_FREELAND_CLIENT_ID'),
        clientSecret: env('AUTHENTIK_MECHANIC_FREELAND_CLIENT_SECRET'),
        redirectUri: env('AUTHENTIK_MECHANIC_FREELAND_REDIRECT_URI'),
        apiToken: env('AUTHENTIK_API_TOKEN'),
      });
    }
    return this.client;
  }
}
