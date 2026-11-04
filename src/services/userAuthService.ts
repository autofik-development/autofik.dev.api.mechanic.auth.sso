import crypto from 'crypto';
import { UserAuthRepository } from '../repositories';
import {
  AuthError,
  AuthentikServiceUtiles,
  SessionServiceUtiles,
  bindAccessTokenToSession,
  formatLocalTimestamp,
  markAccessTokenRevoked,
  rememberAuthentikTokenPk,
  resolveAccessTokenSession,
  revokeBoundAccessToken,
  takeAuthentikTokenPk,
  suppressBackchannelLogout,
  isBackchannelLogoutSuppressed,
} from '../utils';
import { UserDeviceService } from './userDeviceService';
import { UserOtpService } from './userOtpService';
import { VerifyOtpParams, VerifySmsOtpParams, VerifyOtpResult, OtpRequestResult } from './types';
import { UserService } from './userService';
import { AuthProvider, Channel, Language, LoginType, TokenStatus, UserStatus } from '../enum';
import { getRedisClient } from '../config';

const E164_PATTERN = /^\+[1-9]\d{6,14}$/;

export class UserAuthService {
  private otpService = new UserOtpService();
  private userService = new UserService();
  private sessionService = new SessionServiceUtiles();
  private deviceService = new UserDeviceService();
  private userAuthRepository = new UserAuthRepository();
  private authentikService = new AuthentikServiceUtiles();

  async requestOtp(phoneRaw: string, appHash?: string, lang?: Language): Promise<OtpRequestResult> {
    const phone = this.normalizePhone(phoneRaw);
    if (!phone) {
      throw new AuthError(
        'INVALID_PHONE',
        400,
        'A valid phone number in E.164 format (e.g. +628123456789) is required',
      );
    }
    const existingUser = await this.userService.findByPhone(phone);
    return await this.otpService.requestOtp(phone, existingUser?.id, appHash, lang);
  }

  async requestSmsOtp(
    phoneRaw: string,
    appHash?: string,
    lang?: Language,
  ): Promise<OtpRequestResult> {
    const phone = this.normalizePhone(phoneRaw);
    if (!phone) {
      throw new AuthError(
        'INVALID_PHONE',
        400,
        'A valid phone number in E.164 format (e.g. +628123456789) is required',
      );
    }
    const existingUser = await this.userService.findByPhone(phone);
    return await this.otpService.sendSmsOtp(phone, existingUser?.id, appHash, lang);
  }

  async verifySmsOtp(params: VerifySmsOtpParams): Promise<VerifyOtpResult> {
    if (!params.requestId && !params.phone) {
      throw new AuthError('INVALID_PHONE', 400, 'Either phone or requestId is required');
    }

    const verification = await this.otpService.verifyOtp(
      params.requestId || params.phone!,
      params.code,
      { fromPhone: !params.requestId },
    );
    if (!verification.verified) {
      throw new AuthError('INVALID_OTP', 400, verification.error || 'Invalid OTP');
    }

    const phone = this.normalizePhone(verification.phone ?? params.phone ?? '');
    if (!phone) {
      throw new AuthError(
        'INVALID_PHONE',
        400,
        'A valid phone number in E.164 format (e.g. +628123456789) is required',
      );
    }

    return await this.finalizeLogin(
      phone,
      LoginType.PHONE,
      AuthProvider.PHONE,
      verification.otpToken!,
      params,
    );
  }

  async verifyOtp(params: VerifyOtpParams): Promise<VerifyOtpResult> {
    if (!params.requestId && !params.phone) {
      throw new AuthError('INVALID_PHONE', 400, 'Either phone or requestId is required');
    }

    const verification = await this.otpService.verifyOtp(
      params.requestId || params.phone!,
      params.code,
      { fromPhone: !params.requestId },
    );
    if (!verification.verified) {
      throw new AuthError('INVALID_OTP', 400, verification.error || 'Invalid OTP');
    }

    const phone = this.normalizePhone(verification.phone ?? params.phone ?? '');
    if (!phone) {
      throw new AuthError(
        'INVALID_PHONE',
        400,
        'A valid phone number in E.164 format (e.g. +628123456789) is required',
      );
    }

    const isSms = verification.channel === Channel.OTP_SMS;
    const loginType = isSms ? LoginType.PHONE : LoginType.TELEGRAM;
    const authProvider = isSms ? AuthProvider.PHONE : AuthProvider.TELEGRAM;

    return await this.finalizeLogin(phone, loginType, authProvider, verification.otpToken!, params);
  }

