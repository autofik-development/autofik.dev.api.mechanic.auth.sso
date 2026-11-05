import { afterAll, beforeAll, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import {
  Context,
  ContextManager,
  ROOT_CONTEXT,
  TraceFlags,
  context,
  defaultTextMapGetter,
  defaultTextMapSetter,
  propagation,
  trace,
} from '@opentelemetry/api';
import { ExportResult, ExportResultCode, RPCType, setRPCMetadata } from '@opentelemetry/core';
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  ReadableSpan,
  SimpleSpanProcessor,
  SpanExporter,
} from '@opentelemetry/sdk-trace-base';

import {
  QueryRedactionSpanProcessor,
  QuietSpanExporter,
  UNTRACKED_ENDPOINTS,
  buildAutoInstrumentationConfig,
  createTextMapPropagator,
  parseSampleRatio,
  redactQueryString,
  redactUrlQuery,
  setEndUserAttributes,
  traceLogFields,
} from '../../src/utils/telemetryUtiles';

// src/tracing.ts is a no-op under NODE_ENV=test, so nothing registers a
// context manager here. This synchronous one is enough for `context.with`
// around the (synchronous) helpers under test.
class SyncContextManager implements ContextManager {
  private current: Context = ROOT_CONTEXT;
  active(): Context {
    return this.current;
  }
  with<A extends unknown[], F extends (...args: A) => ReturnType<F>>(
    ctx: Context,
    fn: F,
    thisArg?: ThisParameterType<F>,
    ...args: A
  ): ReturnType<F> {
    const previous = this.current;
    this.current = ctx;
    try {
      return fn.call(thisArg, ...args);
    } finally {
      this.current = previous;
    }
  }
  bind<T>(_ctx: Context, target: T): T {
    return target;
  }
  enable(): this {
    return this;
  }
  disable(): this {
    this.current = ROOT_CONTEXT;
    return this;
  }
}

const TRACE_ID = '0af7651916cd43dd8448eb211c80319c';
const SPAN_ID = 'b7ad6b7169203331';

function recordingTracer() {
  const exporter = new InMemorySpanExporter();
  const provider = new BasicTracerProvider({
    spanProcessors: [new QueryRedactionSpanProcessor(), new SimpleSpanProcessor(exporter)],
  });
  return { exporter, tracer: provider.getTracer('telemetry-utiles-test') };
}

beforeAll(() => {
  context.setGlobalContextManager(new SyncContextManager());
});

afterAll(() => {
  context.disable();
});

describe('createTextMapPropagator', () => {
  const propagator = createTextMapPropagator();

  it('speaks W3C trace context and W3C baggage — the headers the sos-gateway sends', () => {
    expect(propagator.fields()).toEqual(['traceparent', 'tracestate', 'baggage']);
  });

  it('extracts the gateway traceparent and baggage, and injects them back unchanged', () => {
    const inbound = {
      traceparent: `00-${TRACE_ID}-${SPAN_ID}-01`,
      baggage: 'tenant=autofik',
    };

    const extracted = propagator.extract(ROOT_CONTEXT, inbound, defaultTextMapGetter);
    const spanContext = trace.getSpanContext(extracted);
    expect(spanContext).toMatchObject({
      traceId: TRACE_ID,
      spanId: SPAN_ID,
      traceFlags: TraceFlags.SAMPLED,
      isRemote: true,
    });
    expect(propagation.getBaggage(extracted)?.getEntry('tenant')?.value).toBe('autofik');

    const outbound: Record<string, string> = {};
    propagator.inject(extracted, outbound, defaultTextMapSetter);
    expect(outbound).toEqual(inbound);
  });

  it('ignores B3 headers, so OTEL_PROPAGATORS cannot switch the wire format', () => {
    const extracted = propagator.extract(
      ROOT_CONTEXT,
      { b3: `${TRACE_ID}-${SPAN_ID}-1` },
      defaultTextMapGetter,
    );
    expect(trace.getSpanContext(extracted)).toBeUndefined();
  });
});

