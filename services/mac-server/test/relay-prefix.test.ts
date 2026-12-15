import net from 'node:net';
import { createClient } from '@qiu-creator/api-client';
import { afterEach, expect, it } from 'vitest';
import { MemoryPublishSecretStore } from '../src/publishing/secrets.js';
import { withoutGatewayPrefix } from '../src/relay/gateway-path.js';
import type { RelayLimits } from '../src/relay/limits.js';
import { startTestServer, type StartOptions, type TestServer } from './helpers.js';
import { mp4Bytes } from './fixtures.js';
import {
  connect,
  enableRelay,
  enroll,
  GATEWAY_CODE,
  GATEWAY_PREFIX,
  pairDevice,
  request,
  until,
  type Phone,
} from './support/relay.js';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const run of cleanups.splice(0).reverse()) await run();
});

async function startWithPhone(
  limits: Partial<RelayLimits> = {},
  options: StartOptions = {},
): Promise<{ s: TestServer; phone: Phone }> {
  const s = await startTestServer({
    ...options,
    relay: { secrets: new MemoryPublishSecretStore(), port: 0, limits },
  });
  cleanups.push(s.close);
  await enableRelay(s);
  return { s, phone: await enroll(s, await pairDevice(s)) };
}

/**
 * The gateway in the phone app: a loopback port whose connections go on to the
 * Mac byte for byte, prefix included. `received` is all the Mac sent back.
 */
