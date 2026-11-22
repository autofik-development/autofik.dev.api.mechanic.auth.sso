export interface VerifyOtpParams {
  phone?: string;
  code: string;
  requestId?: string;
  clientDeviceId?: string;
  ipAddress?: string;
  userAgent?: string;
  serviceCode: string;
}

export interface VerifySmsOtpParams {
  phone?: string;
  code: string;
  requestId?: string;
  clientDeviceId?: string;
  ipAddress?: string;
  userAgent?: string;
  serviceCode: string;
}

export interface VerifyOtpResult {
  state: 'register' | 'resume_onboarding' | 'verify_doc' | 'in_review' | 'login';
  isNewUser: boolean;
  accessToken: string;
  accessTokenExpiresAt: string;
  refreshToken: string;
  refreshTokenExpiresAt: string;
}

export interface OtpRequestResult {
  requestId: string;
  expiresAt: string;
  expiredCodeIn: number;
  channel: 'telegram' | 'sms';
}

export interface OtpVerifyResult {
  status: 'success' | 'failure';
  verified: boolean;
  error?: string;
  otpToken?: string;
  channel?: import('../enum').Channel;
  phone?: string;
}

export interface DeviceInfo {
  userAgent?: string;
  ip?: string;
}