  async resendOtp(phoneRaw: string, appHash?: string, lang?: Language): Promise<OtpRequestResult> {
    const phone = this.normalizePhone(phoneRaw);
    if (!phone) {
      throw new AuthError(
        'INVALID_PHONE',
        400,
        'A valid phone number in E.164 format (e.g. +628123456789) is required',
      );
    }
    const existingUser = await this.userService.findByPhone(phone);
    return await this.otpService.resendOtp(phone, existingUser?.id, appHash, lang);
  }

  // `currentAccessToken` is the caller's outgoing access token, optionally sent
  // in the request body. It exists purely so the superseded token can also be
  // revoked at Authentik: the bearer on this endpoint is the session UUID and
  // Redis holds only a SHA-256 hash, so this is the one point where the literal
  // token value is available, and Authentik's revoke endpoint needs the value.
  // Omitting it keeps the old behaviour — the token dies locally but lingers in
  // Authentik's token list until it expires.
  async refreshSession(
    sessionId: string,
    currentAccessToken?: string,
  ): Promise<{
    state: 'refresh';
    accessToken: string;
    accessTokenExpiresAt: string;
    refreshToken: string;
    refreshTokenExpiresAt: string;
  }> {
    const record = await this.sessionService.findById(sessionId);
    if (!record || !record.user || !record.refreshToken) {
      throw new AuthError('INVALID_SESSION', 401, 'Session not found or expired');
    }

    // Resolve the claimed token's owner BEFORE anything rewrites the bindings,
    // and only honour it if it really belongs to this session. Skipping this
    // would turn the body field into a revocation oracle: any caller holding
    // one valid session could post another user's access token and have us
    // revoke it at Authentik.
    const ownsClaimedToken =
      !!currentAccessToken && (await resolveAccessTokenSession(currentAccessToken)) === sessionId;

    let minted: { accessToken: string; refreshToken: string; expiresIn: number };
    try {
      minted = await this.authentikService.refreshOAuthToken(record.refreshToken);
    } catch {
      throw new AuthError('AUTHENTIK_ERROR', 503, 'Failed to refresh with identity provider');
    }

    await this.sessionService.updateRefreshToken(sessionId, minted.refreshToken);
    // Kill the token this refresh supersedes. Without it the previous access
    // token stays signature-valid and bound to this same (still live) session,
    // so it keeps authenticating until its own exp — refreshing would not cut
    // off a leaked token. Ordered before the new binding: both share the one
    // reverse pointer, so revoking after would revoke what we just minted.
    // Deliberately after the Authentik call succeeds — a failed refresh must
    // leave the caller's current token working.
    await revokeBoundAccessToken(sessionId);
    await bindAccessTokenToSession(minted.accessToken, sessionId, minted.expiresIn);
    // Same kill, one layer up, so Authentik's token list shows this device's
    // new token alone instead of accumulating a row per refresh.
    //
    // Two independent routes, because neither covers every case:
    //  - the pk this session recorded at its last mint, deleted via the admin
    //    API. Needs no client cooperation and actually removes the row.
    //  - /application/o/revoke/ on the token the client volunteered, when it
    //    sent one. Kept as a belt-and-braces path for tokens minted before pk
    //    tracking existed, whose pk was never recorded.
    // Both are best-effort: this runs after the refresh has already succeeded,
    // and the local revoke above is what actually protects this API.
    await this.dropSupersededAuthentikToken(
      sessionId,
      record.user.authentikUserId,
      minted.expiresIn,
    );
    if (ownsClaimedToken) {
      await this.authentikService.revokeAccessToken(currentAccessToken as string);
    }
    // Keep the stored sid aligned with the newest token so back-channel logout
    // keeps matching this one device even after the Authentik session rotates.
    await this.sessionService.syncAuthentikSid(sessionId, minted.accessToken);

    // Sliding session: a successful refresh is proof of activity, so the
    // 30-day window restarts from now. Only 30 days of *inactivity* forces a
    // new OTP login; stolen-session risk is handled by revocation
    // (logout, logout/all, back-channel), not by a hard time cap.
    const slidExpiry = await this.sessionService.extendExpiry(sessionId);

    return {
      state: 'refresh',
      accessToken: minted.accessToken,
      accessTokenExpiresAt: formatLocalTimestamp(new Date(Date.now() + minted.expiresIn * 1000)),
      refreshToken: sessionId,
      refreshTokenExpiresAt: formatLocalTimestamp(slidExpiry),
    };
  }

