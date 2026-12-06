export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Letters (any language), spaces, apostrophes, dots and hyphens only — no digits.
export const NAME_RE = /^[\p{L}\p{M}\s'.-]+$/u;

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export class AuthError extends Error {
  constructor(
    public code: string,
    public statusCode: number,
    message: string,
    public data?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'AuthError';
  }
}

export const ErrorCodeUtiles = {
  INVALID_CREDENTIALS: {
    code: 'INVALID_CREDENTIALS',
    statusCode: 401,
    message: 'Invalid username or password',
  },
  INVALID_TOKEN: {
    code: 'INVALID_TOKEN',
    statusCode: 401,
    message: 'Invalid or expired token',
  },
  TOKEN_EXPIRED: {
    code: 'TOKEN_EXPIRED',
    statusCode: 401,
    message: 'Token has expired',
  },
  AUTHENTIK_CONNECTION_ERROR: {
    code: 'AUTHENTIK_CONNECTION_ERROR',
    statusCode: 503,
    message: 'Failed to connect to Authentik server',
  },
  SMS_GATEWAY_ERROR: {
    code: 'SMS_GATEWAY_ERROR',
    statusCode: 502,
    message: 'Failed to send SMS verification code',
  },
  TELEGRAM_GATEWAY_ERROR: {
    code: 'TELEGRAM_GATEWAY_ERROR',
    statusCode: 502,
    message: 'Failed to reach the Telegram gateway',
  },
  INVALID_SERVICE_CODE: {
    code: 'INVALID_SERVICE_CODE',
    statusCode: 400,
    message: 'Invalid service code',
  },
  MECHANIC_NOT_FOUND: {
    code: 'MECHANIC_NOT_FOUND',
    statusCode: 404,
    message: 'Mechanic not found',
  },
  ACCOUNT_TOO_NEW: {
    code: 'ACCOUNT_TOO_NEW',
    statusCode: 403,
    message: 'Account must be at least 30 days old to be deleted',
  },
  ALREADY_RATED: {
    code: 'ALREADY_RATED',
    statusCode: 409,
    message: 'This customer has already rated this mechanic',
  },
  KYC_NOT_FOUND: {
    code: 'KYC_NOT_FOUND',
    statusCode: 404,
    message: 'Verify documents not found for this mechanic',
  },
};