describe('parseSampleRatio', () => {
  it.each([
    [undefined, 1],
    ['', 1],
    ['not-a-number', 1],
    ['0', 0],
    ['0.25', 0.25],
    ['1', 1],
    ['-0.5', 0],
    ['5', 1],
  ])('parses %j as %d', (raw, expected) => {
    expect(parseSampleRatio(raw)).toBe(expected);
  });
});

describe('redactQueryString', () => {
  it.each([
    ['code=abc&state=def', 'code=REDACTED&state=REDACTED'],
    ['?username=%2B85512345678', '?username=REDACTED'],
    ['?private_key=k&x-id=PutObject', '?private_key=REDACTED&x-id=REDACTED'],
    ['?85512345678', '?REDACTED'],
    ['a=&b=1', 'a=REDACTED&b=REDACTED'],
    ['a=1&&b=2', 'a=REDACTED&&b=REDACTED'],
    ['next=/application/o/authorize/?state=s', 'next=REDACTED'],
    ['?', '?'],
    ['', ''],
  ])('redacts %j to %j', (query, expected) => {
    expect(redactQueryString(query)).toBe(expected);
  });
});

describe('redactUrlQuery', () => {
  it.each([
    [
      'https://authentik.example.com/api/v3/core/users/?username=855123',
      'https://authentik.example.com/api/v3/core/users/?username=REDACTED',
    ],
    [
      '/api/mechanic/auth/callback?code=abc&state=def',
      '/api/mechanic/auth/callback?code=REDACTED&state=REDACTED',
    ],
    [
      'https://h/flows/executor/x/?flow_token=t&next=%2Fapplication%2Fo%2Fauthorize%2F%3Fstate%3Ds',
      'https://h/flows/executor/x/?flow_token=REDACTED&next=REDACTED',
    ],
    ['https://h/a?x=1#frag', 'https://h/a?x=REDACTED'],
    ['https://h/a#access_token=t', 'https://h/a'],
    ['https://h/api/mechanic/verify-token', 'https://h/api/mechanic/verify-token'],
  ])('redacts %j to %j', (url, expected) => {
    expect(redactUrlQuery(url)).toBe(expected);
  });
});

describe('buildAutoInstrumentationConfig', () => {
  it('disables the background infra instrumentations (net, dns, pg, redis, ioredis)', () => {
    const config = buildAutoInstrumentationConfig();

    expect(config['@opentelemetry/instrumentation-net']).toEqual({ enabled: false });
    expect(config['@opentelemetry/instrumentation-dns']).toEqual({ enabled: false });
    expect(config['@opentelemetry/instrumentation-pg']).toEqual({ enabled: false });
    expect(config['@opentelemetry/instrumentation-redis']).toEqual({ enabled: false });
    expect(config['@opentelemetry/instrumentation-ioredis']).toEqual({ enabled: false });
  });

  it('disables fs and router (express 5 routes through router, already covered)', () => {
    const config = buildAutoInstrumentationConfig();

    expect(config['@opentelemetry/instrumentation-fs']).toEqual({ enabled: false });
    expect(config['@opentelemetry/instrumentation-router']).toEqual({ enabled: false });
  });

  it('drops express middleware/request_handler layer spans but keeps router spans', () => {
    const config = buildAutoInstrumentationConfig();
    const expressConfig = config['@opentelemetry/instrumentation-express'] as {
      ignoreLayersType: string[];
    };

    expect(expressConfig.ignoreLayersType).toEqual(['middleware', 'request_handler']);
    expect(expressConfig.ignoreLayersType).not.toContain('router');
  });

  it('ignores incoming requests to untracked endpoints only', () => {
    const config = buildAutoInstrumentationConfig();
    const httpConfig = config['@opentelemetry/instrumentation-http'] as {
      ignoreIncomingRequestHook: (req: { url?: string }) => boolean;
    };

    expect(httpConfig.ignoreIncomingRequestHook({ url: '/health' })).toBe(true);
    expect(httpConfig.ignoreIncomingRequestHook({ url: '/api-docs/index.html' })).toBe(true);
    expect(httpConfig.ignoreIncomingRequestHook({ url: '/api/mechanic/verify-profile' })).toBe(false);
    expect(httpConfig.ignoreIncomingRequestHook({ url: undefined })).toBe(false);
  });

  it('UNTRACKED_ENDPOINTS matches what the http hook actually ignores', () => {
    expect(UNTRACKED_ENDPOINTS).toEqual(['/health', '/api-docs']);
  });
});

