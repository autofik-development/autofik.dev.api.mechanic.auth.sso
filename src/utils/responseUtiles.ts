import { Response } from 'express';
import { Language } from '../enum';
import { translateMessage } from './translate.helper';
import { traceLogFields } from './telemetryUtiles';

export type ApiStatus = 'success' | 'failure' | 'error';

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
}

export interface ApiFailureResponse {
  status: 'failure';
  message: string;
  code: string;
  state?: string;
  data?: Record<string, unknown>;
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

// What requestLogger reads back once the response is sent: the code it
// carried, and whether ApiResponse.error has logged it already.
export interface ResponseLogInfo {
  code?: string;
  logged?: boolean;
}

const LOG_INFO = 'responseLogInfo';

function noteForLog(res: Response, info: ResponseLogInfo): void {
  if (res.locals) res.locals[LOG_INFO] = info;
}

export function responseLogInfo(res: Response): ResponseLogInfo {
  return (res.locals?.[LOG_INFO] as ResponseLogInfo | undefined) ?? {};
}

export class ApiResponse {
  static success<T>(
    res: Response,
    data: T,
    message = 'Operation completed successfully',
    code = 'SUCCESS',
    statusCode = 200,
    state?: string,
  ): void {
    res.status(statusCode).json({
      status: 'success',
      message: translateMessage(message, resolveLang(res)),
      code,
      ...(state ? { state } : {}),
      data,
    });
  }

  static failure(
    res: Response,
    message: string,
    code: string,
    statusCode = 400,
    state?: string,
    data?: Record<string, unknown>,
  ): void {
    noteForLog(res, { code });
    res.status(statusCode).json({
      status: 'failure',
      message: translateMessage(message, resolveLang(res)),
      code,
      ...(state ? { state } : {}),
      ...(data ? { data } : {}),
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
    noteForLog(res, { code, logged: true });
    res.status(statusCode).json({
      status: 'error',
      message: translateMessage(message, resolveLang(res)),
      code,
      ...(state ? { state } : {}),
      details,
    });
  }
}
