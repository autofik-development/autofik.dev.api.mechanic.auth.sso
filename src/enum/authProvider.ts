export enum AuthProvider {
  TELEGRAM = 'telegram',
  FACEBOOK = 'facebook',
  PHONE = 'phone',
}
export enum UserStatus {
  ACTIVE = 'active',
  PENDING = 'pending',
  SUSPENDED = 'suspended',
}

export enum Role {
  USER = 'user',
  ADMIN = 'admin',
  MECHANIC = 'mechanic',
  GARAGE = 'garage',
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
