import { createPublicKey } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { jwtVerify } from 'jose';
import type { BookingScope } from '../../application/booking.js';
import { trustedScope } from './booking-request.js';

const KEYS_PER_CLASS = 4096;

export interface Authentication {
  publicKey: string;
  issuer: string;
  audience: string;
  now?: () => number;
}

declare module 'fastify' {
  interface FastifyRequest {
    tenant: BookingScope | null;
  }
}

export function requestScope(request: FastifyRequest): BookingScope {
  if (!request.tenant) throw new Error('Request has no authenticated scope');
  return request.tenant;
}

function problem(
  req: FastifyRequest,
  reply: FastifyReply,
  status: number,
  code: string,
  title: string,
) {
  return reply
    .code(status)
    .type('application/problem+json')
    .send({
      type: 'urn:keyloop:problem:' + code,
      status,
      code,
      title,
      detail: title,
      requestId: req.id,
      instance: 'urn:keyloop:request:' + req.id,
      alternatives: [],
    });
}

export function createAuthentication(config?: Authentication, keysPerClass = KEYS_PER_CLASS) {
  if (!Number.isInteger(keysPerClass) || keysPerClass < 1 || keysPerClass > KEYS_PER_CLASS)
    throw new Error('Invalid counter key capacity');
  const key = config && createPublicKey(config.publicKey);
  if (
    config &&
    (!config.issuer.trim() ||
      !config.audience.trim() ||
      key?.asymmetricKeyType !== 'rsa' ||
      (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048)
  )
    throw new Error('Invalid JWT verifier configuration');
  const now = config?.now ?? Date.now;
  const authenticatedCounts = new Map<string, number>();
  const sourceCounts = new Map<string, number>();
  let minute = -1;
  async function authorize(req: FastifyRequest, reply: FastifyReply, unregistered = false) {
    const timestamp = now();
    const credential = req.headers.authorization;
    if (config && key && credential && /^Bearer /i.test(credential)) {
      try {
        const { payload } = await jwtVerify(credential.slice(7), key, {
          algorithms: ['RS256'],
          issuer: config.issuer,
          audience: config.audience,
          requiredClaims: ['exp', 'nbf', 'sub', 'dealershipId'],
          clockTolerance: 30,
          currentDate: new Date(timestamp),
        });
        if (typeof payload.dealershipId === 'string' && typeof payload.sub === 'string') {
          req.tenant = trustedScope({ dealershipId: payload.dealershipId, subjectId: payload.sub });
        }
      } catch {
        /* A failure at any verification step consumes the unauthenticated IP quota. */
      }
    }
    // Fixed partitions never evict admitted identities or borrow the other's capacity.
    const countedAt = now();
    const window = Math.floor(countedAt / 60000);
    if (window !== minute) {
      authenticatedCounts.clear();
      sourceCounts.clear();
      minute = window;
    }
    const principal = req.tenant
      ? JSON.stringify([req.tenant.dealershipId, req.tenant.subjectId])
      : req.ip;
    const counts = req.tenant ? authenticatedCounts : sourceCounts;
    const count = counts.get(principal);
    if (
      (count === undefined && counts.size >= keysPerClass) ||
      (count ?? 0) >= (req.tenant ? 60 : 30)
    ) {
      reply.header('Retry-After', String(Math.ceil(((window + 1) * 60000 - countedAt) / 1000)));
      return problem(req, reply, 429, 'rate_limited', 'Too many requests');
    }
    counts.set(principal, (count ?? 0) + 1);
    if (!req.tenant && !unregistered) {
      reply.header('WWW-Authenticate', 'Bearer');
      return problem(req, reply, 401, 'unauthorized', 'A valid bearer token is required');
    }
  }
  return {
    register(app: FastifyInstance) {
      app.decorateRequest('tenant', null);
      app.addHook('onRequest', async (req, reply) => {
        const route = req.routeOptions.url;
        if (route === '/healthz' || route === '/readyz') return;
        return authorize(req, reply, req.is404);
      });
      app.setNotFoundHandler((req, reply) =>
        problem(req, reply, 404, 'not_found', 'Route not found'),
      );
    },
    async frameworkErrors(
      error: { statusCode?: number },
      req: FastifyRequest,
      reply: FastifyReply,
    ) {
      // The router can reject a URL before invoking any onRequest hook.
      await authorize(req, reply);
      if (reply.sent) return;
      if (error.statusCode && error.statusCode < 500)
        return problem(req, reply, error.statusCode, 'invalid_request', 'Invalid request');
      return problem(req, reply, 500, 'internal_error', 'Internal server error');
    },
  };
}

export function authenticationFromEnv(env: NodeJS.ProcessEnv): Authentication | undefined {
  const { JWT_PUBLIC_KEY: publicKey, JWT_ISSUER: issuer, JWT_AUDIENCE: audience } = env;
  if (publicKey === undefined && issuer === undefined && audience === undefined) return undefined;
  if (!publicKey || !issuer || !audience) throw new Error('Incomplete JWT verifier configuration');
  return { publicKey, issuer, audience };
}
