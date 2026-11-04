import crypto from 'crypto';
import { MechanicAuthRepository } from '../repositories';
import {
  AuthError,
  bindAccessTokenToSession,
  markAccessTokenRevoked,
  rememberAuthentikTokenPk,
  resolveAccessTokenSession,
  revokeBoundAccessToken,
  takeAuthentikTokenPk,
} from '../utils';
import { MechanicDeviceService } from './mechanicDeviceService';
import { MechanicOtpService } from './mechanicOtpService';
import { VerifyOtpParams, VerifySmsOtpParams, VerifyOtpResult, OtpRequestResult } from './types';
import { MechanicService } from './mechanicService';
import { MechanicSessionServiceUtiles, formatLocalTimestamp } from './mechanicSessionService';
import { MechanicAuthentikServiceUtiles } from './mechanicAuthentikService';
import { MechanicProfileService } from './mechanicProfileService';
import { AuthProvider, Channel, Language, LoginType, TokenStatus } from '../enum';
import { getRedisClient } from '../config';

const E164_PATTERN = /^\+[1-9]\d{6,14}$/;

export class MechanicAuthService {
  private otpService = new MechanicOtpService();
  private mechanicService = new MechanicService();
  private sessionService = new MechanicSessionServiceUtiles();
  private deviceService = new MechanicDeviceService();
  private mechanicAuthRepository = new MechanicAuthRepository();
  private authentikService = new MechanicAuthentikServiceUtiles();
  private profileService = new MechanicProfileService();

  async requestOtp(phoneRaw: string, appHash?: string, lang?: Language): Promise<OtpRequestResult> {
    const phone = this.normalizePhone(phoneRaw);
    if (!phone) {
      throw new AuthError(
        'INVALID_PHONE',
        400,
        'A valid phone number in E.164 format (e.g. +628123456789) is required',
      );
    }
    const existingMechanic = await this.mechanicService.findByPhone(phone);
    return await this.otpService.requestOtp(phone, existingMechanic?.id, appHash, lang);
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
    const existingMechanic = await this.mechanicService.findByPhone(phone);
    return await this.otpService.sendSmsOtp(phone, existingMechanic?.id, appHash, lang);
  }

  async verifyGarageCode(
    garageCode: string,
  ): Promise<{ valid: boolean; garageId: string; garageName: string }> {
    const garage = await this.mechanicService.findGarageByCode(garageCode);
    if (!garage) {
      throw new AuthError('INVALID_GARAGE_CODE', 404, 'Invalid garage code');
    }

    return {
      valid: true,
      garageId: garage.id,
      garageName: garage.garageName,
    };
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
    const existingMechanic = await this.mechanicService.findByPhone(phone);
    return await this.otpService.resendOtp(phone, existingMechanic?.id, appHash, lang);
  }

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
    if (!record || !record.refreshToken) {
      throw new AuthError('INVALID_SESSION', 401, 'Session not found or expired');
    }

    const ownsClaimedToken =
      !!currentAccessToken && (await resolveAccessTokenSession(currentAccessToken)) === sessionId;

    let minted: { accessToken: string; refreshToken: string; expiresIn: number };
    try {
      minted = await this.authentikService.refreshOAuthToken(record.refreshToken);
    } catch {
      throw new AuthError('AUTHENTIK_ERROR', 503, 'Failed to refresh with identity provider');
    }

    await this.sessionService.updateRefreshToken(sessionId, minted.refreshToken);
    await revokeBoundAccessToken(sessionId);
    await bindAccessTokenToSession(minted.accessToken, sessionId, minted.expiresIn);

    const oldPk = await takeAuthentikTokenPk(sessionId);
    if (oldPk !== null) {
      await this.authentikService.deleteAccessTokenByPk(oldPk);
    }

