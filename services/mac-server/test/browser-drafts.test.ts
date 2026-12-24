import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { createClient } from '@qiu-creator/api-client';
import type { BrowserDraftStart } from '@qiu-creator/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { authHeaders, makeTempHome, startTestServer, type TestServer } from './helpers.js';
import { pairDevice } from './support/relay.js';

let server: TestServer | undefined;
let clock = 0;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

async function setup() {
  clock = 1_000_000;
  const s = await startTestServer({ browserDraftNow: () => clock });
  server = s;
  const device = await pairDevice(s);
  const phone = createClient({ baseUrl: s.baseUrl, token: device.token }).browserDrafts;
  const desktop = s.client.browserDrafts;
  const work = await s.client.works.create({ title: 'Synthetic draft', markdown: 'Sample' });
  const input: BrowserDraftStart = {
    workId: work.id,
    workRevision: work.current_revision_id,
    platform: 'wechat_mp',
    variantRevision: 0,
    requestId: randomUUID(),
  };
  return { s, device, phone, desktop, input };
}

describe('versioned desktop browser handoff', () => {
  it('claims a mobile request once, deduplicates retries and never reopens a terminal job', async () => {
    const { desktop, phone, input } = await setup();
    expect(await desktop.claim()).toEqual({ job: null });
    const queued = await phone.start(input);
    const { id, ...reference } = queued;
    expect(id).toMatch(/^[a-f0-9-]{36}$/);
    expect(reference).toEqual({
      ...input,
      phase: 'queued',
      cancelRequested: false,
    });
    expect(await phone.start(input)).toEqual(queued);
    await expect(phone.start({ ...input, platform: 'xiaohongshu' })).rejects.toMatchObject({
      status: 422,
      code: 'idempotency_key_reused',
    });
    await expect(phone.start({ ...input, requestId: randomUUID() })).rejects.toMatchObject({
      status: 409,
      body: { error: { details: { error: 'busy' } } },
    });
    await expect(desktop.report(queued.id, { phase: 'saved' })).rejects.toMatchObject({
      status: 409,
    });
    const claims = await Promise.all([desktop.claim(), desktop.claim()]);
    expect(claims.filter((c) => c.job)).toEqual([{ job: { ...queued, phase: 'connecting' } }]);
    for (const phase of [
      'opening',
      'uploading',
      'filling',
      'saving',
      'checking',
      'saved',
    ] as const) {
      clock += 3_000;
      const updated = await desktop.report(queued.id, { phase });
      expect(updated).toEqual({ ...queued, phase });
      expect(await phone.latest(input.workId, input.platform)).toEqual({
        online: true,
        job: updated,
      });
      expect(await desktop.latest(input.workId, input.platform)).toEqual({
        online: true,
        job: updated,
      });
    }
    expect(await desktop.report(queued.id, { phase: 'opening' })).toMatchObject({ phase: 'saved' });
    expect(await phone.cancel(queued.id)).toMatchObject({ phase: 'saved', cancelRequested: false });
    expect(await phone.start(input)).toMatchObject({ id: queued.id, phase: 'saved' });
    expect(await desktop.claim()).toEqual({ job: null });
  });

  it('rejects unversioned, unsupported, stale or enriched requests and rechecks on claim', async () => {
    const { s, desktop, phone, input } = await setup();
    await desktop.claim();
    for (const field of [
      { platform: 'douyin' },
      { requestId: 'short' },
      { variantRevision: -1 },
      { workRevision: undefined },
      { url: 'https://invalid.example' },
      { publish: true },
    ]) {
      const result = await s.app.inject({
        url: '/api/v1/publishing/browser-drafts',
        method: 'POST',
        headers: authHeaders(),
        payload: { ...input, ...field },
      });
      expect(result.statusCode).toBe(400);
    }
    await expect(phone.start({ ...input, workRevision: randomUUID() })).rejects.toMatchObject({
      status: 409,
      code: 'revision_conflict',
      currentRevision: input.workRevision,
    });
    await expect(phone.start({ ...input, variantRevision: 1 })).rejects.toMatchObject({
      status: 409,
      code: 'revision_conflict',
      currentVariantRevision: 0,
    });
    const queued = await phone.start(input);
    await s.client.variants.patch(input.workId, input.platform, {
      base_revision: 0,
      title: 'Updated',
    });
    expect(await desktop.claim()).toEqual({ job: null });
    expect(await phone.latest(input.workId, input.platform)).toMatchObject({
      job: { id: queued.id, phase: 'error', error: 'revision' },
    });
  });

  it('restricts device access by requester, forbids agents and keeps the worker on loopback', async () => {
    const { s, desktop, phone, input } = await setup();
    await desktop.claim();
    const job = await phone.start(input);
    const other = createClient({
      baseUrl: s.baseUrl,
      token: (await pairDevice(s, 'iPad')).token,
    }).browserDrafts;
    expect((await other.latest(input.workId, input.platform)).job).toBeNull();
    await expect(other.cancel(job.id)).rejects.toMatchObject({ status: 404 });
    const token = await s.client.tokens.create({
      name: 'integration',
      scopes: ['read', 'write', 'import', 'propose'],
    });
    const agent = createClient({ baseUrl: s.baseUrl, token: token.secret }).browserDrafts;
    await expect(agent.start(input)).rejects.toMatchObject({ status: 403 });
    await expect(agent.latest(input.workId, input.platform)).rejects.toMatchObject({ status: 403 });
    await expect(agent.cancel(job.id)).rejects.toMatchObject({ status: 403 });
    for (const client of [agent, phone]) {
      await expect(client.claim()).rejects.toMatchObject({ status: 403 });
      await expect(client.report(job.id, { phase: 'saved' })).rejects.toMatchObject({
        status: 403,
      });
    }
    const base = '/api/v1/publishing/browser-drafts';
    for (const target of [
      { method: 'POST', url: base, payload: input },
      {
        method: 'GET',
        url: base + '/latest?workId=' + input.workId + '&platform=' + input.platform,
      },
      { method: 'POST', url: base + '/' + job.id + '/cancel' },
      { method: 'POST', url: base + '/claim' },
      { method: 'POST', url: base + '/' + job.id + '/report', payload: { phase: 'saved' } },
    ] as const) {
      const result = await s.app.inject({
        ...target,
        headers: authHeaders({ 'x-forwarded-for': '127.0.0.1' }),
        remoteAddress: '192.0.2.1',
      });
      expect(result.statusCode).toBe(403);
    }
    expect(await desktop.cancel(job.id)).toMatchObject({ phase: 'stopped', cancelRequested: true });
    expect(await desktop.claim()).toEqual({ job: null });
  });

  it('holds a claimed slot until cancellation is acknowledged, including a revoked device', async () => {
    const { s, device, desktop, phone, input } = await setup();
    await desktop.claim();
    const first = await phone.start(input);
    await desktop.claim();
    expect(await phone.cancel(first.id)).toMatchObject({
      phase: 'connecting',
      cancelRequested: true,
    });
    const second = { ...input, requestId: randomUUID(), platform: 'xiaohongshu' } as const;
    await expect(phone.start(second)).rejects.toMatchObject({ status: 409 });
    expect(await desktop.report(first.id, { phase: 'stopped' })).toMatchObject({
      cancelRequested: true,
      phase: 'stopped',
    });
    const job = await phone.start(second);
    await desktop.claim();
    await s.client.devices.revoke(device.deviceId);
    await expect(phone.latest(input.workId, second.platform)).rejects.toMatchObject({
      status: 401,
    });
    expect(await desktop.latest(input.workId, second.platform)).toMatchObject({
      job: { id: job.id, cancelRequested: true },
    });
    expect(await desktop.report(job.id, { phase: 'uploading' })).toMatchObject({
      cancelRequested: true,
    });
    expect(await desktop.claim()).toEqual({ job: null });
    expect(
      await desktop.report(job.id, { phase: 'unverified', error: 'save-unknown' }),
    ).toMatchObject({ phase: 'unverified', cancelRequested: true });
  });

  it('never runs a revoked request that is still in the queue', async () => {
    const { s, device, desktop, phone, input } = await setup();
    await desktop.claim();
    await phone.start(input);
    await s.client.devices.revoke(device.deviceId);
    expect(await desktop.claim()).toEqual({ job: null });
    expect(await desktop.latest(input.workId, input.platform)).toMatchObject({
      job: { phase: 'stopped', cancelRequested: true },
    });
  });

  it('never delivers offline, expired or lost jobs on reconnection', async () => {
    const { desktop, phone, input } = await setup();
    expect(await phone.latest(input.workId, input.platform)).toEqual({ online: false, job: null });
    const offline = await phone.start(input);
    expect(offline).toMatchObject({ phase: 'error', error: 'offline' });
    expect(await desktop.claim()).toEqual({ job: null });
    expect(await phone.start(input)).toEqual(offline);
    await phone.start({ ...input, requestId: randomUUID() });
    clock += 10_001;
    expect(await desktop.claim()).toEqual({ job: null });
    expect(await phone.latest(input.workId, input.platform)).toMatchObject({
      job: { phase: 'error', error: 'offline' },
    });
    const job = await phone.start({ ...input, requestId: randomUUID() });
    await desktop.claim();
    await desktop.report(job.id, { phase: 'saving' });
    clock += 15_001;
    expect(await desktop.claim()).toEqual({ job: null });
    const lost = await desktop.report(job.id, { phase: 'saved' });
    expect(lost).toMatchObject({
      phase: 'unverified',
      error: 'save-unknown',
      cancelRequested: true,
    });
    expect(await phone.start({ ...input, requestId: job.requestId })).toEqual(lost);
  });

  it('returns unknown after a restart instead of delivering a duplicate request', async () => {
    const home = makeTempHome();
    try {
      const first = await startTestServer({ home });
      let input: BrowserDraftStart;
      let id: string;
      try {
        const work = await first.client.works.create({ title: 'Test', markdown: 'test' });
        input = {
          workId: work.id,
          workRevision: work.current_revision_id,
          variantRevision: 0,
          requestId: randomUUID(),
          platform: 'xiaohongshu',
        };
        await first.client.browserDrafts.claim();
        id = (await first.client.browserDrafts.start(input)).id;
        await first.client.browserDrafts.claim();
      } finally {
        await first.close();
      }
      const second = await startTestServer({ home });
      try {
        const client = second.client.browserDrafts;
        expect(await client.claim()).toEqual({ job: null });
        expect(await client.start(input)).toMatchObject({
          id,
          phase: 'unverified',
          cancelRequested: true,
        });
        expect(await client.claim()).toEqual({ job: null });
      } finally {
        await second.close();
      }
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});