describe('QueryRedactionSpanProcessor', () => {
  it('scrubs query values from URL attributes before the span is exported', () => {
    const { exporter, tracer } = recordingTracer();

    tracer
      .startSpan('POST', {
        attributes: {
          'url.full': 'https://cloudapi.plasgate.com/rest/send?private_key=secret-key',
          'url.query': 'code=oauth-code&state=oauth-state',
          'http.url': 'https://h/a?username=855123',
          'http.target': '/api/mechanic/auth/callback?code=c',
          'url.path': '/rest/send',
          'http.request.method': 'POST',
        },
      })
      .end();

    const [span] = exporter.getFinishedSpans();
    expect(span.attributes).toEqual({
      'url.full': 'https://cloudapi.plasgate.com/rest/send?private_key=REDACTED',
      'url.query': 'code=REDACTED&state=REDACTED',
      'http.url': 'https://h/a?username=REDACTED',
      'http.target': '/api/mechanic/auth/callback?code=REDACTED',
      'url.path': '/rest/send',
      'http.request.method': 'POST',
    });
  });

  it('leaves spans without a query string untouched', () => {
    const { exporter, tracer } = recordingTracer();

    tracer
      .startSpan('GET', { attributes: { 'url.full': 'https://h/api/mechanic/verify-profile' } })
      .end();

    expect(exporter.getFinishedSpans()[0].attributes).toEqual({
      'url.full': 'https://h/api/mechanic/verify-profile',
    });
  });

  it('has nothing to flush or shut down', async () => {
    const processor = new QueryRedactionSpanProcessor();
    processor.onEnd();
    await expect(processor.forceFlush()).resolves.toBeUndefined();
    await expect(processor.shutdown()).resolves.toBeUndefined();
  });
});

describe('QuietSpanExporter', () => {
  const ok: ExportResult = { code: ExportResultCode.SUCCESS };
  const failed: ExportResult = {
    code: ExportResultCode.FAILED,
    error: new Error('connect ECONNREFUSED 127.0.0.1:4318'),
  };

  function fakeExporter(results: ExportResult[]) {
    return {
      export: vi.fn((_spans: ReadableSpan[], cb: (r: ExportResult) => void) => cb(results.shift()!)),
      shutdown: vi.fn(async () => undefined),
      forceFlush: vi.fn(async () => undefined),
    };
  }

  type LogFn = (...data: unknown[]) => void;
  let logger: { log: Mock<LogFn>; warn: Mock<LogFn> };
  beforeEach(() => {
    logger = { log: vi.fn<LogFn>(), warn: vi.fn<LogFn>() };
  });

  it('logs the first failure and the recovery once each, and passes every result through', () => {
    const inner = fakeExporter([ok, failed, failed, failed, ok, ok]);
    const exporter = new QuietSpanExporter(inner, logger);
    const results: ExportResult[] = [];

    for (let i = 0; i < 6; i++) exporter.export([], (r) => results.push(r));

    expect(results.map((r) => r.code)).toEqual([
      ExportResultCode.SUCCESS,
      ExportResultCode.FAILED,
      ExportResultCode.FAILED,
      ExportResultCode.FAILED,
      ExportResultCode.SUCCESS,
      ExportResultCode.SUCCESS,
    ]);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn.mock.calls[0][0]).toContain('connect ECONNREFUSED 127.0.0.1:4318');
    expect(logger.log).toHaveBeenCalledTimes(1);
    expect(logger.log).toHaveBeenCalledWith('[Tracing] Span export recovered');
  });

  it('logs again if export fails again after recovering', () => {
    const exporter = new QuietSpanExporter(fakeExporter([failed, ok, failed]), logger);

    for (let i = 0; i < 3; i++) exporter.export([], () => undefined);

    expect(logger.warn).toHaveBeenCalledTimes(2);
  });

  it('names an unknown error when the failure carries none', () => {
    const exporter = new QuietSpanExporter(
      fakeExporter([{ code: ExportResultCode.FAILED }]),
      logger,
    );

    exporter.export([], () => undefined);

    expect(logger.warn.mock.calls[0][0]).toContain('unknown error');
  });

  it('delegates shutdown and forceFlush to the wrapped exporter', async () => {
    const inner = fakeExporter([]);
    const exporter = new QuietSpanExporter(inner, logger);

    await exporter.forceFlush();
    await exporter.shutdown();

    expect(inner.forceFlush).toHaveBeenCalledTimes(1);
    expect(inner.shutdown).toHaveBeenCalledTimes(1);
  });

  it('resolves forceFlush when the wrapped exporter has none', async () => {
    const inner: SpanExporter = { export: vi.fn(), shutdown: vi.fn(async () => undefined) };

    await expect(new QuietSpanExporter(inner, logger).forceFlush()).resolves.toBeUndefined();
  });
});

