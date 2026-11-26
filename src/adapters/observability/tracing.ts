import { context, propagation, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { W3CTraceContextPropagator } from '@opentelemetry/core';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { BatchSpanProcessor, TracerProvider, type ReadableSpan } from '@opentelemetry/sdk-trace';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { registerInstrumentations } from '@opentelemetry/instrumentation';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { PgInstrumentation } from '@opentelemetry/instrumentation-pg';
import { onTraceShutdown } from './spans.js';

// Auto-instrumentation includes URLs, SQL and driver exception detail by default.
// Project each completed span onto a fixed wire schema before OTLP serialization.
function safeSpan(s: ReadableSpan): ReadableSpan {
  return {
    name: s.name.split(' ')[0]!,
    kind: s.kind,
    spanContext: () => s.spanContext(),
    ...(s.parentSpanContext ? { parentSpanContext: s.parentSpanContext } : {}),
    startTime: s.startTime,
    endTime: s.endTime,
    duration: s.duration,
    ended: s.ended,
    attributes: {},
    status: { code: s.status.code },
    events: [],
    links: [],
    droppedAttributesCount: s.droppedAttributesCount,
    droppedEventsCount: s.droppedEventsCount,
    droppedLinksCount: s.droppedLinksCount,
    resource: s.resource,
    instrumentationScope: s.instrumentationScope,
  };
}

export function startTracing(url: string) {
  const otlp = new OTLPTraceExporter({ url, timeoutMillis: 1000 });
  const exporter = {
    export: (spans: ReadableSpan[], cb: Parameters<typeof otlp.export>[1]) =>
      otlp.export(spans.map(safeSpan), cb),
    shutdown: () => otlp.shutdown(),
  };
  const provider = new TracerProvider({
    resource: resourceFromAttributes({ 'service.name': 'keyloop-scheduler' }),
    spanProcessors: [
      new BatchSpanProcessor({ exporter, scheduledDelayMillis: 250, exportTimeoutMillis: 1500 }),
    ],
  });
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  propagation.setGlobalPropagator(new W3CTraceContextPropagator());
  trace.setGlobalTracerProvider(provider);
  registerInstrumentations({
    tracerProvider: provider,
    instrumentations: [
      new HttpInstrumentation({ ignoreOutgoingRequestHook: () => true }),
      new PgInstrumentation({ requireParentSpan: true }),
    ],
  });
  onTraceShutdown(() => provider.shutdown());
}