  // Deletes this session's previous access-token row from Authentik, then
  // records the pk of the row the refresh just created so the NEXT refresh can
  // do the same. First refresh after deploy (or after a Redis flush) has no
  // remembered pk — it deletes nothing and starts the chain by recording.
  //
  // The pk lookup keys on "highest pk for this user", which is only the token
  // we minted if no other mint for the same user lands in between. Two devices
  // refreshing in the same instant can therefore record each other's pk — the
  // damage is bounded and self-healing (each row still gets deleted by
  // whichever session remembered it, exactly once), because takeAuthentikTokenPk
  // consumes the pk atomically per session and deleteAccessTokenByPk treats
  // 404 as success.
  private async dropSupersededAuthentikToken(
    sessionId: string,
    authentikUserId: string | undefined,
    newTokenTtlSeconds: number,
  ): Promise<void> {
    const oldPk = await takeAuthentikTokenPk(sessionId);
    if (oldPk !== null) {
      await this.authentikService.deleteAccessTokenByPk(oldPk);
    }

    // Legacy sessions predate authentikUserId capture; they simply never join
    // the chain, and their rows expire naturally.
    if (!authentikUserId) return;
    const newPk = await this.authentikService.getLatestAccessTokenPk(authentikUserId);
    if (newPk !== null) {
      await rememberAuthentikTokenPk(sessionId, newPk, newTokenTtlSeconds);
    }
  }

  // Per-device logout: everything revoked belongs to exactly this session —
  // its tokens (the row always holds the device's current refresh token) and
  // its own Authentik login session (uuid captured at login). Other devices'
  // tokens and sessions are never touched; the user-wide sweeps are reserved
  // for logoutAllDevices. Legacy rows without a captured uuid skip the
  // Authentik session delete — those sessions self-expire within ~a day.
  async logout(sessionId: string, bearerToken?: string, bodyAccessToken?: string): Promise<void> {
    if (bearerToken) await markAccessTokenRevoked(bearerToken);
    if (bodyAccessToken) await markAccessTokenRevoked(bodyAccessToken);

    const record = await this.sessionService.findById(sessionId);
    // Deleting our own Authentik session below makes Authentik POST a
    // back-channel echo; its sid maps to this row, which may not be UNAUTH
    // yet when the echo lands. The flag closes that race window.
    if (record?.userId) await suppressBackchannelLogout(record.userId);
    await this.authentikService.endSession({
      accessTokens: [bearerToken, bodyAccessToken].filter((t): t is string => !!t),
      refreshToken: record?.refreshToken ?? undefined,
      sessionUuid: record?.authentikSessionUuid ?? undefined,
    });
    await this.sessionService.revoke(sessionId);
  }

  // Handles an OIDC back-channel logout notification from Authentik (already
  // signature-verified by the caller). Prefers the token's `sid` — it maps to
  // exactly one device's session, so e.g. an admin terminating one Authentik
  // session logs out only that device. Falls back to `sub` (hashed user id),
  // which can only be resolved user-wide. Either way, echoes of logouts we
  // initiated ourselves are ignored: our own sweeps delete ALL of the user's
  // Authentik sessions, so the echoes carry other devices' sids too — acting
  // on them would turn a per-device logout into logout-everywhere.
  async handleBackchannelLogout(params: { sub?: string; sid?: string }): Promise<void> {
    if (params.sid) {
      const session = await this.sessionService.findByAuthentikSid(params.sid);
      if (session) {
        if (session.status !== TokenStatus.SUCCESS) return; // stale echo/retry — already dead
        if (await isBackchannelLogoutSuppressed(session.userId)) return;
        await this.sessionService.revoke(session.id);
        return;
      }
      // sid never seen — token predates sid capture; fall through to sub.
    }

    if (!params.sub) {
      console.warn('[BackchannelLogout] no matching session for sid and no sub claim');
      return;
    }
    const user = await this.userService.findByAuthentikSub(params.sub);
    if (!user) {
      console.warn(`[BackchannelLogout] no local user for sub=${params.sub.slice(0, 8)}…`);
      return;
    }
    if (await isBackchannelLogoutSuppressed(user.id)) {
      return;
    }
    await this.sessionService.revokeAllForUser(user.id);
  }