describe('setEndUserAttributes', () => {
  it('tags the HTTP server span of the request, not the active child span', () => {
    const { exporter, tracer } = recordingTracer();
    const serverSpan = tracer.startSpan('GET /api/mechanic/verify-token');
    const requestContext = setRPCMetadata(trace.setSpan(ROOT_CONTEXT, serverSpan), {
      type: RPCType.HTTP,
      span: serverSpan,
    });
    const handlerSpan = tracer.startSpan('request handler', {}, requestContext);

    context.with(trace.setSpan(requestContext, handlerSpan), () =>
      setEndUserAttributes('mechanic', 'b2a4c7c0-3a5e-4d7f-9c1e-2f6a8b9d0e1f'),
    );
    handlerSpan.end();
    serverSpan.end();

    const byName = Object.fromEntries(exporter.getFinishedSpans().map((s) => [s.name, s]));
    expect(byName['GET /api/mechanic/verify-token'].attributes).toEqual({
      'enduser.id': 'b2a4c7c0-3a5e-4d7f-9c1e-2f6a8b9d0e1f',
      'enduser.role': 'mechanic',
    });
    expect(byName['request handler'].attributes).toEqual({});
  });

  it('falls back to the active span outside an instrumented HTTP request', () => {
    const { exporter, tracer } = recordingTracer();
    const span = tracer.startSpan('job');

    context.with(trace.setSpan(ROOT_CONTEXT, span), () =>
      setEndUserAttributes('mechanic', 'c1d2e3f4-0000-4000-8000-000000000001'),
    );
    span.end();

    expect(exporter.getFinishedSpans()[0].attributes).toEqual({
      'enduser.id': 'c1d2e3f4-0000-4000-8000-000000000001',
      'enduser.role': 'mechanic',
    });
  });

  it('is a no-op when nothing is being traced', () => {
    expect(() => setEndUserAttributes('mechanic', 'c1d2e3f4')).not.toThrow();
  });
});

describe('traceLogFields', () => {
  it('returns the active trace and span id', () => {
    const span = trace.wrapSpanContext({
      traceId: TRACE_ID,
      spanId: SPAN_ID,
      traceFlags: TraceFlags.SAMPLED,
    });

    const fields = context.with(trace.setSpan(ROOT_CONTEXT, span), () => traceLogFields());

    expect(fields).toEqual({ trace_id: TRACE_ID, span_id: SPAN_ID });
  });

  it('is empty outside a trace', () => {
    expect(traceLogFields()).toEqual({});
  });

  it('is empty for an invalid span context', () => {
    const span = trace.wrapSpanContext({
      traceId: '00000000000000000000000000000000',
      spanId: '0000000000000000',
      traceFlags: TraceFlags.NONE,
    });

    expect(context.with(trace.setSpan(ROOT_CONTEXT, span), () => traceLogFields())).toEqual({});
  });
});
