/**
 * The whole way from the phone to the Mac: the phone app's Swift gateway, frps, frpc, the relay
 * listener and the API, all real and all on loopback. Needs `pnpm build:frpc` and Xcode's tools.
 */
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ApiError, createClient, type FetchLike } from '@qiu-creator/api-client';
import { AI_NOTICE_VERSION, type ChangeEvent } from '@qiu-creator/contracts';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { fixedPower } from '../src/power/power-source.js';
import { FakeAiServer, ok } from './fake-ai.js';
import { mp4Bytes } from './fixtures.js';
import { startTestServer, TEST_TOKEN, type TestServer } from './helpers.js';
import { freePort, Frps, hasFrp, tunnelCertificates, tunnelImport } from './support/frp.js';
import { buildGateway, PhoneGateway } from './support/phone-gateway.js';
import { enroll, pairDevice, refused, relayPort, until, type Phone } from './support/relay.js';

/** Both the gateway and the Mac's own check look this name up; it always means this Mac. */
const HOST = 'relay.localhost';
const FRPC = fileURLToPath(new URL('../native/frpc/.build/frpc', import.meta.url));

const lookup: net.LookupFunction = (_host, options, callback) => {
  if (options.all === true) callback(null, [{ address: '127.0.0.1', family: 4 }]);
  else callback(null, '127.0.0.1', 4);
};

const sha = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');
const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Process ids of the frpc a service started from this directory. */
function frpcPids(runDir: string): number[] {
  return execFileSync('/bin/ps', ['-axo', 'pid=,command='], { encoding: 'utf8' })
    .split('\n')
    .filter((line) => line.includes(`${FRPC} -c ${runDir}`))
    .map((line) => Number.parseInt(line, 10));
}

function accepts(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect(port, '127.0.0.1');
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => {
      resolve(false);
    });
  });
}

