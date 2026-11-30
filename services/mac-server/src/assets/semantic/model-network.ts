import { execFile } from 'node:child_process';
import { BlockList, isIP } from 'node:net';
import type * as Undici from 'undici';

/**
 * Where the semantic model comes from and how the service reaches it
 * (QC-150): a fixed list of hosts (no URL from a request or a setting), and
 * the proxy macOS is set to use (or `HTTPS_PROXY`). The proxy's address and
 * any credentials in it never leave this module: the status only says
 * whether a proxy is used and where the setting came from.
 */

/** Exact host, or `*.example.com` for its subdomains (not the domain itself). */
export function hostAllowed(host: string, allowed: readonly string[]): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  return allowed.some((rule) => {
    const r = rule.toLowerCase();
    return r.startsWith('*.') ? h.endsWith(r.slice(1)) && h.length > r.length - 1 : h === r;
  });
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

/** https on an allowed host; plain http only for loopback hosts on the list (tests). */
export function urlAllowed(url: string, allowed: readonly string[]): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.username !== '' || u.password !== '') return false;
  if (!hostAllowed(u.hostname, allowed)) return false;
  if (u.protocol === 'https:') return true;
  return u.protocol === 'http:' && LOOPBACK.has(u.hostname);
}

// ---- Proxy ----------------------------------------------------------------------

export interface ProxyStatus {
  /** `system`: macOS network settings; `environment`: `HTTPS_PROXY`. */
  mode: 'direct' | 'system' | 'environment';
  /** A system setting this service cannot follow (it then connects directly). */
  unsupported: 'pac' | 'socks' | null;
}

export interface ProxyDecision extends ProxyStatus {
  /** `http://host:port` (with credentials only if the environment had them); never shown. */
  url: string | null;
}

/** Decides, per target URL, whether to go through a proxy. */
export type ProxyResolver = (target: URL) => Promise<ProxyDecision>;

export const DIRECT: ProxyDecision = { mode: 'direct', unsupported: null, url: null };

/** The parts of `scutil --proxy` this service follows. */
export interface SystemProxySettings {
  httpsEnabled: boolean;
  httpsHost: string | null;
  httpsPort: number | null;
  pac: boolean;
  socks: boolean;
  exceptions: string[];
  excludeSimpleHostnames: boolean;
}

/** Parses `scutil --proxy` (a plist-like dictionary printout). */
export function parseScutilProxy(text: string): SystemProxySettings {
  const value = (key: string): string | null => {
    const m = new RegExp(`^\\s*${key}\\s*:\\s*(.+?)\\s*$`, 'm').exec(text);
    return m?.[1] ?? null;
  };
  const on = (key: string) => value(key) === '1';
  const exceptions: string[] = [];
  const list = /ExceptionsList\s*:\s*<array>\s*\{([\s\S]*?)\}/.exec(text);
  if (list?.[1] !== undefined) {
    for (const line of list[1].split('\n')) {
      const m = /^\s*\d+\s*:\s*(.+?)\s*$/.exec(line);
      if (m?.[1] !== undefined) exceptions.push(m[1]);
    }
  }
  const port = Number(value('HTTPSPort'));
  return {
    httpsEnabled: on('HTTPSEnable'),
    httpsHost: value('HTTPSProxy'),
    httpsPort: Number.isInteger(port) && port > 0 ? port : null,
    pac: on('ProxyAutoConfigEnable') || on('ProxyAutoDiscoveryEnable'),
    socks: on('SOCKSEnable'),
    exceptions,
    excludeSimpleHostnames: on('ExcludeSimpleHostnames'),
  };
}

/** Whether `host` is in a bypass list (`*.local`, `.example.com`, `localhost`, `10.0.0.0/8`). */
export function bypassed(host: string, rules: readonly string[]): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  const family = isIP(h);
  for (const raw of rules) {
    const rule = raw.trim().toLowerCase();
    if (rule === '') continue;
    if (rule === '*') return true;
    const cidr = /^([0-9a-f.:]+)\/(\d+)$/.exec(rule);
    if (cidr?.[1] !== undefined && cidr[2] !== undefined) {
      const ruleFamily = isIP(cidr[1]);
      if (family === 0 || ruleFamily !== family) continue;
      const list = new BlockList();
      const type = family === 4 ? 'ipv4' : 'ipv6';
      list.addSubnet(cidr[1], Number(cidr[2]), type);
      if (list.check(h, type)) return true;
      continue;
    }
    const suffix = rule.startsWith('*.') ? rule.slice(1) : rule.startsWith('.') ? rule : null;
    if (suffix !== null ? h.endsWith(suffix) : h === rule) return true;
  }
  return false;
}

