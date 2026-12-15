import type { FastifyRequest } from 'fastify';

/**
 * The only routes that answer without a bearer token, by method and matched
 * route pattern (`HEAD` goes with `GET`). Everything else needs one, so a
 * new route is closed until it is listed here.
 */
export const PUBLIC_ROUTES: ReadonlySet<string> = new Set([
  'GET /health',
  // The interactive API reference: descriptions only, no user data.
  'GET /docs',
  'GET /docs/',
  'GET /docs/json',
  'GET /docs/yaml',
  'GET /docs/static/index.html',
  'GET /docs/static/swagger-initializer.js',
  'GET /docs/static/*',
  // Signed links carry their own proof; each handler checks the signature.
  'GET /media/v1/works/:id/files/*',
  'GET /media/v1/works/:id/thumbnail',
  'GET /media/v1/assets/:id/:variant',
  'GET /media/v1/image-candidates/:jobId/:index',
  // QC-230: exchanging a pairing code, rate-limited by DevicePairingService.
  'POST /api/v1/devices/pair',
]);

/**
 * Whether a request must show a token. Decided by the route it matched, never
 * by the text of its URL: the router decodes a path before matching, so one
 * route has many spellings.
 */
export function needsToken(req: FastifyRequest): boolean {
  const route = req.routeOptions.url;
  // No route, no handler: this only picks between 401 and 404 as the answer.
  if (route === undefined) return req.url.startsWith('/api/');
  return !PUBLIC_ROUTES.has(`${req.method === 'HEAD' ? 'GET' : req.method} ${route}`);
}
