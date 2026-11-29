import type { PublishingOptions } from '../src/publishing/accounts.js';
import { MemoryPublishSecretStore } from '../src/publishing/secrets.js';
import { handle, resetTokenCache, type RelayEnv } from '@qiu-creator/wechat-relay';

/**
 * QC-137 fakes for tests and e2e: a Cloudflare API, workers.dev running the
 * real relay Worker code, and a 公眾號 API. Nothing reaches the network.
 *
 * ```ts
 * const fakes = createPublishingFakes();
 * fakes.install(); // the Worker calls 公眾號 with the global fetch
 * const s = await startTestServer({ publishing: fakes.options });
 * // scenarios: fakes.wx.fail.set('/cgi-bin/stable_token', [40164]),
 * // fakes.cf.tokens.set('weak', new Set()), fakes.cf.scripts.set(name, …),
 * // fakes.network('offline'), fakes.wx.gate = new Promise(…)
 * fakes.uninstall();
 * ```
 */

export const CF = 'https://cf.test/client/v4';
const bodyText = (init: RequestInit | undefined): string =>
  typeof init?.body === 'string' ? init.body : '';
export const WX = 'https://wechat.test';
export const APP_ID = 'wx0123456789abcdef';
export const APP_SECRET = 'app-secret-do-not-leak-0001';
export const CF_TOKEN = 'cf-token-do-not-leak-0001';

interface Script {
  plain: Record<string, string>;
  secrets: Record<string, string>;
  script: string;
  workersDev: boolean;
}

export class FakeCloudflare {
  accounts = [{ id: 'acc1', name: '秋割' }];
  subdomain: string | null = 'zq';
  /** token → permissions */
  tokens = new Map<string, Set<'read' | 'edit'>>([[CF_TOKEN, new Set(['read', 'edit'] as const)]]);
  scripts = new Map<string, Script>();
  calls: string[] = [];

  async handle(url: URL, init: RequestInit | undefined): Promise<Response> {
    const method = init?.method ?? 'GET';
    const auth = new Headers(init?.headers).get('authorization') ?? '';
    const perms = this.tokens.get(auth.replace(/^Bearer /, ''));
    const p = url.pathname.replace('/client/v4', '');
    this.calls.push(`${method} ${p}`);
    const ok = (result: unknown) => Response.json({ success: true, errors: [], result });
    const err = (status: number, code: number) =>
      Response.json({ success: false, errors: [{ code, message: 'x' }], result: null }, { status });
    if (perms === undefined) return err(401, 9109);
    if (p === '/accounts') return ok(this.accounts);
    const m =
      /^\/accounts\/([^/]+)\/workers\/(subdomain|scripts)(?:\/([^/]+)(?:\/(settings|secrets|subdomain))?)?$/.exec(
        p,
      );
    if (m === null) return err(404, 7003);
    const [, , area, name, sub] = m;
    if (area === 'subdomain')
      return this.subdomain === null ? err(404, 10007) : ok({ subdomain: this.subdomain });
    if (name === undefined)
      return perms.has('read')
        ? ok([...this.scripts.keys()].map((id) => ({ id })))
        : err(403, 10000);
    const script = this.scripts.get(name);
    if (method === 'GET' && sub === 'settings') {
      if (script === undefined) return err(404, 10007);
      return ok({
        bindings: [
          ...Object.entries(script.plain).map(([n, text]) => ({
            type: 'plain_text',
            name: n,
            text,
          })),
          ...Object.keys(script.secrets).map((n) => ({ type: 'secret_text', name: n })),
        ],
      });
    }
    if (!perms.has('edit')) return err(403, 10000);
    if (method === 'PUT' && sub === undefined) {
      const form = init?.body as FormData;
      const meta = JSON.parse(await (form.get('metadata') as Blob).text()) as {
        bindings: { type: string; name: string; text: string }[];
        keep_bindings?: string[];
      };
      const keep =
        meta.keep_bindings?.includes('secret_text') === true ? (script?.secrets ?? {}) : {};
      const plain: Record<string, string> = {};
      const secrets: Record<string, string> = { ...keep };
      for (const b of meta.bindings) (b.type === 'plain_text' ? plain : secrets)[b.name] = b.text;
      this.scripts.set(name, {
        plain,
        secrets,
        script: await (form.get('worker.js') as Blob).text(),
        workersDev: script?.workersDev ?? false,
      });
      return ok({ id: name });
    }
    if (script === undefined) return err(404, 10007);
    if (method === 'PUT' && sub === 'secrets') {
      const b = JSON.parse(bodyText(init)) as { name: string; text: string };
      script.secrets[b.name] = b.text;
      return ok({ name: b.name });
    }
    if (method === 'POST' && sub === 'subdomain') {
      script.workersDev = true;
      return ok({ enabled: true });
    }
    if (method === 'DELETE' && sub === undefined) {
      this.scripts.delete(name);
      return ok(null);
    }
    return err(404, 7003);
  }
}

