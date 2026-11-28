import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { Response } from 'express';

const hoisted = vi.hoisted(() => ({
  mockTraceLogFields: vi.fn((): { trace_id?: string; span_id?: string } => ({})),
}));

vi.mock('../../src/utils/telemetryUtiles', () => ({
  traceLogFields: hoisted.mockTraceLogFields,
}));

import { ApiResponse, flagAppRelease } from '../../src/utils/responseUtiles';
import { Language } from '../../src/enum';

function makeRes(lang?: Language) {
  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  const res = { status, locals: lang ? { lang } : {} } as unknown as Response;
  return { res, status, json };
}

describe('ApiResponse', () => {
  describe('flagAppRelease', () => {
    const originalAppVersion = process.env.APP_VERSION;

    afterEach(() => {
      if (originalAppVersion === undefined) {
        delete process.env.APP_VERSION;
      } else {
        process.env.APP_VERSION = originalAppVersion;
      }
    });

    it('adds subscription app release metadata when the header matches the configured version', () => {
      process.env.APP_VERSION = '2.4.0';

      expect(flagAppRelease({ id: 1 }, '2.4.0')).toEqual({
        id: 1,
        service: { name: 'subscription', appVersion: '2.4.0', appRelease: 'true' },
      });
    });

    it('returns the original data when the header is missing or does not match', () => {
      process.env.APP_VERSION = '2.4.0';

      expect(flagAppRelease({ id: 1 })).toEqual({ id: 1 });
      expect(flagAppRelease({ id: 1 }, '2.4.1')).toEqual({ id: 1 });
    });
  });

  describe('success', () => {
    it('uses the default message, code, and status 200 when only data is given', () => {
      const { res, status, json } = makeRes();

      ApiResponse.success(res, { id: 1 });

      expect(status).toHaveBeenCalledWith(200);
      expect(json).toHaveBeenCalledWith({
        status: 'success',
        message: 'Operation completed successfully',
        code: 'SUCCESS',
        data: { id: 1 },
      });
    });

    it('honors explicit message, code, and status code', () => {
      const { res, status, json } = makeRes();

      ApiResponse.success(res, { id: 2 }, 'Created', 'USER_CREATED', 201);

      expect(status).toHaveBeenCalledWith(201);
      expect(json).toHaveBeenCalledWith({
        status: 'success',
        message: 'Created',
        code: 'USER_CREATED',
        data: { id: 2 },
      });
    });

    it('omits state when not given', () => {
      const { res, json } = makeRes();

      ApiResponse.success(res, { id: 2 }, 'Created', 'USER_CREATED', 201);

      const payload = json.mock.calls[0][0];
      expect(Object.prototype.hasOwnProperty.call(payload, 'state')).toBe(false);
    });

    it('includes the per-endpoint state slug when given', () => {
      const { res, json } = makeRes();

      ApiResponse.success(res, { id: 2 }, 'Created', 'USER_CREATED', 201, 'user_vehicle_create');

      expect(json).toHaveBeenCalledWith({
        status: 'success',
        message: 'Created',
        code: 'USER_CREATED',
        state: 'user_vehicle_create',
        data: { id: 2 },
      });
    });

    it('includes optional service release metadata at the response root', () => {
      const { res, json } = makeRes();

      ApiResponse.success(
        res,
        [{ id: 2 }],
        'Retrieved',
        'VERIFY_TOKEN_LIST_SUCCESS',
        200,
        'mechanic_verify_token_list',
        { name: 'sos', appVersion: '2.4.0', appRelease: 'true' },
      );

      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          data: [{ id: 2 }],
          service: { name: 'sos', appVersion: '2.4.0', appRelease: 'true' },
        }),
      );
    });
  });

  describe('failure', () => {
    it('defaults the status code to 400', () => {
      const { res, status, json } = makeRes();

      ApiResponse.failure(res, 'Bad input', 'BAD_INPUT');

      expect(status).toHaveBeenCalledWith(400);
      expect(json).toHaveBeenCalledWith({
        status: 'failure',
        message: 'Bad input',
        code: 'BAD_INPUT',
      });
    });

    it('honors an explicit status code', () => {
      const { res, status, json } = makeRes();

      ApiResponse.failure(res, 'Not found', 'NOT_FOUND', 404);

      expect(status).toHaveBeenCalledWith(404);
      expect(json).toHaveBeenCalledWith({
        status: 'failure',
        message: 'Not found',
        code: 'NOT_FOUND',
      });
    });

    it('includes the per-endpoint state slug when given', () => {
      const { res, json } = makeRes();

      ApiResponse.failure(res, 'Not found', 'NOT_FOUND', 404, 'user_vehicle_get');

      expect(json).toHaveBeenCalledWith({
        status: 'failure',
        message: 'Not found',
        code: 'NOT_FOUND',
        state: 'user_vehicle_get',
      });
    });
  });

  describe('error', () => {
    it('defaults the status code to 500 and omits details when not given', () => {
      const { res, status, json } = makeRes();

      ApiResponse.error(res, 'Unexpected failure', 'INTERNAL_ERROR');

      expect(status).toHaveBeenCalledWith(500);
      expect(json).toHaveBeenCalledWith({
        status: 'error',
        message: 'Unexpected failure',
        code: 'INTERNAL_ERROR',
        details: undefined,
      });
    });

    it('honors an explicit status code and includes details when given', () => {
      const { res, status, json } = makeRes();

      ApiResponse.error(res, 'Downstream timeout', 'GATEWAY_TIMEOUT', 504, { host: 'authentik' });

      expect(status).toHaveBeenCalledWith(504);
      expect(json).toHaveBeenCalledWith({
        status: 'error',
        message: 'Downstream timeout',
        code: 'GATEWAY_TIMEOUT',
        details: { host: 'authentik' },
      });
    });

    it('includes the per-endpoint state slug when given, alongside details', () => {
      const { res, json } = makeRes();

      ApiResponse.error(
        res,
        'Downstream timeout',
        'GATEWAY_TIMEOUT',
        504,
        undefined,
        'mechanic_otp_resend',
      );

      expect(json).toHaveBeenCalledWith({
        status: 'error',
        message: 'Downstream timeout',
        code: 'GATEWAY_TIMEOUT',
        state: 'mechanic_otp_resend',
        details: undefined,
      });
    });

    it('carries the same state slug across a success/error pair for the same endpoint', () => {
      const success = makeRes();
      const failure = makeRes();

      ApiResponse.success(success.res, { ok: true }, 'ok', 'OK', 200, 'mechanic_otp_resend');
      ApiResponse.error(
        failure.res,
        'boom',
        'INTERNAL_SERVER_ERROR',
        500,
        undefined,
        'mechanic_otp_resend',
      );

      const successPayload = success.json.mock.calls[0][0];
      const failurePayload = failure.json.mock.calls[0][0];
      expect(successPayload.state).toBe('mechanic_otp_resend');
      expect(failurePayload.state).toBe('mechanic_otp_resend');
    });
  });

  describe('error correlation log line', () => {
    let consoleErrorSpy: MockInstance<typeof console.error>;

    beforeEach(() => {
      consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      hoisted.mockTraceLogFields.mockClear();
    });

    afterEach(() => {
      consoleErrorSpy.mockRestore();
    });

    it('logs status, code, state and the active trace/span id once per error response', () => {
      hoisted.mockTraceLogFields.mockReturnValueOnce({
        trace_id: '0af7651916cd43dd8448eb211c80319c',
        span_id: 'b7ad6b7169203331',
      });
      const { res } = makeRes();

      ApiResponse.error(res, 'boom', 'INTERNAL_SERVER_ERROR', 500, undefined, 'user_profile_get');

      expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
      expect(consoleErrorSpy).toHaveBeenCalledWith('[ApiResponse] error response', {
        status: 500,
        code: 'INTERNAL_SERVER_ERROR',
        state: 'user_profile_get',
        trace_id: '0af7651916cd43dd8448eb211c80319c',
        span_id: 'b7ad6b7169203331',
      });
    });

    it('omits state and trace fields when there are none', () => {
      const { res } = makeRes();

      ApiResponse.error(res, 'Service degraded', 'HEALTH_DEGRADED', 503);

      expect(consoleErrorSpy).toHaveBeenCalledWith('[ApiResponse] error response', {
        status: 503,
        code: 'HEALTH_DEGRADED',
      });
    });

    it('never logs the message or details, which can carry upstream error text', () => {
      const { res, json } = makeRes();

      ApiResponse.error(
        res,
        'getTokensByPassword(85512345678): failed',
        'INTERNAL_SERVER_ERROR',
        500,
        {
          phone: '+85512345678',
        },
      );

      expect(JSON.stringify(consoleErrorSpy.mock.calls)).not.toContain('85512345678');
      // The response body itself is unchanged.
      expect(json).toHaveBeenCalledWith({
        status: 'error',
        message: 'getTokensByPassword(85512345678): failed',
        code: 'INTERNAL_SERVER_ERROR',
        details: { phone: '+85512345678' },
      });
    });

    it('is not written for success or failure responses', () => {
      ApiResponse.success(makeRes().res, { ok: true });
      ApiResponse.failure(makeRes().res, 'Bad input', 'BAD_INPUT');

      expect(consoleErrorSpy).not.toHaveBeenCalled();
    });
  });

  describe('localization (x-lang)', () => {
    it('translates the success message to Khmer when res.locals.lang is "km"', () => {
      const { res, json } = makeRes(Language.KM);

      ApiResponse.success(res, { id: 1 }, 'Vehicle created successfully', 'VEHICLE_CREATE_SUCCESS');

      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'យានយន្តត្រូវបានបង្កើតដោយជោគជ័យ' }),
      );
    });

    it('translates the failure message to Khmer when res.locals.lang is "km"', () => {
      const { res, json } = makeRes(Language.KM);

      ApiResponse.failure(res, 'User not found', 'USER_NOT_FOUND', 404);

      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'រកមិនឃើញអ្នកប្រើប្រាស់' }),
      );
    });

    it('translates the error message to Khmer when res.locals.lang is "km"', () => {
      const { res, json } = makeRes(Language.KM);

      ApiResponse.error(res, 'Internal server error', 'INTERNAL_SERVER_ERROR');

      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'មានបញ្ហាខាងក្នុងម៉ាស៊ីនមេ' }),
      );
    });

    it('keeps the English message across all three response types when lang is unset', () => {
      const success = makeRes();
      const failure = makeRes();
      const error = makeRes();

      ApiResponse.success(success.res, {}, 'Operation completed successfully');
      ApiResponse.failure(failure.res, 'Bad input', 'BAD_INPUT');
      ApiResponse.error(error.res, 'Unexpected failure', 'INTERNAL_ERROR');

      expect(success.json).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'Operation completed successfully' }),
      );
      expect(failure.json).toHaveBeenCalledWith(expect.objectContaining({ message: 'Bad input' }));
      expect(error.json).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'Unexpected failure' }),
      );
    });

    it('never translates status or code, only message', () => {
      const { res, json } = makeRes(Language.KM);

      ApiResponse.failure(res, 'User not found', 'USER_NOT_FOUND', 404);

      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'failure', code: 'USER_NOT_FOUND' }),
      );
    });
  });
});
