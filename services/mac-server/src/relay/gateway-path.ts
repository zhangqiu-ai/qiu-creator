/**
 * The gateway inside the phone app listens on the phone's own loopback address
 * and keeps other apps out with a random code in every path,
 * `/_g/<64 lowercase hex digits>/…`. It forwards requests as they are, so the
 * code arrives here.
 */
const GATEWAY_PREFIX = /^\/_g\/[0-9a-f]{64}(?=\/)/;

/** Not a route: answered like any unknown path. */
const UNKNOWN_PATH = '/';

/**
 * The path to route. The code proves nothing to this Mac and is dropped; the
 * certificate, token and route checks all come after. Anything but exactly one
 * well-formed prefix is an unknown path, and none of it is kept: the router
 * repeats paths it cannot decode in its answer.
 */
export function withoutGatewayPrefix(url: string | undefined): string {
  const prefix = GATEWAY_PREFIX.exec(url ?? '')?.[0];
  if (url === undefined || prefix === undefined) return UNKNOWN_PATH;
  const path = url.slice(prefix.length);
  return path.startsWith('/_g/') ? UNKNOWN_PATH : path;
}
