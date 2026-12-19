import http from 'http';
import https from 'https';
import axios from 'axios';
import { context } from '@opentelemetry/api';
import { suppressTracing } from '@opentelemetry/core';

// The live link to Authentik: one keep-alive connection pool shared by every
// call this service makes to Authentik, plus a heartbeat that keeps a pooled
// connection open between real calls.
//
// Without the heartbeat, a quiet spell longer than the idle timeout of
// Authentik or the proxy in front of it closes the pooled connection, and the
// next login pays DNS + TCP + TLS again. The heartbeat also tracks whether
// Authentik is reachable, which /health reports.

export const authentikHttpAgent = new http.Agent({ keepAlive: true });
export const authentikHttpsAgent = new https.Agent({ keepAlive: true });

// Authentik's own liveness endpoint: answers 200 without touching its database.
export const AUTHENTIK_HEARTBEAT_PATH = '/-/health/live/';

// Must stay below the shortest idle timeout between here and Authentik
// (proxies and load balancers commonly close idle connections after 30–60s).
// Override with AUTHENTIK_HEARTBEAT_INTERVAL_MS.
export const DEFAULT_HEARTBEAT_INTERVAL_MS = 20_000;
const MIN_HEARTBEAT_INTERVAL_MS = 1_000;

// Authentik can take over 2s to answer even its liveness endpoint, so this is
// generous enough that a slow answer is not reported as an outage. Beats run
// one after another and off the request path, so a long wait delays nothing.
export const HEARTBEAT_TIMEOUT_MS = 10_000;

// connecting: no heartbeat has finished yet.
export type AuthentikLinkStatus = 'connecting' | 'connected' | 'disconnected';

export interface AuthentikLinkState {
  status: AuthentikLinkStatus;
  // Round trip of the last heartbeat; set only while connected.
  latencyMs?: number;
  // Why the last heartbeat failed; set only while disconnected.
  error?: string;
}

let state: AuthentikLinkState = { status: 'connecting' };
let disconnectedAt = 0;
// Id of the running heartbeat loop, 0 when stopped. A loop stops scheduling
// itself once this no longer names it, so a stop and restart during an
// in-flight beat never leaves two loops running.
let activeLoop = 0;
let loopCount = 0;
let timer: NodeJS.Timeout | undefined;

export function getAuthentikLinkState(): AuthentikLinkState {
  return { ...state };
}

function heartbeatIntervalMs(): number {
  const raw = process.env.AUTHENTIK_HEARTBEAT_INTERVAL_MS;
  if (!raw) return DEFAULT_HEARTBEAT_INTERVAL_MS;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < MIN_HEARTBEAT_INTERVAL_MS) {
    console.warn(
      `[AuthentikLink] ignoring AUTHENTIK_HEARTBEAT_INTERVAL_MS=${raw} ` +
        `(must be a number >= ${MIN_HEARTBEAT_INTERVAL_MS}); using ${DEFAULT_HEARTBEAT_INTERVAL_MS}`,
    );
    return DEFAULT_HEARTBEAT_INTERVAL_MS;
  }
  return value;
}

// Logged only when the status changes, so an outage is two lines (lost and
// reconnected) instead of one line per heartbeat.
function recordSuccess(latencyMs: number): void {
  const previous = state.status;
  state = { status: 'connected', latencyMs };
  if (previous === 'connecting') {
    console.log(`[AuthentikLink] connected (${latencyMs}ms)`);
  } else if (previous === 'disconnected') {
    const downSeconds = Math.round((Date.now() - disconnectedAt) / 1000);
    console.log(`[AuthentikLink] reconnected after ${downSeconds}s down (${latencyMs}ms)`);
  }
}

function recordFailure(error: string, intervalMs: number): void {
  const previous = state.status;
  state = { status: 'disconnected', error };
  if (previous === 'disconnected') return;
  disconnectedAt = Date.now();
  const what = previous === 'connected' ? 'lost connection to' : 'cannot reach';
  console.warn(
    `[AuthentikLink] ${what} Authentik: ${error}; checking again every ${intervalMs / 1000}s`,
  );
}

// Never throws. Untraced: one span per heartbeat from every pod would bury
// the real Authentik calls in Jaeger.
async function beat(baseUrl: string, intervalMs: number): Promise<void> {
  const started = Date.now();
  try {
    const res = await context.with(suppressTracing(context.active()), () =>
      axios.get(`${baseUrl}${AUTHENTIK_HEARTBEAT_PATH}`, {
        httpAgent: authentikHttpAgent,
        httpsAgent: authentikHttpsAgent,
        timeout: HEARTBEAT_TIMEOUT_MS,
        maxRedirects: 0,
        validateStatus: () => true,
      }),
    );
    if (res.status >= 200 && res.status < 300) {
      recordSuccess(Date.now() - started);
    } else {
      recordFailure(`HTTP ${res.status}`, intervalMs);
    }
  } catch (err) {
    recordFailure(err instanceof Error ? err.message : String(err), intervalMs);
  }
}

// Starts the heartbeat and resolves once the first beat has finished, so boot
// can wait for the connection to open. Never rejects. Calling it again while
// it runs does nothing. The timer is unref'd and never keeps the process alive.
export async function startAuthentikHeartbeat(): Promise<void> {
  if (activeLoop) return;
  const baseUrl = (process.env.AUTHENTIK_URL || '').replace(/\/$/, '');
  if (!baseUrl) {
    console.warn('[AuthentikLink] AUTHENTIK_URL is not set; heartbeat not started');
    return;
  }
  const intervalMs = heartbeatIntervalMs();
  const loop = ++loopCount;
  activeLoop = loop;

  // The next beat is scheduled only after this one finishes, so a slow
  // Authentik never has two heartbeats in flight.
  const tick = async (): Promise<void> => {
    await beat(baseUrl, intervalMs);
    if (activeLoop === loop) {
      timer = setTimeout(tick, intervalMs);
      timer.unref();
    }
  };
  await tick();
}

export function stopAuthentikHeartbeat(): void {
  activeLoop = 0;
  clearTimeout(timer);
  timer = undefined;
}
