// src/tracing.ts imports this file directly, before the auto-instrumentations
// are registered — keep its imports to @opentelemetry/* only, never anything
// that pulls in express/pg/ioredis/axios.
import { Span, SpanStatusCode, TextMapPropagator, context, trace } from '@opentelemetry/api';
import {
  CompositePropagator,
  ExportResult,
  ExportResultCode,
  W3CBaggagePropagator,
  W3CTraceContextPropagator,
  getRPCMetadata,
} from '@opentelemetry/core';
import type {
  ReadableSpan,
  Span as SdkSpan,
  SpanExporter,
  SpanProcessor,
} from '@opentelemetry/sdk-trace-base';

// Shared tracer for calls this service makes out to external systems
// (Telegram Gateway, Authentik). Kept separate from the auto-instrumentation
// spans in src/tracing.ts so failures can be tagged with business context
// (which method, which provider) instead of just an HTTP status.
const tracer = trace.getTracer('autofik-sso-external-calls');

// Wraps an outbound call in its own span and marks it errored either when
// `fn` throws, or — for clients like TelegramGatewayClient/AuthentikClient
// that swallow failures into a `{ success: false, error }` result instead of
// throwing — when `isError` extracts an error message from the result.
export async function traceExternalCall<T>(
  spanName: string,
  attributes: Record<string, string | number | boolean>,
  fn: () => Promise<T>,
  isError?: (result: T) => string | undefined,
): Promise<T> {
  return tracer.startActiveSpan(spanName, { attributes }, async (span: Span) => {
    try {
      const result = await fn();
      const errorMessage = isError?.(result);
      if (errorMessage) {
        span.setAttribute('error.message', errorMessage);
        span.setStatus({ code: SpanStatusCode.ERROR, message: errorMessage });
      } else {
        span.setStatus({ code: SpanStatusCode.OK });
      }
      return result;
    } catch (error: any) {
      span.recordException(error);
      span.setStatus({ code: SpanStatusCode.ERROR, message: error?.message });
      throw error;
    } finally {
      span.end();
    }
  });
}

export { tracer as externalCallTracer };

// The account a verified request acts for, put on the request's HTTP server
// span (the one span of this service the sos-gateway's trace shows for
// verify-token/verify-profile), or on the active span outside an instrumented
// request. Opaque SSO account UUID and user|mechanic only — never the phone
// number, name, token or device id. A no-op when nothing is being traced.
export function setEndUserAttributes(role: 'user' | 'mechanic', id: string): void {
  const span = getRPCMetadata(context.active())?.span ?? trace.getActiveSpan();
  span?.setAttributes({ 'enduser.id': id, 'enduser.role': role });
}

// trace_id/span_id of the active span, to spread into a log line so the line
// can be joined to its trace in Jaeger. Empty outside a traced request (and
// in tests, where src/tracing.ts registers nothing).
export function traceLogFields(): { trace_id?: string; span_id?: string } {
  const spanContext = trace.getActiveSpan()?.spanContext();
  if (!spanContext || !trace.isSpanContextValid(spanContext)) return {};
  return { trace_id: spanContext.traceId, span_id: spanContext.spanId };
}

// W3C Trace Context + W3C Baggage, set explicitly instead of left to
// NodeSDK's default: OTEL_PROPAGATORS (or a future default) could otherwise
// swap in B3/Jaeger headers or `none`, and the sos-gateway's `traceparent`
// would silently stop joining this service's spans to its trace. The gateway
// and the SOS service propagate the same pair.
export function createTextMapPropagator(): TextMapPropagator {
  return new CompositePropagator({
    propagators: [new W3CTraceContextPropagator(), new W3CBaggagePropagator()],
  });
}

// JAEGER_SAMPLE_RATIO clamped to 0..1. Unset, blank or unparseable falls back
// to the documented default of 1 — a typo must not quietly become "sample
// nothing", which is what TraceIdRatioBasedSampler does with NaN.
export function parseSampleRatio(raw: string | undefined): number {
  const ratio = Number.parseFloat(raw ?? '');
  if (Number.isNaN(ratio)) return 1;
  return Math.min(1, Math.max(0, ratio));
}

const REDACTED = 'REDACTED';

// Replaces every value in a query string (with or without its leading '?')
// with REDACTED, keeping parameter names so a span still shows which
// parameters a request carried. A bare `?abc` part is redacted whole — it is
// a value without a name.
export function redactQueryString(query: string): string {
  const prefix = query.startsWith('?') ? '?' : '';
  const params = query.slice(prefix.length);
  if (!params) return query;
  return (
    prefix +
    params
      .split('&')
      .map((part) => {
        if (!part) return part;
        const eq = part.indexOf('=');
        return eq === -1 ? REDACTED : `${part.slice(0, eq)}=${REDACTED}`;
      })
      .join('&')
  );
}

