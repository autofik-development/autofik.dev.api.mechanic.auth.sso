import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextFunction, Request, Response } from 'express';
import { EventEmitter } from 'events';
import { AuthError } from '../../src/utils/errorsUtiles';
import { errorHandler, notFoundHandler, requestLogger } from '../../src/middleware/errorMiddleware';
import { ApiResponse } from '../../src/utils/responseUtiles';

function makeRes(statusCode = 200) {
  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  const emitter = new EventEmitter();
  const res = Object.assign(emitter, { status, statusCode, headersSent: false, locals: {} });
  return { res: res as unknown as Response, status, json, emitter };
}

const req = {
  method: 'GET',
  path: '/api/mechanic/info',
  baseUrl: '/api/mechanic',
  route: { path: '/info' },
} as unknown as Request;

describe('notFoundHandler', () => {
  it('answers unknown routes with a JSON 404', () => {
    const { res, status, json } = makeRes();
    notFoundHandler(req, res);
    expect(status).toHaveBeenCalledWith(404);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'NOT_FOUND' }));
  });
});

describe('errorHandler', () => {
  let errSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => errSpy.mockRestore());

  it('maps AuthError to its own status and code', () => {
    const { res, status, json } = makeRes();
    errorHandler(new AuthError('NOPE', 403, 'forbidden'), req, res, vi.fn());
    expect(status).toHaveBeenCalledWith(403);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'NOPE' }));
  });

  it('maps malformed JSON to 400', () => {
    const { res, status, json } = makeRes();
    errorHandler(
      Object.assign(new SyntaxError('x'), { type: 'entity.parse.failed' }),
      req,
      res,
      vi.fn(),
    );
    expect(status).toHaveBeenCalledWith(400);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'INVALID_REQUEST_BODY' }));
  });

  it('maps an oversized body to 413', () => {
    const { res, status } = makeRes();
    errorHandler(Object.assign(new Error('x'), { type: 'entity.too.large' }), req, res, vi.fn());
    expect(status).toHaveBeenCalledWith(413);
  });

  it('hides the message of unexpected errors from the client and the log', () => {
    const { res, status, json } = makeRes();
    errorHandler(
      new Error('relation "users" does not exist, phone +85512345678'),
      req,
      res,
      vi.fn(),
    );
    expect(status).toHaveBeenCalledWith(500);
    const body = JSON.stringify(json.mock.calls[0][0]);
    expect(body).not.toContain('relation');
    expect(body).toContain('Internal server error');
    const logged = JSON.stringify(errSpy.mock.calls);
    expect(logged).not.toContain('85512345678');
    expect(logged).toContain('/api/mechanic/info');
  });

  it('delegates when headers were already sent', () => {
    const { res } = makeRes();
    (res as unknown as { headersSent: boolean }).headersSent = true;
    const next = vi.fn() as unknown as NextFunction;
    const err = new Error('late');
    errorHandler(err, req, res, next);
    expect(next).toHaveBeenCalledWith(err);
  });
});

describe('requestLogger', () => {
  let warnSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => warnSpy.mockRestore());

  it('logs 4xx responses with the route pattern, not the URL', () => {
    const { res, emitter } = makeRes(401);
    const next = vi.fn();
    requestLogger(req, res, next);
    emitter.emit('finish');
    expect(next).toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(
      '[request] client error',
      expect.objectContaining({ route: '/api/mechanic/info', status: 401 }),
    );
  });

  it('stays quiet for fast successful requests', () => {
    const { res, emitter } = makeRes(200);
    requestLogger(req, res, vi.fn());
    emitter.emit('finish');
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('skips /health', () => {
    const { res, emitter } = makeRes(503);
    requestLogger({ ...req, path: '/health' } as Request, res, vi.fn());
    emitter.emit('finish');
    expect(warnSpy).not.toHaveBeenCalled();
  });
});

describe('requestLogger error details', () => {
  let warnSpy: ReturnType<typeof vi.spyOn>;
  let errSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    warnSpy.mockRestore();
    errSpy.mockRestore();
  });

  it('says which code was sent and which auth check refused the request', () => {
    const { res, emitter } = makeRes(401);
    const refused = { ...req, authRejectReason: 'token_revoked' } as Request;
    requestLogger(refused, res, vi.fn());
    ApiResponse.failure(res, 'Invalid or expired token', 'INVALID_TOKEN', 401);
    emitter.emit('finish');
    expect(warnSpy).toHaveBeenCalledWith(
      '[request] client error',
      expect.objectContaining({ status: 401, code: 'INVALID_TOKEN', reason: 'token_revoked' }),
    );
  });

  it('adds no reason to an error no auth guard produced', () => {
    const { res, emitter } = makeRes(404);
    requestLogger(req, res, vi.fn());
    ApiResponse.failure(res, 'Mechanic not found', 'MECHANIC_NOT_FOUND', 404);
    emitter.emit('finish');
    const fields = warnSpy.mock.calls[0][1] as Record<string, unknown>;
    expect(fields).toMatchObject({ status: 404, code: 'MECHANIC_NOT_FOUND' });
    expect(fields).not.toHaveProperty('reason');
  });

  it('logs a 5xx sent as a failure, which nothing else logs', () => {
    const { res, emitter } = makeRes(503);
    const refused = { ...req, authRejectReason: 'auth_keys_unavailable' } as Request;
    requestLogger(refused, res, vi.fn());
    ApiResponse.failure(
      res,
      'Failed to connect to Authentik server',
      'AUTHENTIK_CONNECTION_ERROR',
      503,
    );
    emitter.emit('finish');
    expect(errSpy).toHaveBeenCalledWith(
      '[request] server error',
      expect.objectContaining({
        status: 503,
        code: 'AUTHENTIK_CONNECTION_ERROR',
        reason: 'auth_keys_unavailable',
      }),
    );
  });

  it('does not log a 5xx twice when ApiResponse.error already logged it', () => {
    const { res, emitter } = makeRes(500);
    requestLogger(req, res, vi.fn());
    ApiResponse.error(res, 'Internal server error', 'INTERNAL_SERVER_ERROR', 500);
    emitter.emit('finish');
    expect(errSpy).toHaveBeenCalledTimes(1);
    expect(errSpy).toHaveBeenCalledWith('[ApiResponse] error response', expect.anything());
  });
});

describe('errorHandler AuthError data', () => {
  it('passes the data an AuthError carries to the failure response', () => {
    const { res, json } = makeRes();
    errorHandler(
      new AuthError('ACCOUNT_TOO_NEW', 403, 'too new', { daysLeft: 3 }),
      req,
      res,
      vi.fn(),
    );
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'ACCOUNT_TOO_NEW', data: { daysLeft: 3 } }),
    );
  });
});