  // Global logout: deletes every Authentik session and OAuth token for the
  // user via the admin API, and revokes all local sessions. Revoking the local
  // rows is what actually kills other devices' access tokens — the middleware
  // rejects a bound JWT once its session row is no longer SUCCESS.
  async logoutAllDevices(
    sessionId: string,
    bearerToken?: string,
    bodyAccessToken?: string,
  ): Promise<void> {
    if (bearerToken) await markAccessTokenRevoked(bearerToken);
    if (bodyAccessToken) await markAccessTokenRevoked(bodyAccessToken);

    const record = await this.sessionService.findById(sessionId);
    // Everything is being revoked here anyway — suppress the resulting
    // back-channel echo so it doesn't do redundant work.
    if (record?.userId) await suppressBackchannelLogout(record.userId);
    // Authentik usernames are the phone number without the leading '+' (same
    // convention as provisionUser); the sessions endpoint can only filter by
    // username, not by user pk.
    await this.authentikService.endSession({
      accessTokens: [bearerToken, bodyAccessToken].filter((t): t is string => !!t),
      username: record?.user?.phoneNumber?.replace(/^\+/, ''),
      authentikUserId: record?.user?.authentikUserId,
    });
    if (record?.user?.authentikUserId) {
      // Admin-API delete by user — the OAuth revoke endpoint returns 200 even
      // for token strings it doesn't recognize, so this is the reliable sweep
      // of every refresh/access token the user holds, not just this device's.
      await this.authentikService.purgeUserOauthTokens(record.user.authentikUserId).catch(() => {});
    }
    if (record?.userId) {
      await this.sessionService.revokeAllForUser(record.userId);
    } else {
      await this.sessionService.revoke(sessionId);
    }
  }

  async buildOAuthUrl(deviceId: string, cookieToken: string): Promise<string> {
    const nonce = crypto.randomUUID();
    await getRedisClient().set(`oauth:nonce:${cookieToken}`, nonce, 'EX', 300);
    return this.authentikService.buildAuthUrl(deviceId, nonce);
  }

