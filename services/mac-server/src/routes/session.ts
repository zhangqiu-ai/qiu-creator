import os from 'node:os';
import {
  ErrorResponseSchema,
  ListChangesQuerySchema,
  ListChangesResponseSchema,
  SessionResponseSchema,
  type ChangeEvent,
  type SessionNetwork,
} from '@qiu-creator/contracts';
import type { CliLocation } from '../agent-cli.js';
import { currentProjectLimit, type ProjectScope } from '../auth/project-scope.js';
import { requirePrincipal } from '../auth/token-service.js';
import type { ChangeFeed } from '../events/change-feed.js';
import type { App } from '../http/app-type.js';
import type { TextScriptService } from '../works/text-script-service.js';

const errors = { 401: ErrorResponseSchema, 403: ErrorResponseSchema };

export interface NetworkInterfaceLike {
  address: string;
  family: string | number;
  internal: boolean;
}

function isLoopbackHost(host: string): boolean {
  const clean = host
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  if (clean === 'localhost' || clean === '::1' || clean === '::ffff:127.0.0.1') return true;
  if (clean === '127.0.0.1' || clean.startsWith('127.')) return true;
  return false;
}

function isLinkLocalIpv4(ip: string): boolean {
  return ip.startsWith('169.254.');
}

/** Tailscale CGNAT range: 100.64.0.0/10 (100.64.0.0 – 100.127.255.255). */
function isTailscaleCgnatIpv4(ip: string): boolean {
  const parts = ip.split('.');
  if (parts.length !== 4) return false;
  const a = Number(parts[0]);
  const b = Number(parts[1]);
  return a === 100 && Number.isInteger(b) && b >= 64 && b <= 127;
}

function isWildcardHost(host: string): boolean {
  const clean = host
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  return clean === '0.0.0.0' || clean === '::' || clean === '';
}

function isValidIpv4(ip: string): boolean {
  const parts = ip.split('.');
  if (parts.length !== 4) return false;
  return parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) >= 0 && Number(p) <= 255);
}

/**
 * Compute candidate LAN URLs for `GET /api/v1/session` when the server is bound
 * to a non-loopback address. Filters out loopback, link-local (`169.254.x.x`),
 * and Tailscale CGNAT (`100.64.0.0/10`) addresses so Tailscale IPs are never
 * mistaken for local-network addresses.
 */
export function buildSessionNetwork(options: {
  boundHost: string;
  port: number;
  interfaces?: Record<string, readonly NetworkInterfaceLike[] | undefined>;
  hostname?: string;
}): SessionNetwork {
  const { boundHost, port } = options;
  const safePort = Number.isInteger(port) && port > 0 ? port : 0;
  const cleanHost = boundHost.trim().replace(/^\[|\]$/g, '');
  const unwrappedIpv4 = cleanHost.startsWith('::ffff:') ? cleanHost.slice(7) : cleanHost;

  if (
    safePort === 0 ||
    isLoopbackHost(cleanHost) ||
    isLinkLocalIpv4(unwrappedIpv4) ||
    isTailscaleCgnatIpv4(unwrappedIpv4)
  ) {
    return { lan_accessible: false, lan_urls: [], port: safePort };
  }

  const urls: string[] = [];
  const seen = new Set<string>();
  const addUrl = (url: string) => {
    if (!seen.has(url)) {
      seen.add(url);
      urls.push(url);
    }
  };

  if (isWildcardHost(cleanHost)) {
    const ifaces = options.interfaces ?? os.networkInterfaces();
    for (const entries of Object.values(ifaces)) {
      if (entries === undefined) continue;
      for (const entry of entries) {
        if (entry.internal) continue;
        const isIpv4 = entry.family === 'IPv4' || entry.family === 4;
        if (!isIpv4 || !isValidIpv4(entry.address)) continue;
        if (
          isLoopbackHost(entry.address) ||
          isLinkLocalIpv4(entry.address) ||
          isTailscaleCgnatIpv4(entry.address)
        ) {
          continue;
        }
        addUrl(`http://${entry.address}:${String(safePort)}`);
      }
    }
  } else if (isValidIpv4(unwrappedIpv4)) {
    addUrl(`http://${unwrappedIpv4}:${String(safePort)}`);
  } else {
    const formattedHost = cleanHost.includes(':') ? `[${cleanHost}]` : cleanHost;
    addUrl(`http://${formattedHost}:${String(safePort)}`);
  }

  const rawHostname = (options.hostname ?? os.hostname()).trim();
  if (
    rawHostname !== '' &&
    rawHostname.toLowerCase() !== 'localhost' &&
    !isValidIpv4(rawHostname)
  ) {
    const localHost = rawHostname.toLowerCase().endsWith('.local')
      ? rawHostname
      : `${rawHostname.replace(/\.+$/, '')}.local`;
    if (/^[a-z0-9.-]+$/i.test(localHost)) {
      addUrl(`http://${localHost}:${String(safePort)}`);
    }
  }

  return {
    lan_accessible: urls.length > 0,
    lan_urls: urls,
    port: safePort,
  };
}

