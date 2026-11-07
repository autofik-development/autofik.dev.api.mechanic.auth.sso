export enum AuthProvider {
  TELEGRAM = 'telegram',
  FACEBOOK = 'facebook',
  PHONE = 'phone',
}
export enum Role {
  MECHANIC = 'mechanic',
}

export enum LoginType {
  TELEGRAM = 'telegram',
  FACEBOOK = 'facebook',
  PHONE = 'phone',
  EMAIL = 'email',
}

export enum VerificationStatus {
  PENDING = 'pending',
  APPROVED = 'approved',
  REJECTED = 'rejected',
}

export enum Channel {
  OTP_TELEGRAM = 'otp_telegram',
  OTP_SMS = 'otp_sms',
}

export enum TokenStatus {
  SUCCESS = 'success',
  UNAUTH = 'unauth',
}
