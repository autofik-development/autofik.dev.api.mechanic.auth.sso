import { describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';
import { languageMiddleware } from '../../src/middleware/languageMiddleware';
import { Language } from '../../src/enum';

function makeReqRes(headerValue?: string | string[]) {
  const req = { headers: { 'x-lang': headerValue } } as unknown as Request;
  const res = { locals: {} } as unknown as Response;
  const next = vi.fn();
  return { req, res, next };
}

describe('languageMiddleware', () => {
  it('defaults to English when the x-lang header is missing', () => {
    const { req, res, next } = makeReqRes(undefined);

    languageMiddleware(req, res, next);

    expect(res.locals.lang).toBe(Language.EN);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('sets Khmer when x-lang is "km"', () => {
    const { req, res, next } = makeReqRes('km');

    languageMiddleware(req, res, next);

    expect(res.locals.lang).toBe(Language.KM);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('is case-insensitive and trims whitespace', () => {
    const { req, res, next } = makeReqRes(' KM ');

    languageMiddleware(req, res, next);

    expect(res.locals.lang).toBe(Language.KM);
  });

  it('falls back to English for an unrecognized value', () => {
    const { req, res, next } = makeReqRes('fr');

    languageMiddleware(req, res, next);

    expect(res.locals.lang).toBe(Language.EN);
  });

  it('uses the first value when the header is sent multiple times', () => {
    const { req, res, next } = makeReqRes(['km', 'en']);

    languageMiddleware(req, res, next);

    expect(res.locals.lang).toBe(Language.KM);
  });
});
