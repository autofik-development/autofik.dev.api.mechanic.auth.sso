import { Response } from 'express';
import { Language } from '../enum';
import { translateMessage } from './translate.helper';
import { traceLogFields } from './telemetryUtiles';

export type ApiStatus = 'success' | 'failure' | 'error';

export function flagAppRelease<T extends object>(
  data: T,
  appVersion?: string,
): T | (T & { service: { name: 'subscription'; appVersion: string; appRelease: 'true' } }) {
  return appVersion && appVersion === process.env.APP_VERSION
    ? {
        ...data,
        service: { name: 'subscription', appVersion, appRelease: 'true' },
      }
    : data;
}

export interface ServiceReleaseMetadata {
  name: string;
  appVersion: string;
  appRelease: 'true';
}

export interface ApiError {
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

export interface ApiSuccessResponse<T = unknown> {
  status: 'success';
  message: string;
  code: string;
  // Fixed per-endpoint slug (e.g. 'mechanic_otp_verify_sms'), the same across
  // success/failure/error for that endpoint — lets a log line or an error
  // payload alone identify which endpoint produced it, for correlating with
  // a trace later (Jaeger etc.) without re-deriving it from the URL/route.
  state?: string;
  data: T;
  service?: ServiceReleaseMetadata;
}

export interface ApiFailureResponse {
  status: 'failure';
  message: string;
  code: string;
  state?: string;
}

export interface ApiErrorResponse {
  status: 'error';
  message: string;
  code: string;
  state?: string;
}

export type ApiResponseEnvelope<T = unknown> =
  ApiSuccessResponse<T> | ApiFailureResponse | ApiErrorResponse;

function resolveLang(res: Response): Language {
  return (res.locals?.lang as Language | undefined) ?? Language.EN;
}

export class ApiResponse {
  static success<T>(
    res: Response,
    data: T,
    message = 'Operation completed successfully',
    code = 'SUCCESS',
    statusCode = 200,
    state?: string,
    service?: ServiceReleaseMetadata,
  ): void {
    res.status(statusCode).json({
      status: 'success',
      message: translateMessage(message, resolveLang(res)),
      code,
      ...(state ? { state } : {}),
      data,
      ...(service ? { service } : {}),
    });
  }

  static failure(
    res: Response,
    message: string,
    code: string,
    statusCode = 400,
    state?: string,
  ): void {
    res.status(statusCode).json({
      status: 'failure',
      message: translateMessage(message, resolveLang(res)),
      code,
      ...(state ? { state } : {}),
    });
  }

  static error(
    res: Response,
    message: string,
    code: string,
    statusCode = 500,
    details?: Record<string, unknown>,
    state?: string,
  ): void {
    // Every error response funnels through here, so this one line is what
    // joins a 5xx in the logs to its trace in Jaeger (trace_id/span_id) and
    // to the endpoint (state). Never `message`/`details`: upstream error text
    // can carry phone numbers.
    console.error('[ApiResponse] error response', {
      status: statusCode,
      code,
      ...(state ? { state } : {}),
      ...traceLogFields(),
    });
    res.status(statusCode).json({
      status: 'error',
      message: translateMessage(message, resolveLang(res)),
      code,
      ...(state ? { state } : {}),
      details,
    });
  }
}