export class FakeWechat {
  appSecret = APP_SECRET;
  /** path → errcode to answer once (or a function deciding each call). */
  fail = new Map<string, number[]>();
  uploads: { path: string; bytes: number; type: string }[] = [];
  drafts: { op: 'add' | 'update'; body: Record<string, unknown> }[] = [];
  gate: Promise<void> | null = null;
  n = 0;

  async handle(url: URL, init: RequestInit | undefined): Promise<Response> {
    const p = url.pathname;
    const once = this.fail.get(p)?.shift();
    if (once !== undefined)
      return Response.json({
        errcode: once,
        errmsg: `fake ${String(once)} invalid ip 203.0.113.24 ipv6 ::ffff:203.0.113.24`,
      });
    if (p === '/cgi-bin/stable_token') {
      const b = JSON.parse(bodyText(init)) as { appid: string; secret: string };
      if (b.secret !== this.appSecret)
        return Response.json({ errcode: 40125, errmsg: 'invalid appsecret' });
      return Response.json({ access_token: 'AT', expires_in: 7200 });
    }
    if (p === '/cgi-bin/media/uploadimg' || p === '/cgi-bin/material/add_material') {
      if (this.gate !== null) await this.gate;
      const file = (init?.body as FormData).get('media') as File;
      this.uploads.push({ path: p, bytes: file.size, type: file.type });
      this.n += 1;
      return p === '/cgi-bin/media/uploadimg'
        ? Response.json({ url: `http://mmbiz.qpic.cn/img/${String(this.n)}` })
        : Response.json({ media_id: `THUMB${String(this.n)}`, url: 'http://mmbiz.qpic.cn/t' });
    }
    if (p === '/cgi-bin/draft/add') {
      this.drafts.push({
        op: 'add',
        body: JSON.parse(bodyText(init)) as Record<string, unknown>,
      });
      return Response.json({ media_id: `DRAFT${String(this.drafts.length)}` });
    }
    if (p === '/cgi-bin/draft/update') {
      this.drafts.push({
        op: 'update',
        body: JSON.parse(bodyText(init)) as Record<string, unknown>,
      });
      return Response.json({ errcode: 0, errmsg: 'ok' });
    }
    return Response.json({ errcode: 404, errmsg: 'no api' });
  }
}

/** The relay this App would ship, as the fakes deploy it. */
export const FAKE_SHIPPED = {
  script: 'export default {}',
  version: '9.9.9+shipped00000',
  protocol: 1,
};

export interface PublishingFakes {
  cf: FakeCloudflare;
  wx: FakeWechat;
  secrets: MemoryPublishSecretStore;
  /** Fakes by host; anything else goes to the real fetch (the local test server). */
  fetch: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
  /** For `startTestServer({ publishing })`. */
  options: Partial<PublishingOptions>;
  /** Relay hosts refuse connections, or look offline; null: normal. */
  network(mode: 'refused' | 'offline' | null): void;
  /** Make the global fetch the router (the Worker reaches 公眾號 through it). */
  install(): void;
  uninstall(): void;
}

export function createPublishingFakes(): PublishingFakes {
  const cf = new FakeCloudflare();
  const wx = new FakeWechat();
  const secrets = new MemoryPublishSecretStore();
  let netDown: 'refused' | 'offline' | null = null;
  const realFetch = globalThis.fetch;
  resetTokenCache();
  const router = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const req = input instanceof Request ? input : null;
    // Narrow by typeof first: with the DOM types (the Mac app's tests and e2e) `instanceof` alone leaves string | Request.
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    );
    if (url.origin === 'https://cf.test') return cf.handle(url, init);
    if (url.origin === WX) return wx.handle(url, init);
    if (url.hostname.endsWith('.workers.dev')) {
      if (netDown !== null) {
        throw Object.assign(new TypeError('fetch failed'), {
          cause: { code: netDown === 'offline' ? 'ENOTFOUND' : 'ECONNREFUSED' },
        });
      }
      const name = url.hostname.split('.')[0] ?? '';
      const script = cf.scripts.get(name);
      if (script === undefined || !script.workersDev) {
        return new Response('<html>There is nothing here yet</html>', { status: 404 });
      }
      const request = req ?? new Request(url, init);
      if (url.pathname === '/v1/health') {
        // The deployed code's version is the one uploaded with it.
        return Response.json({
          app:
            script.plain['RELAY_APP'] === undefined ? 'someone-else' : 'qiu-creator-wechat-relay',
          version: script.plain['RELAY_VERSION'] ?? '',
          protocol: 1,
        });
      }
      const env: RelayEnv = { ...script.secrets, WX_API_BASE: WX };
      return handle(request, env);
    }
    return realFetch(input, init);
  };
  return {
    cf,
    wx,
    secrets,
    fetch: router,
    options: {
      secrets,
      fetch: router,
      cloudflareBase: CF,
      healthAttempts: 2,
      healthDelayMs: 1,
      shipped: FAKE_SHIPPED,
    },
    network: (mode) => {
      netDown = mode;
    },
    install: () => {
      globalThis.fetch = router;
    },
    uninstall: () => {
      globalThis.fetch = realFetch;
    },
  };
}