async function startGateway(
  s: TestServer,
  phone: Phone,
): Promise<{ baseUrl: string; received: () => string }> {
  const chunks: Buffer[] = [];
  const open = new Set<net.Socket>();
  const server = net.createServer((local) => {
    open.add(local);
    local.on('error', () => undefined);
    local.pause();
    void connect(s, phone).then((remote) => {
      remote.on('error', () => undefined);
      remote.on('data', (chunk: Buffer) => chunks.push(chunk));
      remote.pipe(local).pipe(remote);
      remote.once('close', () => local.destroy());
      local.once('close', () => remote.destroy());
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanups.push(() => {
    for (const socket of open) socket.destroy();
    server.close();
  });
  const { port } = server.address() as net.AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${String(port)}${GATEWAY_PREFIX}`,
    received: () => Buffer.concat(chunks).toString('latin1'),
  };
}

it('drops exactly one well-formed prefix', () => {
  const code = 'a1'.repeat(32);
  expect(withoutGatewayPrefix(`/_g/${code}/api/v1/works?q=1`)).toBe('/api/v1/works?q=1');
  expect(withoutGatewayPrefix(`/_g/${code}/`)).toBe('/');
  for (const url of [
    undefined,
    '',
    '/api/v1/works',
    `/_g/${code}`,
    `/_g/${code}?x=/api`,
    `/_g/${code}api/v1/works`,
    `/_g/${code.slice(1)}/api/v1/works`,
    `/_g/${code}0/api/v1/works`,
    `/_g/${code.toUpperCase()}/api/v1/works`,
    `/_g/${'g'.repeat(64)}/api/v1/works`,
    `/_g//api/v1/works`,
    `/_g/${code}/_g/${code}/api/v1/works`,
    `//_g/${code}/api/v1/works`,
    `/%5fg/${code}/api/v1/works`,
    `/_g%2f${code}/api/v1/works`,
    `/_g/${code}%2fapi/v1/works`,
    `/_g/%61${code.slice(1)}/api/v1/works`,
    `/_G/${code}/api/v1/works`,
    `/x/_g/${code}/api/v1/works`,
    `http://m.example.com/_g/${code}/api/v1/works`,
  ]) {
    expect([url, withoutGatewayPrefix(url)]).toEqual([url, '/']);
  }
});

it('any other prefix is an unknown path, and the answer never repeats it', async () => {
  const { s, phone } = await startWithPhone();
  const unknown = await request(s, phone, '/no/such/route');
  expect(unknown.status).toBe(404);
  expect((await request(s, phone, '/api/v1/session')).status).toBe(200);
  for (const prefix of [
    '',
    `/_g/${GATEWAY_CODE.slice(1)}`,
    `/_g/${GATEWAY_CODE}0`,
    `/_g/${GATEWAY_CODE}%2f..`,
    `/%5fg/${GATEWAY_CODE}`,
    GATEWAY_PREFIX.repeat(2),
    `${GATEWAY_PREFIX}/`,
    // The router answers what it cannot decode by repeating it.
    `/_g/${GATEWAY_CODE}%zz`,
    `${GATEWAY_PREFIX.repeat(2)}/%zz`,
  ]) {
    const res = await request(s, phone, '/api/v1/session', { prefix });
    expect([prefix, res.status, res.body.toString()]).toEqual([
      prefix,
      404,
      unknown.body.toString(),
    ]);
  }
  const undecodable = await request(s, phone, '/api/v1/works/%zz');
  expect(undecodable.status).toBe(400);
  expect(undecodable.body.toString()).not.toContain(GATEWAY_CODE);
});

it('the LAN port does not know the prefix', async () => {
  const { s, phone } = await startWithPhone();
  const get = async (path: string): Promise<number> =>
    (await fetch(`${s.baseUrl}${path}`, { headers: { authorization: `Bearer ${phone.token}` } }))
      .status;
  expect(await get('/api/v1/session')).toBe(200);
  expect(await get(`${GATEWAY_PREFIX}/api/v1/session`)).toBe(404);
  expect(await get(`${GATEWAY_PREFIX}/health`)).toBe(404);
});

it('the app client works on the gateway address: uploads, links, ranges, ETags, events', async () => {
  const { s, phone } = await startWithPhone();
  const gateway = await startGateway(s, phone);
  const app = createClient({ baseUrl: gateway.baseUrl, token: phone.token });
  const authorization = { authorization: `Bearer ${phone.token}` };

  const abort = new AbortController();
  const events = await fetch(`${gateway.baseUrl}/api/v1/events`, {
    headers: authorization,
    signal: abort.signal,
  });
  let text = '';
  const reading = (async () => {
    const decoder = new TextDecoder();
    for await (const chunk of events.body ?? []) text += decoder.decode(chunk as Uint8Array);
  })().catch(() => undefined);
  const work = await app.works.create({ title: '外出', markdown: '# 外出\n' });
  await until(() => text.includes('work.created'));
  abort.abort();
  await reading;

  // The client puts its base address, prefix and all, in front of the Location it gets.
  const data = mp4Bytes(300_000);
  let uploadUrl = '';
  const stopped = new AbortController();
  const first = app.assets.uploadResumable({
    data,
    filename: 'a.mp4',
    chunkSize: 100_000,
    signal: stopped.signal,
    onCreated: (url) => (uploadUrl = url),
    onProgress: () => {
      stopped.abort();
    },
  });
  await expect(first).rejects.toThrow();
  expect(uploadUrl).toMatch(new RegExp(`^${gateway.baseUrl}/api/v1/assets/uploads/tus/[^/]+$`));
  expect(gateway.received()).toMatch(/\r\nlocation: \/api\/v1\/assets\/uploads\/tus\//i);
  const { asset } = await app.assets.uploadResumable({
    data,
    filename: 'a.mp4',
    chunkSize: 100_000,
    uploadUrl,
  });
  expect(asset.bytes).toBe(data.length);

  const signed = await app.media.signedAssetUrls({ asset_ids: [asset.id], variant: 'stream' });
  const link = signed.items[0]?.url ?? '';
  expect(link).toMatch(/^\/media\/v1\//);
  const part = await fetch(`${gateway.baseUrl}${link}`, { headers: { range: 'bytes=4-11' } });
  expect([part.status, part.headers.get('content-range')]).toEqual([
    206,
    `bytes 4-11/${String(data.length)}`,
  ]);
  expect(Buffer.from(await part.arrayBuffer())).toEqual(Buffer.from(data.subarray(4, 12)));
  const etag = part.headers.get('etag') ?? '';
  expect(etag).not.toBe('');
  const again = await fetch(`${gateway.baseUrl}${link}`, { headers: { 'if-none-match': etag } });
  expect(again.status).toBe(304);

  const edit = (title: string): Promise<Response> =>
    fetch(`${gateway.baseUrl}/api/v1/works/${work.id}`, {
      method: 'PATCH',
      headers: {
        ...authorization,
        'content-type': 'application/json',
        'if-match': `"${work.current_revision_id}"`,
      },
      body: JSON.stringify({ title }),
    });
  expect((await edit('one')).status).toBe(200);
  expect((await edit('two')).status).toBe(409);

  expect(gateway.received()).not.toContain(GATEWAY_CODE);
});

it('measuring gets an answer and counts as neither a request nor a failure', async () => {
  const { s, phone } = await startWithPhone({
    tokenFailures: 1,
    tlsFailures: 1,
    requestsPerMinute: 1,
  });
  // Five at once, as the app does: no token, a connection each.
  const measured = await Promise.all(
    Array.from({ length: 5 }, () =>
      request(s, phone, '/', {
        method: 'HEAD',
        token: null,
        headers: { connection: 'close' },
      }),
    ),
  );
  for (const res of measured) {
    expect([res.status, res.headers.connection, res.body.length]).toEqual([404, 'close', 0]);
  }
  expect((await request(s, phone, '/api/v1/session')).status).toBe(200);
  expect(s.relay.status().alerts).toEqual([]);
});

it('the code never reaches the log, however it arrives', async () => {
  const lines: string[] = [];
  const { s, phone } = await startWithPhone(
    {},
    { logger: true, logStream: { write: (line: string) => lines.push(line) } },
  );
  lines.length = 0;
  await request(s, phone, '/api/v1/session');
  await request(s, phone, '/', { method: 'HEAD', token: null });
  await request(s, phone, '/api/v1/session', { prefix: GATEWAY_PREFIX.repeat(2) });
  await request(s, phone, '/api/v1/session', { prefix: `/%5fg/${GATEWAY_CODE}` });
  await request(s, phone, '/%zz');
  await request(s, phone, '/api/v1/session', {
    headers: { referer: `http://127.0.0.1:50000${GATEWAY_PREFIX}/` },
  });
  await until(() => lines.length >= 5);
  expect(lines.join('')).not.toContain(GATEWAY_CODE);
});
