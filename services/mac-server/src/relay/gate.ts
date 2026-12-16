import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { EVENTS_PATH, SIGNED_MEDIA_PREFIX } from '@qiu-creator/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { needsToken } from '../auth/public-routes.js';
import { errorBody, type App } from '../http/app-type.js';
import { relayAllowed, RELAY_UPLOADS, trafficClassOf } from './allowlist.js';
import { relaySocketOf, type RelaySocket } from './relay-socket.js';
import type { RelayRuntime } from './runtime.js';

const gzipAsync = promisify(gzip);
const COMPRESS_FROM_BYTES = 1024;
const GZIP_LEVEL = 5;
/** Answers made of signed links only; nothing to gain, and links are credentials. */
const NEVER_COMPRESSED: ReadonlySet<string> = new Set(['/api/v1/media/signed-urls']);

async function refuse(
  reply: FastifyReply,
  status: number,
  message: string,
  retryAfterMs?: number,
): Promise<void> {
  if (retryAfterMs !== undefined) {
    reply.header('retry-after', String(Math.max(1, Math.ceil(retryAfterMs / 1000))));
  }
  const code = status === 413 ? 'payload_too_large' : status === 429 ? 'rate_limited' : 'forbidden';
  await reply.code(status).send(errorBody(code, message));
}

/** `IncomingMessage.complete` is still false here for every request, so go by the headers. */
function hasBody(req: FastifyRequest): boolean {
  return (
    req.headers['transfer-encoding'] !== undefined || Number(req.headers['content-length'] ?? 0) > 0
  );
}

/** One line per request. Never the URL: queries hold signatures, paths hold ids and file names. */
function logWhenDone(req: FastifyRequest, reply: FastifyReply, socket: RelaySocket): void {
  const started = performance.now();
  const sentBefore = socket.bytesSent;
  reply.raw.once('close', () => {
    req.log.info(
      {
        device: socket.certificate.deviceId,
        certificate: socket.certificate.serial.slice(-8),
        ip: socket.remoteAddress,
        method: req.method,
        route: req.routeOptions.url ?? null,
        status: reply.raw.statusCode,
        bytes: socket.bytesSent - sentBefore,
        ms: Math.round(performance.now() - started),
      },
      'relay request',
    );
  });
}

/**
 * First hook of every request, before authentication: for requests from the
 * relay it applies the route allowlist, the per-device limits and the traffic
 * class. Requests from the LAN listener pass untouched.
 */
export function registerRelayGate(app: App, runtime: RelayRuntime): void {
  const { limits, shaper } = runtime;

  app.addHook('onRequest', async (req, reply) => {
    const socket = relaySocketOf(req.raw);
    if (socket === null) return;
    const { deviceId, id: certificateId } = socket.certificate;
    const closed = new Promise<void>((resolve) => {
      reply.raw.once('close', resolve);
    });
    const onClose = (run: () => void): void => {
      reply.raw.once('close', run);
    };
    logWhenDone(req, reply, socket);

    const route = req.routeOptions.url;
    // The tus server would run another method than the one checked here.
    const overridden = req.headers['x-http-method-override'] !== undefined;
    if (overridden || !relayAllowed(req.method, route)) {
      // Word for word what an unknown route answers.
      await reply.code(404).send(errorBody('not_found', 'route not found'));
      return;
    }

    const locked = runtime.tokenGuard.remaining(certificateId);
    if (locked > 0) {
      await refuse(reply, 429, 'too many failed attempts', locked);
      return;
    }
    if (route.startsWith(`${SIGNED_MEDIA_PREFIX}/`)) {
      // A signed link works only for the device it was made for.
      if ((req.query as { p?: unknown }).p !== deviceId) {
        await refuse(reply, 403, 'media link is invalid or expired');
        return;
      }
    }

    // In the path for assets, in the query for a work's files.
    const { variant } = { ...(req.query as object), ...(req.params as object) } as {
      variant?: unknown;
    };
    const traffic = trafficClassOf(req.method, route, variant);
    const [counter, max] =
      traffic === 'media' || route.startsWith(`${SIGNED_MEDIA_PREFIX}/`)
        ? [runtime.mediaRequests, limits.mediaRequestsPerMinute]
        : [runtime.requests, limits.requestsPerMinute];
    if (counter.hit(deviceId) > max) {
      await refuse(reply, 429, 'too many requests', 10_000);
      return;
    }

    if (RELAY_UPLOADS.has(`${req.method} ${route}`)) {
      const length = Number(req.headers['content-length'] ?? NaN);
      // Without a length (chunked) the limit could not be checked up front.
      if (!(length <= limits.uploadBytes)) {
        await refuse(reply, 413, `send at most ${String(limits.uploadBytes)} bytes at a time`);
        return;
      }
    }
    if (hasBody(req)) {
      socket.setTimeout(limits.idleMs);
      req.raw.once('end', () => socket.setTimeout(0));
    }

    if (route === EVENTS_PATH) {
      if (!runtime.eventStreams.tryTake(deviceId)) {
        await refuse(reply, 429, 'too many event streams', 5_000);
        return;
      }
      onClose(() => {
        runtime.eventStreams.release(deviceId);
      });
    } else if (traffic === 'interactive') {
      onClose(shaper.requestStarted());
    } else {
      if (!(await runtime.mediaStreams.take(deviceId, closed))) {
        reply.hijack();
        return;
      }
      onClose(() => {
        runtime.mediaStreams.release(deviceId);
      });
      socket.trafficClass = 'media';
    }
  });

  app.addHook('onResponse', async (req, reply) => {
    const socket = relaySocketOf(req.raw);
    if (socket !== null && reply.statusCode === 401) runtime.tokenFailed(socket.certificate);
    return Promise.resolve();
  });

  app.addHook('onSend', async (req, reply, payload) => {
    if (relaySocketOf(req.raw) === null) return payload;
    if (typeof payload !== 'string' || Buffer.byteLength(payload) < COMPRESS_FROM_BYTES) {
      return payload;
    }
    const accepts = req.headers['accept-encoding'] ?? '';
    if (
      !/\bgzip\b(?!\s*;\s*q=0(?:\.0*)?(?:\s*(?:,|$)))/i.test(accepts) ||
      reply.hasHeader('content-encoding') ||
      NEVER_COMPRESSED.has(req.routeOptions.url ?? '')
    ) {
      return payload;
    }
    const body = await gzipAsync(payload, { level: GZIP_LEVEL });
    reply
      .header('content-encoding', 'gzip')
      .header('vary', 'accept-encoding')
      .header('content-length', body.length);
    return body;
  });
}

/** Runs right after authentication: the token must belong to the certificate's device. */
export function registerRelayBinding(app: App, runtime: RelayRuntime): void {
  app.addHook('onRequest', async (req, reply) => {
    const socket = relaySocketOf(req.raw);
    if (socket === null || !needsToken(req)) return;
    const { deviceId, id } = socket.certificate;
    if (req.principal?.kind !== 'device' || req.principal.id !== deviceId) {
      // The same answer as a wrong token, so it counts as one.
      await reply
        .code(401)
        .header('www-authenticate', 'Bearer')
        .send(errorBody('unauthorized', 'missing or invalid bearer token'));
      return;
    }
    runtime.onPhoneUsed();
    if (!socket.tokenSeen) {
      socket.tokenSeen = true;
      runtime.certificates.markUsed(id);
    }
  });
}