describe.skipIf(!hasFrp || process.platform !== 'darwin')('from the phone to the Mac', () => {
  let root = '';
  let cli = '';
  const cleanups: (() => void | Promise<void>)[] = [];

  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'qc-relay-phone-'));
    cli = buildGateway(root);
  }, 120_000);
  afterEach(async () => {
    for (const f of cleanups.splice(0).reverse()) await f();
  });
  afterAll(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  /** A Mac reachable through a relay, with the product's own limits. */
  async function away(ai?: FakeAiServer) {
    const dir = fs.mkdtempSync(path.join(root, 'chain-'));
    const ports = { control: await freePort(), public: await freePort() };
    const certificates = await tunnelCertificates();
    const frps = new Frps(dir, ports, certificates);
    cleanups.push(() => frps.stop());
    await frps.start();
    const runDir = path.join(dir, 'run');
    const s = await startTestServer({
      ...(ai === undefined
        ? {}
        : { ai: { start: true, baseUrls: ai.baseUrls(), retryBaseMs: 10, pollMs: 10 } }),
      relay: { port: 0, tunnel: { binary: FRPC, runDir, lookup, power: fixedPower('ac') } },
    });
    cleanups.push(() => s.close());
    const imported = await s.app.inject({
      method: 'PUT',
      url: '/api/v1/relay/tunnel',
      headers: { authorization: `Bearer ${TEST_TOKEN}` },
      remoteAddress: '127.0.0.1',
      payload: {
        ...(await tunnelImport(ports, certificates)),
        relay: { host: HOST, port: ports.public },
      },
    });
    expect(imported.statusCode).toBe(200);
    await s.client.relay.update({ enabled: true });
    await until(() => s.relay.status().tunnel === 'connected', 10_000);
    return { s, frps, runDir, port: ports.public };
  }

  /** The app on an enrolled phone. */
  async function enrolled(s: TestServer, port: number, name?: string) {
    const phone = await enroll(s, await pairDevice(s, name));
    const gateway = await gatewayFor(phone, port);
    return { phone, gateway, app: appOn(gateway, phone.token) };
  }
  async function gatewayFor(identity: Phone, port: number): Promise<PhoneGateway> {
    const gateway = await PhoneGateway.start(cli, identity, { host: HOST, port });
    cleanups.push(() => gateway.kill());
    return gateway;
  }
  const appOn = (gateway: PhoneGateway, token: string, fetch?: FetchLike) =>
    createClient({ baseUrl: gateway.url, token, ...(fetch === undefined ? {} : { fetch }) });

  /** Why the gateway cannot use the Mac, asked on a connection of its own. */
  const failure = (gateway: PhoneGateway): Promise<[number | undefined, unknown]> =>
    new Promise((resolve, reject) => {
      http
        .get(`${gateway.url}/health`, { agent: false }, (res) => {
          res.resume();
          resolve([res.statusCode, res.headers['x-relay-failure']]);
        })
        .once('error', reject);
    });

  /** Milliseconds until the phone gets an answer from the API again. */
  async function answersAgain(app: ReturnType<typeof appOn>): Promise<number> {
    const started = performance.now();
    for (;;) {
      try {
        await app.works.list();
        return Math.round(performance.now() - started);
      } catch {
        if (performance.now() - started > 40_000) throw new Error('the phone never got back');
        await pause(100);
      }
    }
  }

  /** Follows live events until aborted or cut, like the app does. */
  function follow(app: ReturnType<typeof appOn>, lastEventId?: number) {
    const events: ChangeEvent[] = [];
    const stop = new AbortController();
    cleanups.push(() => {
      stop.abort();
    });
    const ended = app.events
      .subscribe((event) => events.push(event), {
        signal: stop.signal,
        ...(lastEventId === undefined ? {} : { lastEventId }),
      })
      .catch(() => undefined);
    return { events, ended };
  }

  describe('using the Mac', () => {
    it('enrolls with a one-time code, then reads, writes, hits a conflict and gets live events', async () => {
      const { s, port } = await away();
      const { app, phone } = await enrolled(s, port);
      expect(await app.session()).toMatchObject({ kind: 'device', name: 'Phone' });
      expect((await s.client.relay.listCertificates()).items).toMatchObject([
        { id: phone.certificateId, status: 'active' },
      ]);

      const first = await app.works.create({ title: '外出', markdown: '# 外出\n' });
      const live = follow(app);
      await until(() => s.relay.status().connections > 0);
      expect((await app.works.list()).items.map((w) => w.id)).toEqual([first.id]);
      const opened = await app.works.get(first.id);
      expect(opened.markdown).toBe('# 外出\n');

      const saved = await app.works.patch(first.id, {
        markdown: '# 外出\n\n在路上。\n',
        base_revision: opened.current_revision_id,
      });
      expect(saved.current_revision_id).not.toBe(opened.current_revision_id);
      expect((await s.client.works.get(first.id)).markdown).toBe('# 外出\n\n在路上。\n');

      const stale = await app.works
        .patch(first.id, { markdown: 'stale', base_revision: opened.current_revision_id })
        .catch((err: unknown) => err);
      expect(stale).toBeInstanceOf(ApiError);
      expect(stale).toMatchObject({ status: 409, currentRevision: saved.current_revision_id });
      expect((await app.works.get(first.id)).markdown).toBe('# 外出\n\n在路上。\n');

      const onMac = await s.client.works.create({ title: '在 Mac 上寫的', markdown: '' });
      await until(() => live.events.some((e) => e.entity_id === onMac.id));
    });

    it('sends 頁間 a message and gets the work it wrote', async () => {
      const ai = new FakeAiServer();
      await ai.start();
      cleanups.push(() => ai.stop());
      const { s, port } = await away(ai);
      await s.client.ai.setKey('openai', 'fake-key');
      await s.client.ai.consent('openai', AI_NOTICE_VERSION);
      ai.script(
        'openai',
        ok(
          'openai',
          JSON.stringify({
            action: 'draft',
            title: '河流',
            markdown: '河水向東。',
            reply: '',
            prepare: false,
            watch: false,
            platforms: [],
          }),
        ),
      );
      const { app } = await enrolled(s, port);
      const sent = await app.bot.send({
        text: '起草一篇關於河流的文章',
        idempotency_key: randomUUID(),
        provider: 'openai',
      });
      let status = '';
      for (let n = 0; n < 50 && status !== 'succeeded'; n += 1) {
        await pause(100);
        status = (await app.bot.list()).items.find((t) => t.id === sent.id)?.status ?? '';
      }
      expect(status).toBe('succeeded');
      expect((await app.works.list()).items.map((w) => w.title)).toEqual(['河流']);
    });
  });

  describe('media', () => {
    /** Does not compress, so its size is known to be worth moving in pieces. */
    const photo = (): Promise<Buffer> =>
      sharp(randomBytes(2000 * 100 * 3), { raw: { width: 2000, height: 100, channels: 3 } })
        .png()
        .toBuffer();

    it('opens small, preview and original, and continues a download that broke off', async () => {
      const { s, port } = await away();
      const { app } = await enrolled(s, port);
      const original = await photo();
      const { asset } = await s.client.assets.uploadDirect({ data: original, filename: 'a.png' });

      const urlOf = async (variant: 'small' | 'preview' | 'stream'): Promise<string> => {
        const { items } = await app.media.signedAssetUrls({ asset_ids: [asset.id], variant });
        return app.media.absoluteUrl(items[0]?.url ?? '');
      };
      for (const [variant, edge] of [
        ['small', 400],
        ['preview', 1600],
      ] as const) {
        // Signed: the app's image views send no token.
        const res = await fetch(await urlOf(variant));
        expect([variant, res.status]).toEqual([variant, 200]);
        const { width } = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
        expect([variant, width]).toEqual([variant, edge]);
      }

      const url = await urlOf('stream');
      const cut = new AbortController();
      const res = await fetch(url, { signal: cut.signal });
      expect(Number(res.headers.get('content-length'))).toBe(original.length);
      const parts: Buffer[] = [];
      const reader = res.body?.getReader();
      while (Buffer.concat(parts).length < 100_000) {
        const chunk: unknown = (await reader?.read())?.value;
        if (chunk instanceof Uint8Array) parts.push(Buffer.from(chunk));
      }
      cut.abort();
      const at = Buffer.concat(parts).length;
      expect(at).toBeLessThan(original.length);
      const rest = await fetch(url, { headers: { range: `bytes=${String(at)}-` } });
      expect(rest.status).toBe(206);
      expect(rest.headers.get('content-range')).toBe(
        `bytes ${String(at)}-${String(original.length - 1)}/${String(original.length)}`,
      );
      parts.push(Buffer.from(await rest.arrayBuffer()));
      expect(sha(Buffer.concat(parts))).toBe(sha(original));
    }, 30_000);

    it('plays a video the way a player reads it: a probe, the end, then jumps', async () => {
      const { s, port } = await away();
      const { app } = await enrolled(s, port);
      const video = mp4Bytes(3 * 1024 * 1024);
      const { asset } = await s.client.assets.uploadDirect({ data: video, filename: 'v.mp4' });
      const { items } = await app.media.signedAssetUrls({
        asset_ids: [asset.id],
        variant: 'stream',
      });
      const url = app.media.absoluteUrl(items[0]?.url ?? '');
      const size = video.length;

      // Playing from the start, dropped when the user jumps ahead.
      for (let n = 0; n < 4; n += 1) {
        const jump = new AbortController();
        const playing = await fetch(url, { headers: { range: 'bytes=0-' }, signal: jump.signal });
        expect(playing.status).toBe(206);
        await playing.body?.getReader().read();
        jump.abort();
      }
      for (const [range, start, end] of [
        ['bytes=0-1', 0, 1],
        ['bytes=-4096', size - 4096, size - 1],
        ['bytes=2000000-2065535', 2_000_000, 2_065_535],
        ['bytes=1000000-1065535', 1_000_000, 1_065_535],
      ] as const) {
        const res = await fetch(url, { headers: { range } });
        expect([range, res.status, res.headers.get('content-type')]).toEqual([
          range,
          206,
          'video/mp4',
        ]);
        expect(res.headers.get('content-range')).toBe(
          `bytes ${String(start)}-${String(end)}/${String(size)}`,
        );
        const body = Buffer.from(await res.arrayBuffer());
        expect([range, body.equals(video.subarray(start, end + 1))]).toEqual([range, true]);
      }
      const past = await fetch(url, { headers: { range: `bytes=${String(size)}-` } });
      expect(past.status).toBe(416);
    }, 30_000);

    it('uploads in pieces and continues after the app was killed in the middle of one', async () => {
      const { s, port } = await away();
      const { app, phone, gateway } = await enrolled(s, port);
      const data = await photo();
      const uploadedBytes = (): number =>
        fs
          .readdirSync(s.layout.uploadsDir)
          .map((name) => fs.statSync(path.join(s.layout.uploadsDir, name)).size)
          .reduce((a, b) => Math.max(a, b), 0);
      const chunkSize = 256 * 1024;

      let created = '';
      const broken = app.assets
        .uploadResumable({
          data,
          filename: 'b.png',
          chunkSize,
          onCreated: (url) => (created = url),
        })
        .catch((err: unknown) => err);
      await until(() => uploadedBytes() > chunkSize, 20_000);
      await gateway.kill();
      expect(await broken).toBeInstanceOf(Error);

      // A new start has a new address; the app moves its URLs onto it.
      const next = await gatewayFor(phone, port);
      const offsets: number[] = [];
      const again = appOn(next, phone.token, (input, init) => {
        const offset = new Headers(init?.headers).get('upload-offset');
        if (offset !== null) offsets.push(Number(offset));
        return fetch(input, init);
      });
      const done = await again.assets.uploadResumable({
        data,
        filename: 'b.png',
        chunkSize,
        uploadUrl: `${next.url}${created.slice(gateway.url.length)}`,
      });
      expect(offsets[0]).toBeGreaterThanOrEqual(chunkSize);
      expect(done.asset.sha256).toBe(sha(data));
      expect(fs.readFileSync(path.join(s.home, done.asset.path)).equals(data)).toBe(true);
    }, 60_000);
  });

  describe('refusing', () => {
    it('a phone without a certificate, or with one from another Mac', async () => {
      const { s, port } = await away();
      const { phone } = await enrolled(s, port);
      const through = { port, header: null, tls: { servername: HOST } };
      expect(await refused(s, phone, through)).toBe(false);
      expect(await refused(s, { ca: phone.ca }, through)).toBe(true);

      const other = await startTestServer({ relay: { port: 0 } });
      cleanups.push(() => other.close());
      await other.client.relay.update({ enabled: true, relay: { host: HOST, port } });
      const stranger = await enroll(other, await pairDevice(other));
      const gateway = await gatewayFor({ ...stranger, ca: phone.ca }, port);
      const [status, reason] = await failure(gateway);
      expect(status).toBe(502);
      expect(reason).toMatch(/^(closed_before_response|certificate_rejected)$/);
    });

    it('a revoked certificate at once, without touching the other phone', async () => {
      const { s, port } = await away();
      const lost = await enrolled(s, port, 'Lost');
      const kept = await enrolled(s, port, 'Kept');
      const cut = follow(lost.app);
      const live = follow(kept.app);
      await until(() => s.relay.status().connections === 2);

      const started = performance.now();
      await s.client.relay.revokeCertificate(lost.phone.certificateId);
      await cut.ended;
      expect(performance.now() - started).toBeLessThan(1_000);

      expect((await failure(lost.gateway))[0]).toBe(502);
      const work = await kept.app.works.create({ title: '還在', markdown: '' });
      await until(() => live.events.some((e) => e.entity_id === work.id));
    });

    it("another device's token, and the owner's", async () => {
      const { s, port } = await away();
      const { gateway } = await enrolled(s, port);
      const other = await pairDevice(s, 'Other');
      for (const token of [other.token, TEST_TOKEN, 'wrong']) {
        await expect(appOn(gateway, token).works.list()).rejects.toMatchObject({ status: 401 });
      }
    });

    it('routes that are not on the list, however the path is written', async () => {
      const { s, port } = await away();
      const { gateway, phone } = await enrolled(s, port);
      const { hostname, port: local, pathname: prefix } = new URL(gateway.url);
      // `fetch` would tidy the path up first.
      const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
      cleanups.push(() => {
        agent.destroy();
      });
      const ask = (target: string, method = 'GET'): Promise<{ status: number; body: string }> =>
        new Promise((resolve, reject) => {
          http
            .request(
              {
                ...{ agent, hostname, port: local, path: target, method },
                headers: { authorization: `Bearer ${phone.token}` },
              },
              (res) => {
                let body = '';
                res.on('data', (chunk: Buffer) => (body += chunk.toString()));
                res.once('end', () => {
                  resolve({ status: res.statusCode ?? 0, body });
                });
              },
            )
            .once('error', reject)
            .end();
        });
      // The gateway looks only at the first request of a connection, so what follows on the
      // same one shows what the Mac does.
      expect((await ask(`${prefix}/api/v1/session`)).status).toBe(200);
      const unknown = await ask(`${prefix}/api/v1/no-such-route`);
      expect(unknown.status).toBe(404);

      const closed: [string, string?][] = [
        ['/api/v1/tokens'],
        ['/api/v1/devices'],
        ['/api/v1/devices/pair', 'POST'],
        ['/api/v1/devices/self/certificates', 'POST'],
        ['/api/v1/relay'],
        ['/api/v1/backups'],
        ['/docs'],
      ];
      for (const [target, method] of closed) {
        expect([target, await ask(`${prefix}${target}`, method)]).toEqual([target, unknown]);
      }

      const secret = prefix.slice('/_g/'.length);
      const spellings = [
        '/api/v1/session',
        '/api/v1/tokens',
        `${prefix}/%61pi/v1/tokens`,
        `${prefix}/api/v1/%74okens`,
        `${prefix}/api%2fv1%2ftokens`,
        `${prefix}/api/v1/session/../tokens`,
        `${prefix}/api/v1/session/%2e%2e/tokens`,
        `${prefix}//api/v1/tokens`,
        `${prefix}${prefix}/api/v1/session`,
        `${prefix}${prefix}/api/v1/tokens`,
        `/%5fg/${secret}/api/v1/session`,
        `/_g%2f${secret}/api/v1/session`,
        `/_g/${secret.toUpperCase()}/api/v1/session`,
        `/_g/${secret.slice(1)}/api/v1/session`,
        `//_g/${secret}/api/v1/session`,
        `http://${HOST}${prefix}/api/v1/session`,
      ];
      for (const target of spellings) {
        const res = await ask(target);
        expect([target, res.status]).toEqual([target, 404]);
        expect([target, res.body.includes(secret)]).toEqual([target, false]);
      }
      expect((await ask(`${prefix}/api/v1/session`)).status).toBe(200);
      expect(s.relay.status().connections).toBe(1);
    });
  });

  describe('coming back', () => {
    it('after frpc was killed', async () => {
      const { s, port, runDir } = await away();
      const { app } = await enrolled(s, port);
      await app.works.list();
      const [pid = 0] = frpcPids(runDir);
      process.kill(pid, 'SIGKILL');
      await until(() => s.relay.status().tunnel !== 'connected');
      expect(await answersAgain(app)).toBeLessThan(10_000);
      const now = frpcPids(runDir);
      expect(now).toHaveLength(1);
      expect(now).not.toContain(pid);
    }, 60_000);

    it('after the relay restarted, with the events missed meanwhile', async () => {
      const { s, port, frps } = await away();
      const { app, gateway } = await enrolled(s, port);
      const before = await app.works.create({ title: '之前', markdown: '' });
      const live = follow(app, 0);
      await until(() => live.events.some((e) => e.entity_id === before.id));

      await frps.stop();
      await live.ended;
      expect(await failure(gateway)).toEqual([502, 'unreachable']);
      const missed = await s.client.works.create({ title: '斷線時', markdown: '' });
      await frps.start();
      expect(await answersAgain(app)).toBeLessThan(30_000);

      const again = follow(app, live.events.at(-1)?.seq);
      await until(() => again.events.some((e) => e.entity_id === missed.id));
      expect(again.events.some((e) => e.entity_id === before.id)).toBe(false);
    }, 60_000);

    it('after the gateway on the phone restarted', async () => {
      const { s, port } = await away();
      const { gateway, phone, app } = await enrolled(s, port);
      const live = follow(app);
      await until(() => s.relay.status().connections === 1);
      await gateway.kill();
      await live.ended;
      // The Mac notices, so a phone that comes and goes does not use up its places.
      await until(() => s.relay.status().connections === 0);
      const next = await gatewayFor(phone, port);
      expect(next.url).not.toBe(gateway.url);
      expect(await answersAgain(appOn(next, phone.token))).toBeLessThan(2_000);
    });
  });

  it('turned off, nothing listens and no frpc is left', async () => {
    const { s, port, runDir } = await away();
    const { app, gateway } = await enrolled(s, port);
    const live = follow(app);
    await until(() => s.relay.status().connections === 1);
    const local = relayPort(s);
    expect([await accepts(port), await accepts(local)]).toEqual([true, true]);
    expect(frpcPids(runDir)).toHaveLength(1);

    await s.client.relay.update({ enabled: false });
    await live.ended;
    expect(await accepts(local)).toBe(false);
    expect(frpcPids(runDir)).toEqual([]);
    expect(fs.readdirSync(runDir)).toEqual([]);
    const deadline = Date.now() + 1_000;
    while ((await accepts(port)) && Date.now() < deadline) await pause(20);
    expect(await accepts(port)).toBe(false);
    expect(await failure(gateway)).toEqual([502, 'unreachable']);
  });
});
