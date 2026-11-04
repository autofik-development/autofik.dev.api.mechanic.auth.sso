import crypto from 'crypto';
import { Repository } from 'typeorm';
import { AuthentikClient, AppDataSource, getRedisClient } from '../config';
import { User } from '../entities';

export interface ProvisionResult {
  authentikSub: string;
}

export class AuthentikServiceUtiles {
  private userRepo: Repository<User>;
  private client?: AuthentikClient;

  constructor() {
    this.userRepo = AppDataSource.getRepository(User);
  }

  async provisionUser(phone: string, userId: string): Promise<ProvisionResult> {
    try {
      const strippedPhone = phone.replace(/^\+/, '');
      if (!strippedPhone) {
        console.warn(
          `[AuthentikService] provisionUser called with empty phone for userId=${userId}`,
        );
        return { authentikSub: '' };
      }
      const result = await this.getClient().loginUserByPhone(
        strippedPhone,
        `${strippedPhone}@phone.autofik.dev`,
        crypto.randomUUID(),
      );

      if (!result.success) {
        console.warn(
          `[AuthentikService] provisionUser failed for userId=${userId}: ${result.error}`,
        );
        return { authentikSub: '' };
      }

      const pk = String(result.user.pk);
      await this.userRepo.update(userId, { authentikUserId: pk });

      return { authentikSub: pk };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.warn(`[AuthentikService] provisionUser threw for userId=${userId}: ${message}`);
      return { authentikSub: '' };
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
    return this.withUserLock(authentikPk, async () => {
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

      // Identify the Authentik session this login flow just created, while
      // still inside the per-user lock (so a concurrent login can't be the
      // "newest"). Stored per device session, it lets logout delete exactly
      // this session instead of sweeping the user's. Best-effort: without it,
      // logout skips session deletion and the session self-expires (~1 day).
      let sessionUuid: string | undefined;
      const found = await this.getClient().findNewestSessionUuid(username, authentikPk);
      if (found.success) {
        sessionUuid = found.uuid;
      } else {
        console.warn('[AuthentikService] could not capture login session uuid:', found.error);
      }

      return { ...tokens, sessionUuid };
    });
  }

  // Prevents concurrent logins for the same user from overwriting each other's
  // temporary password mid-flow. Falls through silently if Redis is unavailable.
  private async withUserLock<T>(authentikPk: string, fn: () => Promise<T>): Promise<T> {
    const key = `lock:authentik:${authentikPk}`;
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
        } catch {
          /* ignore */
        }
      }
    }
  }

  async setProfileVerified(authentikPk: string): Promise<void> {
    await this.getClient().setUserAttributes(authentikPk, { profile_verified: true });
  }

  async assignRoleGroup(authentikPk: string, groupName: string): Promise<void> {
    await this.getClient().addUserToGroup(authentikPk, groupName);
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

    // Same session-uuid capture as getTokensForUser, so browser-flow logins
    // also get per-device session deletion at logout. This path runs without
    // the per-user lock, so a concurrent login could in theory be the
    // "newest" — worst case logout deletes a sibling login artifact, never
    // its tokens. Best-effort.
    let sessionUuid: string | undefined;
    const session = await this.getClient().findNewestSessionUuid(
      preferredUsername,
      String(found.user.pk),
    );
    if (session.success) {
      sessionUuid = session.uuid;
    } else {
      console.warn('[AuthentikService] could not capture login session uuid:', session.error);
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
      console.warn('[AuthentikService] revokeAccessToken failed:', result.error);
    }
  }

  async revokeRefreshToken(refreshToken: string): Promise<void> {
    const result = await this.getClient().revokeToken(refreshToken, 'refresh_token');
    if (!result.success) {
      console.warn('[AuthentikService] revokeRefreshToken failed:', result.error);
    }
  }

  async terminateUserSessions(username: string, authentikPk: string): Promise<void> {
    const result = await this.getClient().deleteUserSessions(username, authentikPk);
    if (!result.success) {
      console.warn('[AuthentikService] terminateUserSessions failed:', result.error);
    }
  }

  async terminateSession(sessionUuid: string): Promise<void> {
    const result = await this.getClient().deleteSessionByUuid(sessionUuid);
    if (!result.success) {
      console.warn('[AuthentikService] terminateSession failed:', result.error);
    }
  }

  // Identity of the access token minted moments ago — see the client method for
  // why "highest pk" is the newest token. Returns null rather than throwing:
  // every caller treats this as best-effort bookkeeping.
  async getLatestAccessTokenPk(authentikPk: string): Promise<number | null> {
    const result = await this.getClient().getLatestAccessTokenPk(authentikPk);
    if (!result.success) {
      console.warn('[AuthentikService] getLatestAccessTokenPk failed:', result.error);
    }
    return result.pk;
  }

  async deleteAccessTokenByPk(pk: number): Promise<void> {
    const result = await this.getClient().deleteAccessTokenByPk(pk);
    if (!result.success) {
      console.warn('[AuthentikService] deleteAccessTokenByPk failed:', result.error);
    }
  }

  async purgeUserOauthTokens(authentikPk: string): Promise<void> {
    const result = await this.getClient().deleteUserOauthTokens(authentikPk);
    if (!result.success) {
      console.warn('[AuthentikService] purgeUserOauthTokens failed:', result.error);
    }
  }

  // Manual stand-in for OIDC's end-session endpoint. That endpoint identifies
  // the session to end purely from the caller's browser cookie — this backend
  // never holds one (logins are driven server-side via recovery-code
  // exchange), so calling it does nothing real. This does the same net
  // effect ourselves through the admin/OAuth APIs: revoke the specific
  // access/refresh tokens by value, and delete Authentik login sessions —
  // exactly one when `sessionUuid` identifies the device's own session
  // (per-device logout), or the user's whole set when only `username` +
  // `authentikUserId` are given (logout-all / legacy rows have no uuid, and
  // those sessions self-expire within ~a day anyway). The steps are
  // independent, so they run in parallel — this sits on the user-facing
  // logout path and must not serialize several Authentik round-trips.
  // Failures are logged by each step, never thrown.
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
        clientId: env('AUTHENTIK_CLIENT_ID'),
        clientSecret: env('AUTHENTIK_CLIENT_SECRET'),
        redirectUri: env('AUTHENTIK_REDIRECT_URI'),
        apiToken: env('AUTHENTIK_API_TOKEN'),
      });
    }
    return this.client;
  }
}
