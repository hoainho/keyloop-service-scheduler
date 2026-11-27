import { trace, SpanStatusCode, isSpanContextValid } from '@opentelemetry/api';

export async function traced<T>(name: string, work: () => Promise<T>): Promise<T> {
  return trace.getTracer('keyloop.scheduler').startActiveSpan(name, async (span) => {
    try {
      return await work();
    } catch (error) {
      span.setStatus({ code: SpanStatusCode.ERROR });
      throw error;
    } finally {
      span.end();
    }
  });
}

export function currentTraceparent() {
  const ctx = trace.getActiveSpan()?.spanContext();
  return ctx && isSpanContextValid(ctx)
    ? ['00', ctx.traceId, ctx.spanId, ctx.traceFlags.toString(16).padStart(2, '0')].join('-')
    : null;
}

let stop: (() => Promise<void>) | undefined;
export function onTraceShutdown(shutdown: () => Promise<void>) {
  stop = shutdown;
}
export async function closeTracing() {
  await stop?.();
}