  async handleOAuthCallback(
    code: string,
    state: string,
    params: { ipAddress?: string; userAgent?: string; cookieToken?: string },
  ): Promise<VerifyOtpResult> {
    let clientDeviceId: string;
    try {
      const decoded = JSON.parse(Buffer.from(state, 'base64url').toString());

      if (!params.cookieToken) {
        throw new AuthError('INVALID_STATE', 400, 'OAuth session cookie missing');
      }
      const storedNonce = await getRedisClient().get(`oauth:nonce:${params.cookieToken}`);
      if (!storedNonce || decoded.nonce !== storedNonce) {
        throw new AuthError('INVALID_STATE', 400, 'OAuth state mismatch');
      }
      await getRedisClient().del(`oauth:nonce:${params.cookieToken}`);

      clientDeviceId = decoded.deviceId || crypto.randomUUID();
    } catch (err) {
      if (err instanceof AuthError) throw err;
      clientDeviceId = crypto.randomUUID();
    }

    let oauthResult: {
      accessToken: string;
      refreshToken: string;
      expiresIn: number;
      preferredUsername: string;
      authentikPk: string;
      sessionUuid?: string;
    };
    try {
      oauthResult = await this.authentikService.exchangeCode(code);
    } catch (err) {
      throw new AuthError(
        'OAUTH_ERROR',
        502,
        err instanceof Error ? err.message : 'OAuth code exchange failed',
      );
    }

    const phone = `+${oauthResult.preferredUsername}`;
    if (!E164_PATTERN.test(phone)) {
      throw new AuthError(
        'OAUTH_ERROR',
        400,
        `Cannot resolve phone from Authentik username: ${oauthResult.preferredUsername}`,
      );
    }

    let user = await this.userService.findByPhone(phone);
    let isNewUser = false;

    if (user?.userStatus === UserStatus.SUSPENDED) {
      throw new AuthError('ACCOUNT_DISABLED', 403, 'This account has been suspended');
    }

    if (!user) {
      user = await this.userService.createWithPhone(phone, LoginType.PHONE);
      isNewUser = true;
    }

    if (!user.authentikUserId) {
      await this.userService.updateAuthentikId(user.id, oauthResult.authentikPk);
      user.authentikUserId = oauthResult.authentikPk;
    }

    await this.userAuthRepository.createOrUpdate(AuthProvider.PHONE, phone, { userId: user.id });

    // Profile step alone (no vehicle requirement) — a returning user who
    // hasn't set up a profile yet still gets sent back to 'register', not
    // 'resume_onboarding'.
    const profileCompleted = await this.userService.isProfileCompleted(user.id);
    // ensure, not just check: a user who completed onboarding while the record
    // write failed gets backfilled here instead of staying unverified forever.
    const profileVerified = await this.userService.ensureVerificationRecord(user.id);
    const loginState: VerifyOtpResult['state'] = isNewUser
      ? 'register'
      : !profileCompleted
        ? 'register'
        : !profileVerified
          ? 'resume_onboarding'
          : 'login';

    const device = await this.deviceService.findOrCreate(user.id, clientDeviceId, {
      userAgent: params.userAgent,
      ip: params.ipAddress,
    });

    // End the previous session at Authentik before issueTokens discards the
    // local row — revokes the RT so it stays valid at Authentik for months,
    // and terminates the Authentik session so it doesn't accumulate.
    const previousSession = await this.sessionService.findByUserAndDevice(user.id, device.id);
    if (previousSession) {
      await this.authentikService.endSession({
        refreshToken: previousSession.refreshToken ?? undefined,
        sessionUuid: previousSession.authentikSessionUuid ?? undefined,
      });
    }

    const tokens = await this.sessionService.issueTokens(
      user,
      device.id,
      oauthResult.refreshToken,
      oauthResult.accessToken,
      {
        profileVerify: profileVerified,
        expiresIn: oauthResult.expiresIn,
        authentikSessionUuid: oauthResult.sessionUuid,
      },
    );

    // Start the token-pk chain: record which Authentik row this login minted so
    // the first refresh can delete it. Without this, every session's initial
    // token would linger in Authentik's list until it expired.
    await this.dropSupersededAuthentikToken(
      tokens.sessionId,
      user.authentikUserId,
      oauthResult.expiresIn,
    );

    await this.userService.updateLastLogin(user.id);

    return {
      state: loginState,
      isNewUser,
      accessToken: tokens.accessToken,
      accessTokenExpiresAt: tokens.accessTokenExpiresAt,
      refreshToken: tokens.sessionId,
      refreshTokenExpiresAt: tokens.sessionExpiresAt,
    };
  }

