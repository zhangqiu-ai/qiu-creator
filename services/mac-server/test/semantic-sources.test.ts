import { createHash } from 'node:crypto';
import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import type { SemanticModelStatus } from '@qiu-creator/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import type { Embedder, SemanticModelManifest } from '../src/assets/semantic/embedder.js';
import {
  bypassed,
  hostAllowed,
  parseScutilProxy,
  scrubProxy,
  systemProxyResolver,
  urlAllowed,
  type ProxyResolver,
} from '../src/assets/semantic/model-network.js';
import { fixedPower } from '../src/power/power-source.js';
import { startTestServer, type TestServer } from './helpers.js';

/**
 * QC-150: the model comes from the mirror first and from Hugging Face when
 * the mirror fails, through the system proxy. Every source and proxy here is
 * a local fake server; nothing reaches the network.
 */

const servers: TestServer[] = [];
const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) await s.close();
  for (const c of closers.splice(0)) await c();
});

const FILES: Record<string, Buffer> = {
  'onnx/model.bin': Buffer.alloc(64 * 1024, 7),
  'tokenizer.json': Buffer.from('{"fake":true}'),
};
const BIG = 'onnx/model.bin';

interface Behaviour {
  mode: 'ok' | 'status' | 'html' | 'long' | 'corrupt' | 'hang' | 'drop' | 'redirect';
  status?: number;
  /** `redirect`: the base URL the files are sent on to. */
  to?: string;
}

function listen(server: http.Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve((server.address() as AddressInfo).port);
    });
  });
}

function closing(server: http.Server): () => Promise<void> {
  return () =>
    new Promise<void>((resolve) => {
      server.closeAllConnections();
      server.close(() => {
        resolve();
      });
    });
}

