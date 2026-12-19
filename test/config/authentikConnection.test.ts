import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { context } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { isTracingSuppressed } from '@opentelemetry/core';

const mockGet = vi.hoisted(() => vi.fn());
vi.mock('axios', () => ({ default: { get: mockGet } }));

type ConnectionModule = typeof import('../../src/config/authentikConnection');

const INTERVAL = 20_000;
const HEALTH_URL = 'https://authentik.example.com/-/health/live/';

// setImmediate stays real (only setTimeout and Date are faked), so this lets
// every pending promise of an in-flight heartbeat settle.
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe('authentikConnection', () => {
  let mod: ConnectionModule;
  let logSpy: ReturnType<typeof vi.spyOn>;
  let warnSpy: ReturnType<typeof vi.spyOn>;
  const savedEnv = { ...process.env };

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    mockGet.mockReset();
    mockGet.mockResolvedValue({ status: 200 });
    process.env.AUTHENTIK_URL = 'https://authentik.example.com/';
    delete process.env.AUTHENTIK_HEARTBEAT_INTERVAL_MS;
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // Fresh module per test: the link state lives at module level.
    vi.resetModules();
    mod = await import('../../src/config/authentikConnection');
  });

  afterEach(() => {
    mod.stopAuthentikHeartbeat();
    vi.useRealTimers();
    vi.restoreAllMocks();
    process.env = { ...savedEnv };
  });

  it('reports connecting before any heartbeat has finished', () => {
    expect(mod.getAuthentikLinkState()).toEqual({ status: 'connecting' });
  });

  it("checks Authentik's liveness endpoint over the shared keep-alive pool", async () => {
    await mod.startAuthentikHeartbeat();

    expect(mockGet).toHaveBeenCalledTimes(1);
    const [url, options] = mockGet.mock.calls[0];
    expect(url).toBe(HEALTH_URL);
    expect(options).toEqual(
      expect.objectContaining({
        httpAgent: mod.authentikHttpAgent,
        httpsAgent: mod.authentikHttpsAgent,
        timeout: mod.HEARTBEAT_TIMEOUT_MS,
        maxRedirects: 0,
      }),
    );
    // Every status is handled by the heartbeat itself, none thrown by axios.
    expect(options.validateStatus(503)).toBe(true);
  });

  it('keeps its pooled connections open between requests', () => {
    expect(mod.authentikHttpAgent).toMatchObject({ keepAlive: true });
    expect(mod.authentikHttpsAgent).toMatchObject({ keepAlive: true });
  });

  it('becomes connected with the round-trip latency on a 2xx answer', async () => {
    mockGet.mockImplementation(async () => {
      vi.setSystemTime(Date.now() + 42);
      return { status: 204 };
    });

    await mod.startAuthentikHeartbeat();

    expect(mod.getAuthentikLinkState()).toEqual({ status: 'connected', latencyMs: 42 });
    expect(logSpy).toHaveBeenCalledWith('[AuthentikLink] connected (42ms)');
  });

  it('becomes disconnected on a non-2xx answer', async () => {
    mockGet.mockResolvedValue({ status: 503 });

    await mod.startAuthentikHeartbeat();

    expect(mod.getAuthentikLinkState()).toEqual({ status: 'disconnected', error: 'HTTP 503' });
    expect(warnSpy).toHaveBeenCalledWith(
      '[AuthentikLink] cannot reach Authentik: HTTP 503; checking again every 20s',
    );
  });

  it('becomes disconnected with the error message when the request fails', async () => {
    mockGet.mockRejectedValue(new Error('connect ECONNREFUSED'));

    await mod.startAuthentikHeartbeat();

    expect(mod.getAuthentikLinkState()).toEqual({
      status: 'disconnected',
      error: 'connect ECONNREFUSED',
    });
  });

  it('describes a non-Error rejection as a string', async () => {
    mockGet.mockRejectedValue('socket hang up');

    await mod.startAuthentikHeartbeat();

    expect(mod.getAuthentikLinkState()).toEqual({
      status: 'disconnected',
      error: 'socket hang up',
    });
  });

  it('beats again only after the interval has passed', async () => {
    await mod.startAuthentikHeartbeat();
    expect(mockGet).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(INTERVAL - 1);
    expect(mockGet).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    await flush();
    expect(mockGet).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(INTERVAL);
    await flush();
    expect(mockGet).toHaveBeenCalledTimes(3);
  });

  it('never keeps the process alive', async () => {
    const unref = vi.fn();
    const realSetTimeout = globalThis.setTimeout;
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) => {
      const handle = realSetTimeout(fn, ms);
      handle.unref = unref.mockReturnValue(handle);
      return handle;
    }) as typeof setTimeout);

    await mod.startAuthentikHeartbeat();

    expect(unref).toHaveBeenCalled();
  });

  it('logs a lost connection once, however many heartbeats fail', async () => {
    await mod.startAuthentikHeartbeat();
    mockGet.mockRejectedValue(new Error('timeout of 10000ms exceeded'));

    await vi.advanceTimersByTimeAsync(INTERVAL);
    await flush();
    await vi.advanceTimersByTimeAsync(INTERVAL);
    await flush();

    expect(mockGet).toHaveBeenCalledTimes(3);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(
      '[AuthentikLink] lost connection to Authentik: timeout of 10000ms exceeded; checking again every 20s',
    );
  });

  it('logs the reconnection with how long the link was down', async () => {
    mockGet.mockRejectedValue(new Error('getaddrinfo ENOTFOUND'));
    await mod.startAuthentikHeartbeat();
    await vi.advanceTimersByTimeAsync(INTERVAL);
    await flush();
    await vi.advanceTimersByTimeAsync(INTERVAL);
    await flush();

    mockGet.mockResolvedValue({ status: 200 });
    await vi.advanceTimersByTimeAsync(INTERVAL);
    await flush();

    expect(mod.getAuthentikLinkState()).toEqual({ status: 'connected', latencyMs: 0 });
    expect(logSpy).toHaveBeenCalledWith('[AuthentikLink] reconnected after 60s down (0ms)');
  });

  it('logs nothing while it stays connected', async () => {
    await mod.startAuthentikHeartbeat();
    await vi.advanceTimersByTimeAsync(INTERVAL);
    await flush();

    expect(mockGet).toHaveBeenCalledTimes(2);
    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('runs the heartbeat untraced', async () => {
    const manager = new AsyncLocalStorageContextManager().enable();
    context.setGlobalContextManager(manager);
    let suppressed: boolean | undefined;
    mockGet.mockImplementation(async () => {
      suppressed = isTracingSuppressed(context.active());
      return { status: 200 };
    });

    try {
      await mod.startAuthentikHeartbeat();
    } finally {
      context.disable();
    }

    expect(suppressed).toBe(true);
  });

  it('strips a trailing slash from AUTHENTIK_URL', async () => {
    process.env.AUTHENTIK_URL = 'https://authentik.example.com';
    await mod.startAuthentikHeartbeat();
    expect(mockGet.mock.calls[0][0]).toBe(HEALTH_URL);
  });

  it('does not start without AUTHENTIK_URL', async () => {
    delete process.env.AUTHENTIK_URL;

    await mod.startAuthentikHeartbeat();

    expect(mockGet).not.toHaveBeenCalled();
    expect(mod.getAuthentikLinkState()).toEqual({ status: 'connecting' });
    expect(warnSpy).toHaveBeenCalledWith(
      '[AuthentikLink] AUTHENTIK_URL is not set; heartbeat not started',
    );
  });

  it('uses AUTHENTIK_HEARTBEAT_INTERVAL_MS when set', async () => {
    process.env.AUTHENTIK_HEARTBEAT_INTERVAL_MS = '5000';

    await mod.startAuthentikHeartbeat();
    await vi.advanceTimersByTimeAsync(5_000);
    await flush();

    expect(mockGet).toHaveBeenCalledTimes(2);
  });

  it.each(['abc', '500', '-1'])(
    'ignores AUTHENTIK_HEARTBEAT_INTERVAL_MS=%s and uses the default',
    async (value) => {
      process.env.AUTHENTIK_HEARTBEAT_INTERVAL_MS = value;

      await mod.startAuthentikHeartbeat();
      await vi.advanceTimersByTimeAsync(INTERVAL - 1);
      expect(mockGet).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      await flush();

      expect(mockGet).toHaveBeenCalledTimes(2);
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining(`ignoring AUTHENTIK_HEARTBEAT_INTERVAL_MS=${value}`),
      );
    },
  );

  it('ignores a second start while running', async () => {
    await mod.startAuthentikHeartbeat();
    await mod.startAuthentikHeartbeat();

    expect(mockGet).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(1);
  });

  it('stops beating once stopped', async () => {
    await mod.startAuthentikHeartbeat();
    mod.stopAuthentikHeartbeat();

    await vi.advanceTimersByTimeAsync(INTERVAL * 3);

    expect(mockGet).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not reschedule a beat that was in flight when stopped', async () => {
    const pending = deferred<{ status: number }>();
    mockGet.mockReturnValueOnce(pending.promise);

    const started = mod.startAuthentikHeartbeat();
    mod.stopAuthentikHeartbeat();
    pending.resolve({ status: 200 });
    await started;

    expect(vi.getTimerCount()).toBe(0);
  });

  it('runs a single loop when restarted while a beat is in flight', async () => {
    const pending = deferred<{ status: number }>();
    mockGet.mockReturnValueOnce(pending.promise);

    const first = mod.startAuthentikHeartbeat();
    mod.stopAuthentikHeartbeat();
    const second = mod.startAuthentikHeartbeat();
    pending.resolve({ status: 200 });
    await Promise.all([first, second]);

    expect(vi.getTimerCount()).toBe(1);
  });

  it('hands out a copy of the state', async () => {
    await mod.startAuthentikHeartbeat();
    const snapshot = mod.getAuthentikLinkState();
    snapshot.status = 'disconnected';

    expect(mod.getAuthentikLinkState().status).toBe('connected');
  });
});
