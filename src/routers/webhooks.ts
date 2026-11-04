import crypto from 'crypto';
import express, { NextFunction, Request, Response } from 'express';
import { PlasgateSmsClient } from '../config';
import { ApiResponse } from '../utils';

const router = express.Router();

function tokensMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  // timingSafeEqual throws on length mismatch — compare lengths first, then contents
  if (a.length !== b.length) {
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

export function requireWebhookToken(req: Request, res: Response, next: NextFunction) {
  const expected = process.env.AUTHENTIK_SMS_WEBHOOK_TOKEN;
  if (!expected) {
    return ApiResponse.error(res, 'Webhook token not configured', 'CONFIG_ERROR', 500);
  }
  const auth = req.headers.authorization;
  const match = auth?.match(/^Bearer (.+)$/i);
  if (!match || !tokensMatch(match[1], expected)) {
    return ApiResponse.failure(res, 'Unauthorized', 'UNAUTHORIZED', 401);
  }
  return next();
}

// Adapter: Authentik Generic SMS → PlasGate
// Authentik POSTs { From, To, Body }; we reshape and forward with X-Secret + private_key
export async function handleAuthentikSms(req: Request, res: Response) {
  const { To, Body } = (req.body ?? {}) as { From?: string; To?: string; Body?: string };

  if (!To || !Body) {
    return ApiResponse.failure(res, 'Missing To or Body', 'VALIDATION_ERROR', 400);
  }

  const privateKey = process.env.PLASGATE_PRIVATE_KEY;
  const secretKey = process.env.PLASGATE_SECRET_KEY;
  if (!privateKey || !secretKey) {
    return ApiResponse.error(res, 'SMS gateway credentials not configured', 'CONFIG_ERROR', 500);
  }

  const client = new PlasgateSmsClient({
    privateKey,
    secretKey,
    sender: process.env.PLASGATE_SENDER,
    baseUrl: process.env.PLASGATE_BASE_URL,
  });

  const result = await client.send(To, Body);

  if (!result.success) {
    console.error('[AuthentikSmsWebhook] PlasGate error:', result.error);
    return ApiResponse.error(res, result.error || 'SMS send failed', 'SMS_GATEWAY_ERROR', 502);
  }

  return ApiResponse.success(
    res,
    { sent: true },
    'SMS webhook processed successfully',
    'WEBHOOK_SMS_SUCCESS',
  );
}

router.post('/authentik/sms', requireWebhookToken, handleAuthentikSms);

export default router;
