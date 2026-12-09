import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => {
  const mockOn = vi.fn();
  const mockRedisCtor = vi.fn(function MockRedis(this: any) {
    this.on = mockOn;
  });
  return { mockOn, mockRedisCtor };
});

vi.mock('ioredis', () => ({
  default: hoisted.mockRedisCtor,
}));

describe('redisConfig', () => {
  const ORIGINAL_ENV = process.env;

  beforeEach(() => {
    vi.resetModules();
    hoisted.mockRedisCtor.mockClear();
    hoisted.mockOn.mockClear();
    process.env = { ...ORIGINAL_ENV };
  });

  afterEach(() => {
    process.env = ORIGINAL_ENV;
  });

  it('throws when REDIS_URL is missing', async () => {
    delete process.env.REDIS_URL;
    const { getRedisClient } = await import('../../src/config/redisConfig');

    expect(() => getRedisClient()).toThrow('Missing required environment variable: REDIS_URL');
    expect(hoisted.mockRedisCtor).not.toHaveBeenCalled();
  });

  it('constructs a Redis client with the configured URL and lazyConnect', async () => {
    process.env.REDIS_URL = 'redis://localhost:6379';
    const { getRedisClient } = await import('../../src/config/redisConfig');

    const client = getRedisClient();

    expect(hoisted.mockRedisCtor).toHaveBeenCalledTimes(1);
    expect(hoisted.mockRedisCtor).toHaveBeenCalledWith('redis://localhost:6379', {
      lazyConnect: true,
      enableReadyCheck: false,
    });
    expect(client).toBeDefined();
  });

  it('registers an error listener that logs connection errors', async () => {
    process.env.REDIS_URL = 'redis://localhost:6379';
    const { getRedisClient } = await import('../../src/config/redisConfig');
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    getRedisClient();

    expect(hoisted.mockOn).toHaveBeenCalledWith('error', expect.any(Function));
    const errorHandler = hoisted.mockOn.mock.calls[0][1];
    errorHandler(new Error('connection refused'));
    expect(consoleErrorSpy).toHaveBeenCalledWith('[Redis] Connection error:', 'connection refused');

    consoleErrorSpy.mockRestore();
  });

  it('returns the same singleton instance on repeated calls without constructing a new client', async () => {
    process.env.REDIS_URL = 'redis://localhost:6379';
    const { getRedisClient } = await import('../../src/config/redisConfig');

    const first = getRedisClient();
    const second = getRedisClient();

    expect(first).toBe(second);
    expect(hoisted.mockRedisCtor).toHaveBeenCalledTimes(1);
  });
});
