import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import jwt from 'jsonwebtoken';
import {
  VERIFY_CACHE_DEFAULT_MAX_ENTRIES,
  VERIFY_CACHE_ENDPOINTS,
  cacheVerify,
  getCachedVerify,
  invalidateVerifyCache,
  verifyCacheEnabledFor,
  verifyCacheEpoch,
  verifyCacheKey,
  verifyCacheMaxEntries,
  verifyCacheSize,
  verifyCacheTtlMs,
} from '../../src/utils/verifyCacheUtiles';

const SESSION_TOKEN = '11111111-1111-1111-1111-111111111111';
const NOW = new Date('2026-12-17T10:00:00Z').getTime();

const jwtExpiringIn = (seconds: number) =>
  jwt.sign({ exp: Math.floor(NOW / 1000) + seconds }, 'secret');

function clearCacheEnv() {
  delete process.env.VERIFY_CACHE_TTL_SECONDS;
  delete process.env.VERIFY_CACHE_ENDPOINTS;
  delete process.env.VERIFY_CACHE_MAX_ENTRIES;
}

const store = (key: string, userId: string, body: unknown, token = SESSION_TOKEN) =>
  cacheVerify(key, token, userId, body, verifyCacheEpoch());

describe('verifyCacheUtiles', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    clearCacheEnv();
    invalidateVerifyCache();
  });

  afterEach(() => {
    vi.useRealTimers();
    clearCacheEnv();
    vi.restoreAllMocks();
  });

  describe('verifyCacheTtlMs', () => {
    it('defaults to 5 seconds', () => {
      expect(verifyCacheTtlMs()).toBe(5000);
    });

    it('reads VERIFY_CACHE_TTL_SECONDS', () => {
      process.env.VERIFY_CACHE_TTL_SECONDS = '2';
      expect(verifyCacheTtlMs()).toBe(2000);
    });

    it.each(['0', '-1', 'abc'])('is off for %s', (value) => {
      process.env.VERIFY_CACHE_TTL_SECONDS = value;
      expect(verifyCacheTtlMs()).toBe(0);
    });
  });

  describe('verifyCacheMaxEntries', () => {
    it('defaults to 10000', () => {
      expect(verifyCacheMaxEntries()).toBe(VERIFY_CACHE_DEFAULT_MAX_ENTRIES);
      expect(VERIFY_CACHE_DEFAULT_MAX_ENTRIES).toBe(10_000);
    });

    it('reads VERIFY_CACHE_MAX_ENTRIES', () => {
      process.env.VERIFY_CACHE_MAX_ENTRIES = ' 500 ';
      expect(verifyCacheMaxEntries()).toBe(500);
    });

    it.each(['', '0', '-5', 'abc'])('keeps the default for %j', (value) => {
      process.env.VERIFY_CACHE_MAX_ENTRIES = value;
      expect(verifyCacheMaxEntries()).toBe(VERIFY_CACHE_DEFAULT_MAX_ENTRIES);
    });
  });

  describe('verifyCacheEnabledFor', () => {
    it.each([undefined, '', ' , '])('caches every endpoint for %j', (value) => {
      if (value !== undefined) process.env.VERIFY_CACHE_ENDPOINTS = value;
      for (const endpoint of VERIFY_CACHE_ENDPOINTS) {
        expect(verifyCacheEnabledFor(endpoint)).toBe(true);
      }
    });

    it('caches only the listed endpoints', () => {
      process.env.VERIFY_CACHE_ENDPOINTS = ' Verify-Profile , info ';

      expect(verifyCacheEnabledFor('verify-profile')).toBe(true);
      expect(verifyCacheEnabledFor('info')).toBe(true);
      expect(verifyCacheEnabledFor('verify-billing-profile')).toBe(false);
      expect(verifyCacheEnabledFor('verify-billing-token')).toBe(false);
    });

    it('ignores unknown names with one warning', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      process.env.VERIFY_CACHE_ENDPOINTS = 'verify-profile,verify_token';

      expect(verifyCacheEnabledFor('verify-profile')).toBe(true);
      expect(verifyCacheEnabledFor('info')).toBe(false);
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls[0][1]).toEqual(['verify_token']);
    });

    it('follows a changed value', () => {
      process.env.VERIFY_CACHE_ENDPOINTS = 'info';
      expect(verifyCacheEnabledFor('verify-profile')).toBe(false);

      process.env.VERIFY_CACHE_ENDPOINTS = 'verify-profile';
      expect(verifyCacheEnabledFor('verify-profile')).toBe(true);
    });
  });

  it('keys differ by endpoint, token, language and service code, and never hold the raw token', () => {
    const key = verifyCacheKey('verify-profile', 'token-a', 'en', 'svc');

    expect(key).not.toContain('token-a');
    expect(verifyCacheKey('verify-profile', 'token-a', 'en', 'svc')).toBe(key);
    expect(verifyCacheKey('info', 'token-a', 'en', 'svc')).not.toBe(key);
    expect(verifyCacheKey('verify-billing-profile', 'token-a', 'en', 'svc')).not.toBe(key);
    expect(verifyCacheKey('verify-billing-token', 'token-a', 'en', 'svc')).not.toBe(key);
    expect(verifyCacheKey('verify-profile', 'token-b', 'en', 'svc')).not.toBe(key);
    expect(verifyCacheKey('verify-profile', 'token-a', 'km', 'svc')).not.toBe(key);
    expect(verifyCacheKey('verify-profile', 'token-a', 'en', 'other')).not.toBe(key);
  });

  it('serves a stored response until the TTL passes', () => {
    store('k', 'user-1', { ok: true });

    vi.setSystemTime(NOW + 4999);
    expect(getCachedVerify('k')).toMatchObject({ body: { ok: true }, userId: 'user-1' });

    vi.setSystemTime(NOW + 5000);
    expect(getCachedVerify('k')).toBeUndefined();
    expect(verifyCacheSize()).toBe(0);
  });

  it('never keeps a response past the expiry of its JWT', () => {
    store('k', 'user-1', { ok: true }, jwtExpiringIn(2));

    vi.setSystemTime(NOW + 1999);
    expect(getCachedVerify('k')).toBeDefined();

    vi.setSystemTime(NOW + 2000);
    expect(getCachedVerify('k')).toBeUndefined();
  });

  it('does not store a response for an already expired JWT', () => {
    store('k', 'user-1', { ok: true }, jwtExpiringIn(-1));

    expect(getCachedVerify('k')).toBeUndefined();
  });

  it('stores nothing when the cache is off', () => {
    process.env.VERIFY_CACHE_TTL_SECONDS = '0';
    store('k', 'user-1', { ok: true });

    expect(getCachedVerify('k')).toBeUndefined();
  });

  it('drops only the named user on a per-user invalidation', () => {
    store('a1', 'user-a', 1);
    store('a2', 'user-a', 2);
    store('b1', 'user-b', 3);

    invalidateVerifyCache('user-a');

    expect(getCachedVerify('a1')).toBeUndefined();
    expect(getCachedVerify('a2')).toBeUndefined();
    expect(getCachedVerify('b1')).toBeDefined();
  });

  it('drops everything when no user is named', () => {
    store('a1', 'user-a', 1);
    store('b1', 'user-b', 2);

    invalidateVerifyCache();

    expect(verifyCacheSize()).toBe(0);
  });

  it('does not store a response built before an invalidation', () => {
    const startedEpoch = verifyCacheEpoch();
    invalidateVerifyCache('user-a');

    cacheVerify('k', SESSION_TOKEN, 'user-a', { stale: true }, startedEpoch);

    expect(getCachedVerify('k')).toBeUndefined();
  });

  it('evicts the oldest entries beyond VERIFY_CACHE_MAX_ENTRIES', () => {
    process.env.VERIFY_CACHE_MAX_ENTRIES = '3';
    for (let i = 0; i < 4; i++) store(`k${i}`, 'u', i);

    expect(verifyCacheSize()).toBe(3);
    expect(getCachedVerify('k0')).toBeUndefined();
    expect(getCachedVerify('k3')).toBeDefined();
  });

  it('evicts beyond the default cap when VERIFY_CACHE_MAX_ENTRIES is unset', () => {
    for (let i = 0; i <= VERIFY_CACHE_DEFAULT_MAX_ENTRIES; i++) store(`k${i}`, 'u', i);

    expect(verifyCacheSize()).toBe(VERIFY_CACHE_DEFAULT_MAX_ENTRIES);
    expect(getCachedVerify('k0')).toBeUndefined();
  });

  it('drops expired entries as new ones arrive', () => {
    store('old', 'u', 1);
    vi.setSystemTime(NOW + 6000);

    store('new', 'u', 2);

    expect(verifyCacheSize()).toBe(1);
  });
});