/** One fake source: serves the files under `/m/`, misbehaving as `behaviour.mode` says. */
async function source(behaviour: Behaviour) {
  const requests: { file: string; range: string | undefined }[] = [];
  const server = http.createServer((req, res) => {
    const name = (req.url ?? '').replace(/^\/m\//, '');
    const body = FILES[name];
    requests.push({ file: name, range: req.headers.range });
    if (body === undefined) {
      res.writeHead(404).end();
      return;
    }
    switch (behaviour.mode) {
      case 'status':
        res.writeHead(behaviour.status ?? 503).end('busy');
        return;
      case 'html':
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<h1>blocked</h1>');
        return;
      case 'hang':
        return;
      case 'redirect':
        res.writeHead(302, { location: `${behaviour.to ?? ''}/${name}` }).end();
        return;
      default:
        break;
    }
    const served =
      behaviour.mode === 'corrupt'
        ? Buffer.alloc(body.length, 1)
        : behaviour.mode === 'long'
          ? Buffer.concat([body, Buffer.alloc(16)])
          : body;
    const m = /bytes=(\d+)-/.exec(req.headers.range ?? '');
    const from = m === null ? 0 : Number(m[1]);
    res.writeHead(m === null ? 200 : 206, {
      'content-type': 'application/octet-stream',
      'content-length': String(served.length - from),
      ...(m === null
        ? {}
        : {
            'content-range': `bytes ${String(from)}-${String(served.length - 1)}/${String(served.length)}`,
          }),
    });
    const rest = served.subarray(from);
    if (behaviour.mode === 'drop' && name === BIG) {
      // The connection drops part way through, every time.
      res.write(rest.subarray(0, 8192));
      setTimeout(() => res.destroy(), 20);
      return;
    }
    res.end(rest);
  });
  const port = await listen(server);
  closers.push(closing(server));
  return { url: `http://127.0.0.1:${String(port)}/m`, port, requests, behaviour };
}

/** A port nothing listens on. */
async function closedPort(): Promise<number> {
  const server = http.createServer();
  const port = await listen(server);
  await closing(server)();
  return port;
}

/** A forwarding proxy (CONNECT tunnels and absolute-form requests); records what it carried. */
async function proxyServer() {
  const seen: string[] = [];
  const server = http.createServer((req, res) => {
    seen.push(req.url ?? '');
    const target = new URL(req.url ?? '');
    const upstream = http.request(target, { method: req.method, headers: req.headers }, (up) => {
      res.writeHead(up.statusCode ?? 502, up.headers);
      up.pipe(res);
    });
    upstream.on('error', () => res.destroy());
    req.pipe(upstream);
  });
  server.on('connect', (req: http.IncomingMessage, socket: net.Socket, head: Buffer) => {
    seen.push(`CONNECT ${req.url ?? ''}`);
    const [host, port] = (req.url ?? '').split(':');
    const upstream = net.connect(Number(port), host ?? '127.0.0.1', () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
    upstream.on('error', () => socket.destroy());
    socket.on('error', () => upstream.destroy());
  });
  const port = await listen(server);
  closers.push(closing(server));
  return { url: `http://127.0.0.1:${String(port)}`, port, seen };
}

function manifest(sources: { id: 'mirror' | 'official'; url: string }[]): SemanticModelManifest {
  return {
    id: `fake-sources-${String(Math.random()).slice(2, 10)}`,
    name: 'Fake model',
    sources: sources.map((src) => ({
      id: src.id,
      name: src.id === 'mirror' ? 'Fake mirror' : 'Fake official',
      baseUrl: src.url,
    })),
    allowedHosts: ['127.0.0.1'],
    license: 'MIT',
    licenseUrl: 'https://example.invalid/license',
    dim: 4,
    runtime: 'fake',
    files: Object.entries(FILES).map(([name, b]) => ({
      name,
      bytes: b.length,
      sha256: createHash('sha256').update(b).digest('hex'),
    })),
    textThreshold: 0.5,
  };
}

const embedder = (modelId: string): Embedder => ({
  modelId,
  dim: 4,
  embedImage: () => Promise.resolve(new Float32Array([1, 0, 0, 0])),
  embedText: () => Promise.resolve(new Float32Array([1, 0, 0, 0])),
  close: () => Promise.resolve(),
});

async function start(
  m: SemanticModelManifest,
  extra: { proxy?: ProxyResolver; retryDelaysMs?: number[]; responseMs?: number } = {},
) {
  const s = await startTestServer({
    semantic: {
      manifest: m,
      factory: (_dir, mm) => Promise.resolve(embedder(mm.id)),
      power: fixedPower('ac'),
      pollMs: 20,
      retryDelaysMs: extra.retryDelaysMs ?? [],
      timeouts: { responseMs: extra.responseMs ?? 5000, idleMs: 5000 },
      ...(extra.proxy === undefined ? {} : { proxy: extra.proxy }),
    },
  });
  servers.push(s);
  return s;
}

async function settle(s: TestServer): Promise<SemanticModelStatus> {
  await s.client.assets.semanticModel.download();
  for (let i = 0; i < 500; i += 1) {
    const st = await s.client.assets.semanticModel.status();
    if (st.state === 'ready' || st.state === 'failed') return st;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('the download did not finish');
}

/** Both sources: a misbehaving mirror and a good official source. */
async function mirrorThenOfficial(behaviour: Behaviour, extra: Parameters<typeof start>[1] = {}) {
  const mirror = await source(behaviour);
  const official = await source({ mode: 'ok' });
  const m = manifest([
    { id: 'mirror', url: mirror.url },
    { id: 'official', url: official.url },
  ]);
  const s = await start(m, extra);
  return { s, mirror, official, m };
}

describe('model sources: the mirror first, Hugging Face when it fails (QC-150)', () => {
  it('uses the mirror when it works, and lists both sources for the consent sheet', async () => {
    const { s, mirror, official } = await mirrorThenOfficial({ mode: 'ok' });
    const before = await s.client.assets.semanticModel.status();
    expect(before.model.sources.map((src) => [src.id, src.url])).toEqual([
      ['mirror', mirror.url],
      ['official', official.url],
    ]);
    expect(before.model.source_url).toBe(mirror.url);
    expect(before.network).toEqual({
      proxy: { mode: 'direct', unsupported: null },
      source: null,
      attempts: [],
    });
    const done = await settle(s);
    expect(done).toMatchObject({ state: 'ready', network: { source: 'mirror', attempts: [] } });
    expect(official.requests).toEqual([]);
  });

  it.each([
    ['a server error', { mode: 'status', status: 503 }, 'http_status', 'HTTP 503'],
    ['a web page instead of the file', { mode: 'html' }, 'bad_content_type', 'text/html'],
    ['the wrong size', { mode: 'long' }, 'size_mismatch', 'Content-Length'],
  ] as const)('moves to Hugging Face on %s', async (_name, behaviour, code, message) => {
    const { s, mirror, official } = await mirrorThenOfficial(behaviour);
    const done = await settle(s);
    expect(done.state).toBe('ready');
    expect(done.network.source).toBe('official');
    expect(done.network.attempts).toHaveLength(1);
    expect(done.network.attempts[0]).toMatchObject({ source: 'mirror', file: BIG, code });
    expect(done.network.attempts[0]?.message).toContain(message);
    // The mirror was asked once; the rest came from Hugging Face, from the start.
    expect(mirror.requests).toHaveLength(1);
    expect(official.requests.map((r) => [r.file, r.range])).toEqual([
      [BIG, undefined],
      ['tokenizer.json', undefined],
    ]);
  });

  it('moves to Hugging Face when the mirror cannot be reached', async () => {
    const port = await closedPort();
    const official = await source({ mode: 'ok' });
    const s = await start(
      manifest([
        { id: 'mirror', url: `http://127.0.0.1:${String(port)}/m` },
        { id: 'official', url: official.url },
      ]),
    );
    const done = await settle(s);
    expect(done).toMatchObject({ state: 'ready', network: { source: 'official' } });
    expect(done.network.attempts.map((a) => [a.source, a.code])).toEqual([
      ['mirror', 'unreachable'],
    ]);
  });

  it('moves to Hugging Face when the mirror does not answer in time', async () => {
    const { s } = await mirrorThenOfficial({ mode: 'hang' }, { responseMs: 150 });
    const done = await settle(s);
    expect(done).toMatchObject({ state: 'ready', network: { source: 'official' } });
    expect(done.network.attempts.map((a) => [a.source, a.code])).toEqual([['mirror', 'timeout']]);
  });

  it('resumes on Hugging Face from where the mirror dropped, and the sha256 decides', async () => {
    const { s, official } = await mirrorThenOfficial({ mode: 'drop' });
    const done = await settle(s);
    expect(done).toMatchObject({ state: 'ready', error: null });
    expect(done.network.attempts.map((a) => [a.source, a.code])).toEqual([
      ['mirror', 'interrupted'],
    ]);
    expect(official.requests.map((r) => [r.file, r.range])).toEqual([
      [BIG, 'bytes=8192-'],
      ['tokenizer.json', undefined],
    ]);
  });

  it('fetches files whose sha256 is wrong again from Hugging Face, from the start', async () => {
    const { s, mirror, official } = await mirrorThenOfficial({ mode: 'corrupt' });
    const done = await settle(s);
    expect(done).toMatchObject({ state: 'ready', error: null, network: { source: 'official' } });
    expect(done.network.attempts.map((a) => [a.source, a.file, a.code]).sort()).toEqual([
      ['mirror', BIG, 'checksum_mismatch'],
      ['mirror', 'tokenizer.json', 'checksum_mismatch'],
    ]);
    expect(mirror.requests).toHaveLength(2);
    expect(official.requests.map((r) => [r.file, r.range]).sort()).toEqual([
      [BIG, undefined],
      ['tokenizer.json', undefined],
    ]);
  });

  it('follows redirects on the allowed hosts only', async () => {
    // Allowed: the mirror sends the files on to its storage host (here also 127.0.0.1).
    const storage = await source({ mode: 'ok' });
    const ok = await mirrorThenOfficial({ mode: 'redirect', to: storage.url });
    expect(await settle(ok.s)).toMatchObject({ state: 'ready', network: { source: 'mirror' } });
    expect(storage.requests.map((r) => r.file).sort()).toEqual([BIG, 'tokenizer.json']);
    expect(ok.official.requests).toEqual([]);
    // Not allowed: `localhost` is not on the list, so Hugging Face is used instead.
    const elsewhere = await source({ mode: 'ok' });
    const away = await mirrorThenOfficial({
      mode: 'redirect',
      to: `http://localhost:${String(elsewhere.port)}/m`,
    });
    const done = await settle(away.s);
    expect(done).toMatchObject({ state: 'ready', network: { source: 'official' } });
    expect(done.network.attempts[0]).toMatchObject({ source: 'mirror', code: 'redirect_rejected' });
    expect(done.network.attempts[0]?.message).toContain('localhost');
    expect(elsewhere.requests).toEqual([]);
  });

  it('when both sources fail, says what each one answered', async () => {
    const mirror = await source({ mode: 'status', status: 503 });
    const official = await source({ mode: 'status', status: 500 });
    const s = await start(
      manifest([
        { id: 'mirror', url: mirror.url },
        { id: 'official', url: official.url },
      ]),
    );
    const done = await settle(s);
    expect(done.state).toBe('failed');
    expect(done.error?.code).toBe('download_failed');
    expect(done.error?.message).toContain('Fake mirror: http_status');
    expect(done.error?.message).toContain('HTTP 503');
    expect(done.error?.message).toContain('Fake official: http_status');
    expect(done.error?.message).toContain('HTTP 500');
    expect(done.network.attempts.map((a) => [a.source, a.code])).toEqual([
      ['mirror', 'http_status'],
      ['official', 'http_status'],
    ]);
    // A new download starts over with the mirror and a clean list.
    mirror.behaviour.mode = 'ok';
    const again = await settle(s);
    expect(again).toMatchObject({ state: 'ready', network: { source: 'mirror', attempts: [] } });
  });
});

describe('model download through a proxy (QC-150)', () => {
  it('goes through the system proxy and never shows its address', async () => {
    // Loading undici for the proxy must not replace the dispatcher behind Node's
    // own fetch (the rest of the service, e.g. Gemini video uploads, uses it).
    const key = Symbol.for('undici.globalDispatcher.1');
    const dispatcherBefore: unknown = Reflect.get(globalThis, key);
    const proxy = await proxyServer();
    const mirror = await source({ mode: 'ok' });
    const resolver: ProxyResolver = () =>
      Promise.resolve({ mode: 'system', unsupported: null, url: proxy.url });
    const s = await start(manifest([{ id: 'mirror', url: mirror.url }]), { proxy: resolver });
    const before = await s.client.assets.semanticModel.status();
    expect(before.network.proxy).toEqual({ mode: 'system', unsupported: null });
    const done = await settle(s);
    expect(done.state).toBe('ready');
    expect(proxy.seen.length).toBeGreaterThanOrEqual(1);
    expect(mirror.requests.map((r) => r.file).sort()).toEqual([BIG, 'tokenizer.json']);
    expect(JSON.stringify(done)).not.toContain(String(proxy.port));
    expect(Reflect.get(globalThis, key)).toBe(dispatcherBefore);
  });

  it('a proxy that cannot be reached fails both sources without showing its address', async () => {
    const port = await closedPort();
    const secret = 'pr0xy-secret';
    const resolver: ProxyResolver = () =>
      Promise.resolve({
        mode: 'environment',
        unsupported: null,
        url: `http://someone:${secret}@127.0.0.1:${String(port)}`,
      });
    const mirror = await source({ mode: 'ok' });
    const official = await source({ mode: 'ok' });
    const s = await start(
      manifest([
        { id: 'mirror', url: mirror.url },
        { id: 'official', url: official.url },
      ]),
      { proxy: resolver },
    );
    const done = await settle(s);
    expect(done).toMatchObject({ state: 'failed', error: { code: 'download_failed' } });
    expect(done.network.proxy.mode).toBe('environment');
    expect(done.network.attempts.map((a) => a.source)).toEqual(['mirror', 'official']);
    const text = JSON.stringify(done);
    expect(text).not.toContain(secret);
    expect(text).not.toContain(String(port));
    expect(mirror.requests).toEqual([]);
  });
});

describe('model network rules (QC-150)', () => {
  it('allows only the listed hosts, over https (http only on loopback)', () => {
    const hosts = ['hf-mirror.com', '*.hf.co'];
    expect(hostAllowed('hf-mirror.com', hosts)).toBe(true);
    expect(hostAllowed('HF-MIRROR.COM.', hosts)).toBe(true);
    expect(hostAllowed('cas-bridge.xethub.hf.co', hosts)).toBe(true);
    expect(hostAllowed('hf.co', hosts)).toBe(false);
    expect(hostAllowed('evilhf.co', hosts)).toBe(false);
    expect(hostAllowed('hf-mirror.com.evil.test', hosts)).toBe(false);
    expect(urlAllowed('https://hf-mirror.com/x', hosts)).toBe(true);
    expect(urlAllowed('http://hf-mirror.com/x', hosts)).toBe(false);
    expect(urlAllowed('https://user:pw@hf-mirror.com/x', hosts)).toBe(false);
    expect(urlAllowed('http://127.0.0.1:9/x', ['127.0.0.1'])).toBe(true);
    expect(urlAllowed('http://127.0.0.1:9/x', hosts)).toBe(false);
    expect(urlAllowed('not a url', hosts)).toBe(false);
  });

  const SCUTIL = `<dictionary> {
  ExceptionsList : <array> {
    0 : 127.0.0.0/8
    1 : *.local
    2 : localhost
    3 : .corp.test
  }
  ExcludeSimpleHostnames : 1
  HTTPEnable : 1
  HTTPPort : 7890
  HTTPProxy : 10.1.2.3
  HTTPSEnable : 1
  HTTPSPort : 7891
  HTTPSProxy : 10.1.2.3
  ProxyAutoConfigEnable : 0
  SOCKSEnable : 0
}`;

  it('reads scutil --proxy', () => {
    expect(parseScutilProxy(SCUTIL)).toEqual({
      httpsEnabled: true,
      httpsHost: '10.1.2.3',
      httpsPort: 7891,
      pac: false,
      socks: false,
      exceptions: ['127.0.0.0/8', '*.local', 'localhost', '.corp.test'],
      excludeSimpleHostnames: true,
    });
    expect(bypassed('printer.local', ['*.local'])).toBe(true);
    expect(bypassed('a.corp.test', ['.corp.test'])).toBe(true);
    expect(bypassed('127.4.5.6', ['127.0.0.0/8'])).toBe(true);
    expect(bypassed('hf-mirror.com', ['127.0.0.0/8', '*.local', 'localhost'])).toBe(false);
  });

  it('follows the system proxy, HTTPS_PROXY first, and its bypass list', async () => {
    const target = new URL('https://hf-mirror.com/x');
    let calls = 0;
    const scutil = () => {
      calls += 1;
      return Promise.resolve(SCUTIL);
    };
    const system = systemProxyResolver({ env: {}, scutil });
    expect(await system(target)).toEqual({
      mode: 'system',
      unsupported: null,
      url: 'http://10.1.2.3:7891',
    });
    expect((await system(new URL('https://nas.local/x'))).mode).toBe('direct');
    expect((await system(new URL('https://intranet/x'))).mode).toBe('direct');
    // Loopback never goes through a proxy (and does not read the setting).
    expect((await system(new URL('http://127.0.0.1:9/x'))).mode).toBe('direct');
    // Read once within the cache window.
    expect(calls).toBe(1);

    const env = systemProxyResolver({ env: { HTTPS_PROXY: '10.9.9.9:3128' }, scutil });
    expect(await env(target)).toEqual({
      mode: 'environment',
      unsupported: null,
      url: 'http://10.9.9.9:3128',
    });
    const noProxy = systemProxyResolver({
      env: { HTTPS_PROXY: 'http://10.9.9.9:3128', NO_PROXY: 'hf-mirror.com' },
      scutil,
    });
    expect((await noProxy(target)).mode).toBe('direct');
  });

  it('reports PAC and SOCKS-only settings as unsupported and connects directly', async () => {
    const target = new URL('https://hf-mirror.com/x');
    const pac = systemProxyResolver({
      env: {},
      scutil: () => Promise.resolve('<dictionary> {\n  ProxyAutoConfigEnable : 1\n}'),
    });
    expect(await pac(target)).toEqual({ mode: 'direct', unsupported: 'pac', url: null });
    const socks = systemProxyResolver({
      env: {},
      scutil: () =>
        Promise.resolve('<dictionary> {\n  SOCKSEnable : 1\n  SOCKSProxy : 10.0.0.1\n}'),
    });
    expect(await socks(target)).toEqual({ mode: 'direct', unsupported: 'socks', url: null });
    const none = systemProxyResolver({ env: {}, scutil: () => Promise.resolve(null) });
    expect(await none(target)).toEqual({ mode: 'direct', unsupported: null, url: null });
  });

  it('removes the proxy address and credentials from messages', () => {
    const url = 'http://someone:pr0xy-secret@10.1.2.3:7891';
    expect(
      scrubProxy(
        'connect ECONNREFUSED 10.1.2.3:7891 via http://someone:pr0xy-secret@10.1.2.3:7891',
        url,
      ),
    ).toBe('connect ECONNREFUSED <proxy> via <proxy>');
    expect(scrubProxy('HTTP 503', null)).toBe('HTTP 503');
  });
});