// Same for a whole URL or path (`https://host/a?x=1`, `/a?x=1`); also drops
// any #fragment. A URL without a query comes back unchanged.
export function redactUrlQuery(url: string): string {
  const hash = url.indexOf('#');
  const withoutFragment = hash === -1 ? url : url.slice(0, hash);
  const q = withoutFragment.indexOf('?');
  if (q === -1) return withoutFragment;
  return withoutFragment.slice(0, q) + redactQueryString(withoutFragment.slice(q));
}

// Span attributes that can hold a query string, stable and older HTTP
// semconv alike (url.query is the bare query, the rest are URLs or paths).
const URL_ATTRIBUTES = ['url.full', 'url.query', 'http.url', 'http.target'] as const;

// Scrubs query values out of every recorded span's URL attributes before any
// exporter sees them. instrumentation-http copies a server request's
// url.query verbatim and redacts only four signature params in a client's
// url.full — so the OAuth code/state on /auth/callback, Authentik's
// ?username=<phone> lookups and Plasgate's ?private_key= would otherwise all
// reach Jaeger. Doing it here rather than in per-instrumentation hooks means
// it covers http and undici alike and edits the exact URL each
// instrumentation computed instead of rebuilding one. Must be registered
// ahead of the exporting processor.
export class QueryRedactionSpanProcessor implements SpanProcessor {
  onStart(span: SdkSpan): void {
    for (const key of URL_ATTRIBUTES) {
      const value = span.attributes[key];
      if (typeof value !== 'string') continue;
      const redacted = key === 'url.query' ? redactQueryString(value) : redactUrlQuery(value);
      if (redacted !== value) span.setAttribute(key, redacted);
    }
  }

  onEnd(): void {}

  forceFlush(): Promise<void> {
    return Promise.resolve();
  }

  shutdown(): Promise<void> {
    return Promise.resolve();
  }
}

// Endpoints excluded from tracking — health checks and swagger docs (its UI
// assets live under /api-docs/* too) would otherwise flood every trace
// backend with noise.
export const UNTRACKED_ENDPOINTS = ['/health', '/api-docs'];

// Config map for getNodeAutoInstrumentations() in src/tracing.ts, pulled out
// here (plain data/functions, no @opentelemetry/auto-instrumentations-node
// import) so the specific instrumentations it turns off/configures are unit
// testable without booting the real NodeSDK. net/dns/pg/redis/ioredis are
// disabled entirely — one span per socket/lookup/query/command with no
// per-span way to quiet just the noisy ones — and Express's per-middleware
// and per-request-handler layers are dropped, keeping only the route-match
// span. http keeps ignoreIncomingRequestHook so health checks and the
// swagger UI's own asset requests don't show up either.
export function buildAutoInstrumentationConfig(): Record<string, Record<string, unknown>> {
  return {
    '@opentelemetry/instrumentation-http': {
      ignoreIncomingRequestHook: (req: { url?: string }) =>
        UNTRACKED_ENDPOINTS.some((endpoint) => req.url?.startsWith(endpoint)),
    },
    '@opentelemetry/instrumentation-fs': { enabled: false },
    // Express 5 routes through the standalone `router` package, which
    // instrumentation-express already covers; leaving this on as well wraps
    // every layer twice (duplicate "request handler" spans and a
    // "middleware - patched" span per middleware).
    '@opentelemetry/instrumentation-router': { enabled: false },
    '@opentelemetry/instrumentation-net': { enabled: false },
    '@opentelemetry/instrumentation-dns': { enabled: false },
    '@opentelemetry/instrumentation-pg': { enabled: false },
    '@opentelemetry/instrumentation-redis': { enabled: false },
    '@opentelemetry/instrumentation-ioredis': { enabled: false },
    '@opentelemetry/instrumentation-express': {
      // Typed as ExpressLayerType[] upstream; these two string values are
      // exactly its enum values ('router' is kept, so route-match spans
      // still show which endpoint matched).
      ignoreLayersType: ['middleware', 'request_handler'],
    },
  };
}

// Wraps the OTLP exporter so a Jaeger outage is logged once when export
// starts failing and once when it recovers, instead of once per failed batch
// (every few seconds) for as long as the outage lasts. The BatchSpanProcessor
// already keeps export off the request path; this only decides what reaches
// the log, and always hands the real result back.
export class QuietSpanExporter implements SpanExporter {
  private failing = false;

  constructor(
    private readonly inner: SpanExporter,
    private readonly logger: Pick<Console, 'log' | 'warn'> = console,
  ) {}

  export(spans: ReadableSpan[], resultCallback: (result: ExportResult) => void): void {
    this.inner.export(spans, (result) => {
      if (result.code === ExportResultCode.SUCCESS) {
        if (this.failing) {
          this.failing = false;
          this.logger.log('[Tracing] Span export recovered');
        }
      } else if (!this.failing) {
        this.failing = true;
        this.logger.warn(
          `[Tracing] Span export failing (${result.error?.message ?? 'unknown error'}) — ` +
            'further failures are not logged until it recovers',
        );
      }
      resultCallback(result);
    });
  }

  shutdown(): Promise<void> {
    return this.inner.shutdown();
  }

  forceFlush(): Promise<void> {
    return this.inner.forceFlush?.() ?? Promise.resolve();
  }
}
