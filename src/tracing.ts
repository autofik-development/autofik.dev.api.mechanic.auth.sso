// OpenTelemetry / Jaeger tracing bootstrap.
//
// This file MUST be the first thing imported by the process entrypoint
// (see src/app.ts) — before 'reflect-metadata', 'pg', 'express', etc. —
// so the auto-instrumentations can patch those modules before anything
// else requires them.
import dotenv from 'dotenv';
dotenv.config({
  path: process.env.NODE_ENV === 'production' ? '/vault/secrets/config.env' : '.env',
});

import { NodeSDK } from '@opentelemetry/sdk-node';
import {
  BatchSpanProcessor,
  ParentBasedSampler,
  TraceIdRatioBasedSampler,
} from '@opentelemetry/sdk-trace';
import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-proto';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION } from '@opentelemetry/semantic-conventions';
// By file path, not via './utils': the barrel pulls in modules that load
// axios/ioredis/pg before the instrumentations below can patch them.
import {
  QueryRedactionSpanProcessor,
  QuietSpanExporter,
  buildAutoInstrumentationConfig,
  createTextMapPropagator,
  parseSampleRatio,
} from './utils/telemetryUtiles';

// Tests never trace and never patch modules. JAEGER_ENABLED=false only turns
// span export off — trace context still passes through (see spanProcessors).
const isTest = process.env.NODE_ENV === 'test';
const isExportEnabled = process.env.JAEGER_ENABLED !== 'false';

// Upper bound on the final span flush at SIGTERM/SIGINT, so an unreachable
// Jaeger can't hold the process past the orchestrator's grace period (each
// pending batch could otherwise wait out the exporter's own 10s timeout).
const SHUTDOWN_FLUSH_TIMEOUT_MS = 5000;

if (!isTest) {
  const serviceName = process.env.JAEGER_SERVICE_NAME || 'autofik-sso-service';
  // Jaeger (>=1.35, and v2) ingests OTLP natively on this endpoint; the
  // exporter speaks OTLP/HTTP + protobuf, as the sos-gateway and SOS do.
  const endpoint = process.env.JAEGER_EXPORTER_OTLP_ENDPOINT || 'http://localhost:4318/v1/traces';
  const sampleRatio = parseSampleRatio(process.env.JAEGER_SAMPLE_RATIO);

  const sdk = new NodeSDK({
    resource: resourceFromAttributes({
      [ATTR_SERVICE_NAME]: serviceName,
      [ATTR_SERVICE_VERSION]: process.env.npm_package_version || '0.0.0',
      'deployment.environment': process.env.NODE_ENV || 'development',
    }),
    textMapPropagator: createTextMapPropagator(),
    // ParentBased: a request carrying the sos-gateway's `traceparent` follows
    // the gateway's sampling decision; the ratio only applies to requests
    // that start a trace here.
    sampler: new ParentBasedSampler({ root: new TraceIdRatioBasedSampler(sampleRatio) }),
    // With no span processor NodeSDK registers no TracerProvider, so under
    // JAEGER_ENABLED=false the instrumentations get the API's no-op tracer —
    // which still extracts an inbound `traceparent` and re-injects it on
    // outbound calls (as a non-recording span). The trace passes through this
    // service unrecorded instead of being cut here.
    spanProcessors: isExportEnabled
      ? [
          // Ahead of the batch processor, so nothing is queued unscrubbed.
          new QueryRedactionSpanProcessor(),
          new BatchSpanProcessor({
            exporter: new QuietSpanExporter(new OTLPTraceExporter({ url: endpoint })),
          }),
        ]
      : [],
    // Traces only. Left unset, NodeSDK also starts OTLP metric and log
    // exporters aimed at localhost:4318/v1/{metrics,logs}, which Jaeger
    // answers with 404.
    metricReaders: [],
    logRecordProcessors: [],
    // See buildAutoInstrumentationConfig for what's disabled/configured and
    // why — kept there, not inline, so it's unit testable without booting
    // the real NodeSDK.
    instrumentations: [getNodeAutoInstrumentations(buildAutoInstrumentationConfig() as any)],
  });

  sdk.start();

  if (isExportEnabled) {
    console.log(
      `[Tracing] OpenTelemetry started — service="${serviceName}" exporter="${endpoint}"`,
    );

    const shutdown = () => {
      Promise.race([
        sdk.shutdown(),
        new Promise<void>((_, reject) =>
          setTimeout(
            () => reject(new Error(`span flush exceeded ${SHUTDOWN_FLUSH_TIMEOUT_MS}ms`)),
            SHUTDOWN_FLUSH_TIMEOUT_MS,
          ).unref(),
        ),
      ])
        .then(() => console.log('[Tracing] OpenTelemetry shut down'))
        .catch((err) => console.error('[Tracing] Error shutting down OpenTelemetry', err))
        .finally(() => process.exit(0));
    };

    process.on('SIGTERM', shutdown);
    process.on('SIGINT', shutdown);
  } else {
    console.log('[Tracing] Span export disabled — propagating W3C trace context only');
  }
} else {
  console.log('[Tracing] OpenTelemetry disabled');
}