  private async finalizeLogin(
    phone: string,
    loginType: LoginType,
    authProvider: AuthProvider,
    otpToken: string,
    params: {
      clientDeviceId?: string;
      ipAddress?: string;
      userAgent?: string;
      serviceCode?: string;
    },
  ): Promise<VerifyOtpResult> {
    const logTag = `[UserAuthService.finalizeLogin loginType=${loginType} phone=***${phone.slice(-4)}]`;
    let user = await this.userService.findByPhone(phone);
    let isNewUser = false;

    if (user?.userStatus === UserStatus.SUSPENDED) {
      throw new AuthError('ACCOUNT_DISABLED', 403, 'This account has been suspended');
    }

    if (!user) {
      user = await this.userService.createWithPhone(phone, loginType);
      isNewUser = true;
    } else if (user.loginType !== loginType) {
      await this.userService.updateLoginType(user.id, loginType);
      user.loginType = loginType;
    }
    await this.userService.updateServiceCode(user.id, params.serviceCode);
    console.log(`${logTag} userId=${user.id} isNewUser=${isNewUser}`);

    await this.userAuthRepository.createOrUpdate(authProvider, phone, { userId: user.id });
    await this.otpService.linkToUser(otpToken, user.id);

    const clientDeviceId = params.clientDeviceId || crypto.randomUUID();
    const device = await this.deviceService.findOrCreate(user.id, clientDeviceId, {
      userAgent: params.userAgent,
      ip: params.ipAddress,
    });

    let authentikSub = user.authentikUserId || '';
    if (!user.authentikUserId) {
      console.log(
        `${logTag} userId=${user.id} calling authentik.provisionUser (create Authentik account)`,
      );
      const provisioned = await this.authentikService.provisionUser(phone, user.id);
      authentikSub = provisioned.authentikSub;
      console.log(
        `${logTag} userId=${user.id} authentik.provisionUser result authentikSub=${authentikSub || '(failed)'}`,
      );
    }
    if (!authentikSub) {
      console.error(`${logTag} userId=${user.id} state=error:provisioning_failed`);
      throw new AuthError('PROVISIONING_FAILED', 503, 'Failed to set up user in identity provider');
    }

    let oauthTokens: {
      accessToken: string;
      refreshToken: string;
      expiresIn: number;
      sessionUuid?: string;
    };
    console.log(
      `${logTag} userId=${user.id} calling authentik.getTokensForUser (mint OAuth tokens via recovery flow)`,
    );
    try {
      oauthTokens = await this.authentikService.getTokensForUser(authentikSub, phone);
    } catch (err) {
      console.error(
        `${logTag} userId=${user.id} state=error:authentik_error authentik.getTokensForUser failed:`,
        err instanceof Error ? err.message : err,
      );
      throw new AuthError(
        'AUTHENTIK_ERROR',
        503,
        err instanceof Error ? err.message : 'Failed to obtain tokens from identity provider',
      );
    }

    // Profile step alone (no vehicle requirement) — a returning user who
    // hasn't set up a profile yet still gets sent back to 'register', not
    // 'resume_onboarding'.
    const profileCompleted = await this.userService.isProfileCompleted(user.id);
    // ensure, not just check: a user who completed onboarding while the record
    // write failed gets backfilled here instead of staying unverified forever.
    const profileVerified = await this.userService.ensureVerificationRecord(user.id);
    const state: VerifyOtpResult['state'] = isNewUser
      ? 'register'
      : !profileCompleted
        ? 'register'
        : !profileVerified
          ? 'resume_onboarding'
          : 'login';

    // End the previous session at Authentik before issueTokens discards the
    // local row — revokes the RT so it stays valid at Authentik for months,
    // and terminates the Authentik session so it doesn't accumulate.
    const previousSession = await this.sessionService.findByUserAndDevice(user.id, device.id);
    if (previousSession) {
      console.log(
        `${logTag} userId=${user.id} calling authentik.endSession (revoke previous device session)`,
      );
      await this.authentikService.endSession({
        refreshToken: previousSession.refreshToken ?? undefined,
        sessionUuid: previousSession.authentikSessionUuid ?? undefined,
      });
    }

    const tokens = await this.sessionService.issueTokens(
      user,
      device.id,
      oauthTokens.refreshToken,
      oauthTokens.accessToken,
      {
        profileVerify: profileVerified,
        expiresIn: oauthTokens.expiresIn,
        authentikSessionUuid: oauthTokens.sessionUuid,
      },
    );

    // Start the token-pk chain — see verifyOtp for why this runs at login.
    await this.dropSupersededAuthentikToken(
      tokens.sessionId,
      user.authentikUserId,
      oauthTokens.expiresIn,
    );

    await this.userService.updateLastLogin(user.id);

    console.log(`${logTag} userId=${user.id} completed state=${state}`);

    return {
      state,
      isNewUser,
      accessToken: tokens.accessToken,
      accessTokenExpiresAt: tokens.accessTokenExpiresAt,
      refreshToken: tokens.sessionId,
      refreshTokenExpiresAt: tokens.sessionExpiresAt,
    };
  }

  private normalizePhone(phone: string): string {
    const trimmed = (phone || '').trim();
    return E164_PATTERN.test(trimmed) ? trimmed : '';
  }
}