/** Session and change-list reads for agents (QC-087, used by `creatorhub mcp`). */
/**
 * Whether the current request may see an event (QC-089): a token limited
 * to projects sees no events of works or projects outside them.
 */
export function eventVisibility(scope: ProjectScope): (event: ChangeEvent) => boolean {
  const limit = currentProjectLimit();
  if (limit === null) return () => true;
  return (event) =>
    event.entity === 'work'
      ? scope.allowsWork(event.entity_id, limit)
      : event.entity === 'project'
        ? limit.includes(event.entity_id)
        : true;
}

export function registerSessionRoutes(
  app: App,
  feed: ChangeFeed,
  scope: ProjectScope,
  cli: CliLocation | null,
  textScripts: TextScriptService,
): void {
  app.get(
    '/api/v1/session',
    {
      schema: {
        description:
          'The calling token: owner or agent, its name, scopes (`read`, `import`, `write`, `propose`), whether it may edit text directly (every token with `write`, QC-123), and the projects it is limited to. Any token may read its own session. The owner also gets `cli`: how to start the `creatorhub` CLI on this Mac (for the MCP config). `text_script` (QC-103): the script works are written in (global default and project overrides this token may see); text agents send is converted to it. `network`: optional LAN reachability hints for mobile clients.',
        response: { 200: SessionResponseSchema, ...errors },
      },
    },
    (req) => {
      const p = requirePrincipal(req.principal);
      const bound = app.server.address();
      const boundHost =
        bound !== null && typeof bound === 'object'
          ? bound.address
          : (req.socket.localAddress ?? '127.0.0.1');
      const boundPort =
        bound !== null && typeof bound === 'object' ? bound.port : (req.socket.localPort ?? 0);
      return {
        kind: p.kind,
        name: p.kind === 'owner' ? null : p.name,
        scopes: [...p.scopes],
        allow_direct_body_edit: p.kind === 'agent' && p.allowDirectBodyEdit,
        project_ids: p.kind === 'agent' && p.projectIds !== null ? [...p.projectIds] : null,
        // QC-094: a local path, so only the owner sees it.
        cli:
          p.kind === 'owner' && cli !== null
            ? {
                command: cli.command,
                args: [...cli.args],
                source: cli.source,
                server_url: `http://127.0.0.1:${String(req.socket.localPort)}`,
              }
            : null,
        text_script: textScripts.session(currentProjectLimit()),
        network: buildSessionNetwork({ boundHost, port: boundPort }),
      };
    },
  );

  app.get(
    '/api/v1/changes',
    {
      schema: {
        description:
          'Change events after `since` (a seq; default 0), oldest first, at most `limit` (1–500, default 100): the same log as `GET /api/v1/events`, as one JSON page. Continue with `next_since` while `has_more`.',
        querystring: ListChangesQuerySchema,
        response: { 200: ListChangesResponseSchema, ...errors },
      },
    },
    (req) => {
      const { since, limit } = req.query;
      const page = feed.since(since, limit + 1);
      const items = page.slice(0, limit);
      const visible = eventVisibility(scope);
      return {
        // QC-089: a token limited to projects sees only their works' events;
        // next_since still moves past the hidden ones.
        items: items.filter(visible),
        next_since: items.at(-1)?.seq ?? since,
        has_more: page.length > limit,
        latest_seq: feed.latestSeq(),
      };
    },
  );
}