    const newPk = await this.authentikService.getLatestAccessTokenPk(
      record.mechanic?.authentikUserId || '',
    );
    if (newPk !== null) {
      await rememberAuthentikTokenPk(sessionId, newPk, minted.expiresIn);
    }
    if (ownsClaimedToken) {
      await this.authentikService.revokeAccessToken(currentAccessToken as string);
    }
    await this.sessionService.syncAuthentikSid(sessionId, minted.accessToken);

    const slidExpiry = await this.sessionService.extendExpiry(sessionId);

    return {
      state: 'refresh',
      accessToken: minted.accessToken,
      accessTokenExpiresAt: formatLocalTimestamp(new Date(Date.now() + minted.expiresIn * 1000)),
      refreshToken: sessionId,
      refreshTokenExpiresAt: formatLocalTimestamp(slidExpiry),
    };
  }

  async logout(sessionId: string, bearerToken?: string, bodyAccessToken?: string): Promise<void> {
    if (bearerToken) await markAccessTokenRevoked(bearerToken);
    if (bodyAccessToken) await markAccessTokenRevoked(bodyAccessToken);

    const record = await this.sessionService.findById(sessionId);
    if (record?.mechanicId) {
      await suppressBackchannelLogout(record.mechanicId);
    }
    await this.authentikService.endSession({
      accessTokens: [bearerToken, bodyAccessToken].filter((t): t is string => !!t),
      refreshToken: record?.refreshToken ?? undefined,
      sessionUuid: record?.authentikSessionUuid ?? undefined,
    });
    await this.sessionService.revoke(sessionId);
  }

  async handleBackchannelLogout(params: { sub?: string; sid?: string }): Promise<void> {
    if (params.sid) {
      const session = await this.sessionService.findByAuthentikSid(params.sid);
      if (session) {
        if (session.status !== TokenStatus.SUCCESS) return;
        if (await isBackchannelLogoutSuppressed(session.mechanicId)) return;
        await this.sessionService.revoke(session.id);
        return;
      }
    }

    if (!params.sub) {
      console.warn('[BackchannelLogout] no matching session for sid and no sub claim');
      return;
    }
    const mechanic = await this.mechanicService.findById(params.sub);
    if (!mechanic) {
      console.warn(`[BackchannelLogout] no local mechanic for sub=${params.sub.slice(0, 8)}…`);
      return;
    }
    if (await isBackchannelLogoutSuppressed(mechanic.id)) {
      return;
    }
    await this.sessionService.revokeAllForMechanic(mechanic.id);
  }

  async logoutAllDevices(
    sessionId: string,
    bearerToken?: string,
    bodyAccessToken?: string,
  ): Promise<void> {
    if (bearerToken) await markAccessTokenRevoked(bearerToken);
    if (bodyAccessToken) await markAccessTokenRevoked(bodyAccessToken);

    const record = await this.sessionService.findById(sessionId);
    if (record?.mechanicId) {
      await suppressBackchannelLogout(record.mechanicId);
    }
    await this.authentikService.endSession({
      accessTokens: [bearerToken, bodyAccessToken].filter((t): t is string => !!t),
      username: record?.mechanic?.phoneNumber?.replace(/^\+/, ''),
      authentikUserId: record?.mechanic?.authentikUserId,
    });
    if (record?.mechanic?.authentikUserId) {
      await this.authentikService
        .purgeUserOauthTokens(record.mechanic.authentikUserId)
        .catch(() => {});
    }
    if (record?.mechanicId) {
      await this.sessionService.revokeAllForMechanic(record.mechanicId);
    } else {
      await this.sessionService.revoke(sessionId);
    }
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
    let mechanic = await this.mechanicService.findByPhone(phone);
    let isNewUser = false;

    if (!mechanic) {
      mechanic = await this.mechanicService.createWithPhone(phone, loginType);
      isNewUser = true;
      await this.mechanicService.createFreelanceProfile(mechanic.id);
    } else if (mechanic.loginType !== loginType) {
      await this.mechanicService.updateLoginType(mechanic.id, loginType);
      mechanic.loginType = loginType;
    }
    await this.mechanicService.updateServiceCode(mechanic.id, params.serviceCode);

    await this.mechanicAuthRepository.createOrUpdate(authProvider, phone, {
      mechanicId: mechanic.id,
    });
    await this.otpService.linkToMechanic(otpToken, mechanic.id);

    const clientDeviceId = params.clientDeviceId || crypto.randomUUID();
    const device = await this.deviceService.findOrCreate(mechanic.id, clientDeviceId, {
      userAgent: params.userAgent,
      ip: params.ipAddress,
    });

    let authentikUserId = mechanic.authentikUserId || '';
    if (!mechanic.authentikUserId) {
      const provisioned = await this.authentikService.provisionMechanic(phone, mechanic.id);
      authentikUserId = provisioned.authentikUserId;
    }
    if (!authentikUserId) {
      throw new AuthError(
        'PROVISIONING_FAILED',
        503,
        'Failed to set up mechanic in identity provider',
      );
    }

    let oauthTokens: {
      accessToken: string;
      refreshToken: string;
      expiresIn: number;
      sessionUuid?: string;
    };
    try {
      oauthTokens = await this.authentikService.getTokensForUser(authentikUserId, phone);
    } catch (err) {
      throw new AuthError(
        'AUTHENTIK_ERROR',
        503,
        err instanceof Error ? err.message : 'Failed to obtain tokens from identity provider',
      );
    }

    // Profile step alone (no skill-service/verify-document requirement) — a
    // returning mechanic who hasn't set up a profile yet still gets sent back
    // to 'register', not 'resume_onboarding'.
    const profileCompleted = await this.profileService.isProfileCompleted(mechanic.id);
    // ensure, not just check: a mechanic who completed onboarding while the
    // record write failed gets backfilled here instead of staying unverified.
    const profileVerified = await this.profileService.ensureVerificationRecord(mechanic.id);

    // End the previous session at Authentik before issueTokens discards the
    // local row — revokes the RT so it stays valid at Authentik for months,
    // and terminates the Authentik session so it doesn't accumulate.
    const previousSession = await this.sessionService.findByMechanicAndDevice(
      mechanic.id,
      device.id,
    );
    if (previousSession) {
      await this.authentikService.endSession({
        refreshToken: previousSession.refreshToken ?? undefined,
        sessionUuid: previousSession.authentikSessionUuid ?? undefined,
      });
    }

    const tokens = await this.sessionService.issueTokens(
      mechanic,
      device.id,
      oauthTokens.refreshToken,
      oauthTokens.accessToken,
      {
        profileVerify: profileVerified,
        expiresIn: oauthTokens.expiresIn,
        authentikSessionUuid: oauthTokens.sessionUuid,
      },
    );

    await this.dropSupersededAuthentikToken(
      tokens.sessionId,
      mechanic.authentikUserId,
      oauthTokens.expiresIn,
    );

    await this.mechanicService.updateLastLogin(mechanic.id);

    const state: VerifyOtpResult['state'] = isNewUser
      ? 'register'
      : !profileCompleted
        ? 'register'
        : !profileVerified
          ? 'resume_onboarding'
          : 'login';

    return {
      state,
      isNewUser,
      accessToken: tokens.accessToken,
      accessTokenExpiresAt: tokens.accessTokenExpiresAt,
      refreshToken: tokens.sessionId,
      refreshTokenExpiresAt: tokens.sessionExpiresAt,
    };
  }

  private async dropSupersededAuthentikToken(
    sessionId: string,
    authentikUserId: string | undefined,
    newTokenTtlSeconds: number,
  ): Promise<void> {
    const oldPk = await takeAuthentikTokenPk(sessionId);
    if (oldPk !== null) {
      await this.authentikService.deleteAccessTokenByPk(oldPk);
    }

    if (!authentikUserId) return;
    const newPk = await this.authentikService.getLatestAccessTokenPk(authentikUserId);
    if (newPk !== null) {
      await rememberAuthentikTokenPk(sessionId, newPk, newTokenTtlSeconds);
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

    let mechanic = await this.mechanicService.findByPhone(phone);
    let isNewUser = false;

    if (!mechanic) {
      mechanic = await this.mechanicService.createWithPhone(phone, LoginType.PHONE);
      isNewUser = true;
      await this.mechanicService.createFreelanceProfile(mechanic.id);
    } else if (mechanic.loginType !== LoginType.PHONE) {
      await this.mechanicService.updateLoginType(mechanic.id, LoginType.PHONE);
      mechanic.loginType = LoginType.PHONE;
    }

    await this.mechanicAuthRepository.createOrUpdate(AuthProvider.PHONE, phone, {
      mechanicId: mechanic.id,
    });

    const clientDeviceIdFinal = clientDeviceId;
    const device = await this.deviceService.findOrCreate(mechanic.id, clientDeviceIdFinal, {
      userAgent: params.userAgent,
      ip: params.ipAddress,
    });

    let authentikUserId = mechanic.authentikUserId || '';
    if (!mechanic.authentikUserId) {
      const provisioned = await this.authentikService.provisionMechanic(phone, mechanic.id);
      authentikUserId = provisioned.authentikUserId;
    }
    if (!authentikUserId) {
      throw new AuthError(
        'PROVISIONING_FAILED',
        503,
        'Failed to set up mechanic in identity provider',
      );
    }

    let oauthTokens: {
      accessToken: string;
      refreshToken: string;
      expiresIn: number;
      sessionUuid?: string;
    };
    try {
      oauthTokens = await this.authentikService.getTokensForUser(authentikUserId, phone);
    } catch (err) {
      throw new AuthError(
        'AUTHENTIK_ERROR',
        503,
        err instanceof Error ? err.message : 'Failed to obtain tokens from identity provider',
      );
    }

    const profileCompleted = await this.profileService.isProfileCompleted(mechanic.id);
    const profileVerified = await this.profileService.ensureVerificationRecord(mechanic.id);

    // End the previous session at Authentik before issueTokens discards the
    // local row — revokes the RT so it stays valid at Authentik for months,
    // and terminates the Authentik session so it doesn't accumulate.
    const previousSession = await this.sessionService.findByMechanicAndDevice(
      mechanic.id,
      device.id,
    );
    if (previousSession) {
      await this.authentikService.endSession({
        refreshToken: previousSession.refreshToken ?? undefined,
        sessionUuid: previousSession.authentikSessionUuid ?? undefined,
      });
    }

    const tokens = await this.sessionService.issueTokens(
      mechanic,
      device.id,
      oauthTokens.refreshToken,
      oauthTokens.accessToken,
      {
        profileVerify: profileVerified,
        expiresIn: oauthTokens.expiresIn,
        authentikSessionUuid: oauthTokens.sessionUuid,
      },
    );

    await this.dropSupersededAuthentikToken(
      tokens.sessionId,
      mechanic.authentikUserId,
      oauthTokens.expiresIn,
    );

    await this.mechanicService.updateLastLogin(mechanic.id);

    const loginState: VerifyOtpResult['state'] = isNewUser
      ? 'register'
      : !profileCompleted
        ? 'register'
        : !profileVerified
          ? 'resume_onboarding'
          : 'login';

    return {
      state: loginState,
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

function suppressBackchannelLogout(userId: string, ttlSeconds = 30): Promise<void> {
  try {
    getRedisClient().set(`bcl:suppress:${userId}`, '1', 'EX', ttlSeconds);
    return Promise.resolve();
  } catch {
    return Promise.resolve();
  }
}

function isBackchannelLogoutSuppressed(userId: string): Promise<boolean> {
  try {
    return getRedisClient()
      .get(`bcl:suppress:${userId}`)
      .then((v) => v !== null);
  } catch {
    return Promise.resolve(false);
  }
}
