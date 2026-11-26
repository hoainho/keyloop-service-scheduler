import { createLifecycle } from './application/lifecycle.js';
import { createLifecycleStore } from './adapters/lifecycle-postgres.js';
import { createBooking } from './application/booking.js';
import { observeRequest, requestId } from './adapters/observability/request.js';
import type { SchedulerMetrics } from './adapters/observability/metrics.js';
import { createBookingStore, type BookingOptions } from './adapters/booking-postgres.js';
import { BookingAdmission } from './application/booking-admission.js';
import { registerBooking } from './adapters/http/booking.js';
import type pg from 'pg';
import { createAvailabilityReader } from './adapters/availability-postgres.js';
import { ianaCalendar } from './adapters/calendar/iana-calendar.js';
import { registerAvailabilityRoute } from './adapters/http/availability.js';
import { createAvailability } from './application/availability.js';
import Fastify, { LogController, type FastifyInstance } from 'fastify';
import { registerHealthRoutes } from './adapters/http/health.js';
import type { ReadinessProbe } from './application/ports/readiness.js';

import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import { createAuthentication, type Authentication } from './adapters/http/authentication.js';

const writerAdmission = new BookingAdmission();

export interface BuildAppOptions {
  readonly authentication?: Authentication | undefined;
  readonly booking?: BookingOptions;
  readonly metrics?: SchedulerMetrics;
  readonly readiness: ReadinessProbe;
  readonly availability?: {
    readonly pool: pg.Pool;
    readonly nowNs: () => bigint;
  };
  readonly logLevel?: string;
}

/**
 * Composition root. Returns a fresh instance each call: it never listens and never
 * connects to PostgreSQL; the readiness probe is only consulted when `/readyz` is requested.
 */
export function buildApp(options: BuildAppOptions): FastifyInstance {
  const level = options.logLevel;
  const auth = createAuthentication(options.authentication);
  const app = Fastify({
    frameworkErrors: async (error, req, reply) => {
      observeRequest(req, reply, options.metrics);
      await auth.frameworkErrors(error, req, reply);
    },
    ajv: { customOptions: { removeAdditional: false, coerceTypes: false } },
    requestIdHeader: false,
    genReqId: requestId,
    logController: new LogController({
      requestIdLogLabel: 'requestId',
      disableRequestLogging: true,
    }),
    logger:
      level === undefined || level === 'silent'
        ? false
        : { level, serializers: { req: (req) => ({ method: req.method }) } },
  });
  app.addHook('onRequest', async (req, reply) => {
    observeRequest(req, reply, options.metrics);
  });
  auth.register(app);
  app.register(swagger, {
    openapi: {
      openapi: '3.0.3',
      info: { title: 'Keyloop Service Scheduler', version: '1.0.0' },
      components: {
        securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
      },
      security: [{ bearerAuth: [] }],
    },
  });
  app.register(swaggerUi, {
    routePrefix: '/docs',
    staticCSP: true,
    uiConfig: { validatorUrl: null },
  });
  app.register(async (routes) => {
    if (options.booking)
      registerBooking(
        routes,
        createBooking(
          createBookingStore(options.booking, ianaCalendar),
          writerAdmission,
          options.booking.nowNs,
        ),
        createLifecycle(
          createLifecycleStore(options.booking.pool, ianaCalendar),
          writerAdmission,
          options.booking.nowNs,
        ),
        options.metrics,
      );
    registerHealthRoutes(routes, options.readiness);
    if (options.availability) {
      const { pool, nowNs } = options.availability;
      registerAvailabilityRoute(
        routes,
        createAvailability(createAvailabilityReader(pool, ianaCalendar), ianaCalendar, nowNs),
      );
    }
  });
  return app;
}
