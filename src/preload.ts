import { register } from 'node:module';
// Register before importing either the instrumentation providers or the service.
if (process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT) {
  try {
    register('@opentelemetry/instrumentation/hook.mjs', import.meta.url);
    const { startTracing } = await import('./adapters/observability/tracing.js');
    startTracing(process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT);
  } catch {
    process.stderr.write('Tracing unavailable\n');
  }
}