/** Runs `scutil --proxy`; null when it is missing or fails (then: direct). */
export function readScutilProxy(): Promise<string | null> {
  return new Promise((resolve) => {
    execFile('/usr/sbin/scutil', ['--proxy'], { timeout: 2000 }, (err, stdout) => {
      resolve(err === null ? stdout : null);
    });
  });
}

/**
 * `HTTPS_PROXY` (or `https_proxy`) when set, honouring `NO_PROXY`; otherwise
 * the HTTPS proxy in the macOS network settings, honouring its bypass list.
 * PAC files and SOCKS-only settings are not followed (reported as
 * `unsupported`, connect directly). The system setting is read again after
 * `cacheMs`, so changing networks needs no restart.
 */
export function systemProxyResolver(
  options: {
    env?: NodeJS.ProcessEnv;
    scutil?: () => Promise<string | null>;
    cacheMs?: number;
  } = {},
): ProxyResolver {
  const env = options.env ?? process.env;
  const scutil = options.scutil ?? readScutilProxy;
  const cacheMs = options.cacheMs ?? 5000;
  let cached: { at: number; settings: SystemProxySettings | null } | undefined;
  return async (target) => {
    // Loopback (tests, a local mirror) never goes through a proxy.
    if (LOOPBACK.has(target.hostname)) return DIRECT;
    const fromEnv = env['HTTPS_PROXY'] ?? env['https_proxy'];
    if (fromEnv !== undefined && fromEnv.trim() !== '') {
      const noProxy = (env['NO_PROXY'] ?? env['no_proxy'] ?? '').split(',');
      if (bypassed(target.hostname, noProxy)) return DIRECT;
      const url = fromEnv.includes('://') ? fromEnv.trim() : `http://${fromEnv.trim()}`;
      return { mode: 'environment', unsupported: null, url };
    }
    if (cached === undefined || Date.now() - cached.at > cacheMs) {
      const text = await scutil();
      cached = { at: Date.now(), settings: text === null ? null : parseScutilProxy(text) };
    }
    const s = cached.settings;
    if (s === null) return DIRECT;
    if (!s.httpsEnabled || s.httpsHost === null || s.httpsPort === null) {
      const unsupported = s.pac ? 'pac' : s.socks ? 'socks' : null;
      return { mode: 'direct', unsupported, url: null };
    }
    if (s.excludeSimpleHostnames && !target.hostname.includes('.')) return DIRECT;
    if (bypassed(target.hostname, s.exceptions)) return DIRECT;
    const host = isIP(s.httpsHost) === 6 ? `[${s.httpsHost}]` : s.httpsHost;
    return { mode: 'system', unsupported: null, url: `http://${host}:${String(s.httpsPort)}` };
  };
}

/** Removes a proxy's address (and credentials) from an error message before it is shown or logged. */
export function scrubProxy(message: string, proxyUrl: string | null): string {
  if (proxyUrl === null) return message;
  let out = message.split(proxyUrl).join('<proxy>');
  try {
    const u = new URL(proxyUrl);
    for (const part of [u.host, u.hostname, u.username, u.password]) {
      if (part.length >= 3) out = out.split(part).join('<proxy>');
    }
  } catch {
    // Not a URL: only the literal value was removed.
  }
  return out;
}

const GLOBAL_DISPATCHER = Symbol.for('undici.globalDispatcher.1');
let undici: Promise<typeof Undici> | undefined;

/**
 * The undici package, loaded on first use. Loading it installs its own
 * global dispatcher, which Node's built-in fetch then uses for every request
 * in the service (it broke the Gemini video uploads in the tests). The
 * previous value is put back, so only the proxied model download uses this
 * undici; everything else keeps Node's own.
 */
export function loadUndici(): Promise<typeof Undici> {
  undici ??= (async () => {
    const had = Reflect.has(globalThis, GLOBAL_DISPATCHER);
    const previous: unknown = Reflect.get(globalThis, GLOBAL_DISPATCHER);
    const mod = await import('undici');
    if (had) Reflect.set(globalThis, GLOBAL_DISPATCHER, previous);
    else Reflect.deleteProperty(globalThis, GLOBAL_DISPATCHER);
    return mod;
  })();
  return undici;
}
