import { catalog } from '@qiu-creator/i18n';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SCENARIO,
  FakeDraftGateway,
  type FakeScenario,
} from '../src/renderer/draft/draft-fake.js';
import type { SendInput } from '../src/renderer/draft/draft-gateway.js';
import {
  DRAFT_ERROR_CODES,
  ERROR_SPECS,
  isActive,
  modifiedSince,
  primaryAction,
  relayOutdated,
  taskCounts,
  type SendTask,
} from '../src/renderer/draft/draft-model.js';
import { DraftStore } from '../src/renderer/draft/draft-store.js';

/** QC-137 傳到草稿箱: the rules the screens follow, and a send through the store. */

const input: SendInput = {
  workId: 'w1',
  title: '一人写作的周末流程',
  revision: 14,
  theme: 'sujian',
  action: 'create',
  fields: {
    title: '一人写作的周末流程',
    author: '',
    digest: '',
    coverAssetId: 'a1',
    comments: true,
    fansOnlyComments: false,
    sourceUrl: '',
  },
  html: '<section></section>',
  pictures: [
    { n: 1, label: 'desk.jpg', kind: 'image' },
    { n: 2, label: '公式 1', kind: 'math' },
    { n: 3, label: 'sunday.jpg', kind: 'image' },
  ],
};

function setup(s: Partial<FakeScenario> = {}) {
  const gateway = new FakeDraftGateway({ ...DEFAULT_SCENARIO, connected: true, stepMs: 1, ...s });
  const store = new DraftStore(gateway);
  const off = store.subscribe(() => undefined);
  return { gateway, store, off };
}

/** Waits until the work's task matches. */
async function until(store: DraftStore, ok: (t: SendTask) => boolean): Promise<SendTask> {
  for (let i = 0; i < 400; i += 1) {
    const t = store.snapshot.tasks.get('w1');
    if (t !== undefined && ok(t)) return t;
    await new Promise((r) => setTimeout(r, 2));
  }
  throw new Error('timed out');
}

describe('rules', () => {
  it('複製 leads until an account is connected; then 傳到草稿箱', () => {
    expect(primaryAction({ status: 'loading' })).toBe('copy');
    expect(primaryAction({ status: 'none' })).toBe('copy');
    const g = new FakeDraftGateway({ ...DEFAULT_SCENARIO, connected: true });
    return g.state().then((s) => {
      expect(primaryAction(s)).toBe('draft');
    });
  });

  it('a relay behind the App is outdated (dotted versions)', () => {
    const relay = (version: string, requiredVersion: string) => ({
      relay: { workerName: '', url: '', deployedAt: '', version, requiredVersion },
    });
    expect(relayOutdated(relay('1.2.0', '1.3.0'))).toBe(true);
    expect(relayOutdated(relay('1.3.0', '1.3.0'))).toBe(false);
    expect(relayOutdated(relay('1.10.0', '1.9.3'))).toBe(false);
    expect(relayOutdated(relay('1.3', '1.3.1'))).toBe(true);
  });

  it('「已修改，未重傳」 when the work changed since its draft', () => {
    const summary = {
      count: 2,
      last: { at: '2026-11-29T06:20:00Z', ok: true, code: null },
      lastDraft: {
        at: '2026-11-29T06:20:00Z',
        revision: 14,
        action: 'update' as const,
        mediaTail: 'Xk2Q',
      },
      running: null,
      modified: true,
    };
    expect(modifiedSince(summary, 16)).toBe(true);
    expect(modifiedSince(summary, 14)).toBe(false);
    expect(modifiedSince(null, 3)).toBe(false);
  });

  it('every error says who can fix it, what happened and what to do, in all three languages', () => {
    const area = catalog.draft;
    for (const code of DRAFT_ERROR_CODES) {
      const spec = ERROR_SPECS[code];
      expect(spec.actions.length).toBeGreaterThan(0);
      for (const lang of ['zh-Hant', 'zh-Hans', 'en'] as const) {
        const msgs = area[lang] as Readonly<Record<string, unknown>>;
        expect(msgs[spec.title.replace('draft.', '')], `${lang} ${code}`).toBeDefined();
        expect(msgs[spec.body.replace('draft.', '')], `${lang} ${code}`).toBeDefined();
      }
    }
    // 40164 offers the IP and the back office; a relay behind offers 重新部署.
    expect(ERROR_SPECS.ip_whitelist.actions).toEqual(['copyIp', 'openBackstage', 'addedRetry']);
    expect(ERROR_SPECS.relay_outdated.actions[0]).toBe('redeploy');
    expect(ERROR_SPECS.partial_images.actions).toEqual(['retryFailed', 'skipFailed', 'cancelSend']);
  });
});

describe('a send through the store (stand-in service)', () => {
  it('four steps, real counts, then a record and a summary', async () => {
    const { store, gateway, off } = setup();
    await store.send(input);
    const running = await until(store, (t) => t.steps.images === 'running');
    expect(isActive(running)).toBe(true);
    const done = await until(store, (t) => t.state === 'done');
    expect(done.steps).toEqual({ layout: 'done', images: 'done', cover: 'done', draft: 'done' });
    expect(taskCounts(done)).toEqual({ done: 3, total: 3 });
    // The first picture was compressed on this Mac; the file is not changed.
    expect(done.images[0]?.compressed).toEqual({ from: 3_100_000, to: 900_000 });
    await new Promise((r) => setTimeout(r, 5));
    expect(store.snapshot.summaries.get('w1')).toMatchObject({
      count: 1,
      last: { ok: true },
      running: null,
    });
    const records = await gateway.records('w1');
    expect(records[0]).toMatchObject({
      ok: true,
      revision: 14,
      theme: 'sujian',
      images: 3,
      action: 'create',
    });
    off();
  });

  it('a picture that fails pauses before the draft; 重試 carries on, 略過 makes it with a placeholder', async () => {
    for (const choice of ['retry', 'skip'] as const) {
      const { store, gateway, off } = setup({ sendError: 'partial_images' });
      await store.send(input);
      const paused = await until(store, (t) => t.state === 'paused');
      expect(paused.error?.code).toBe('partial_images');
      expect(paused.error?.segment).toBe('relay_wechat');
      expect(paused.steps.draft).toBe('waiting');
      expect(paused.images.map((i) => i.status)).toEqual(['done', 'done', 'failed']);
      if (choice === 'retry') await gateway.retryFailed(paused.id);
      else await gateway.skipFailed(paused.id);
      const done = await until(store, (t) => t.state === 'done');
      expect(done.error).toBeNull();
      off();
    }
  });

  it('cancelling stops it; an update whose draft is gone ends as 原草稿不在, not a failure', async () => {
    const a = setup({ stepMs: 5 });
    const task = await a.store.send(input);
    await a.gateway.cancel(task.id);
    const cancelled = await until(a.store, (t) => t.state === 'cancelled');
    expect(isActive(cancelled)).toBe(false);
    a.off();

    const b = setup({ sendError: 'draft_missing' });
    await b.store.send({ ...input, action: 'update' });
    const gone = await until(b.store, (t) => t.state === 'draft_missing');
    expect(gone.error?.code).toBe('draft_missing');
    b.off();
  });

  it('errors before the pictures: 40164 carries the egress IP', async () => {
    const { store, off } = setup({ sendError: 'ip_whitelist' });
    await store.send(input);
    const failed = await until(store, (t) => t.state === 'failed');
    expect(failed.error).toMatchObject({
      code: 'ip_whitelist',
      segment: 'relay_wechat',
      ip: '203.0.113.24',
    });
    expect(failed.error?.detail).toBe('errcode 40164');
    off();
  });
});

describe('setup (stand-in service)', () => {
  it('a Worker of the same name is known before the AppSecret is sent; the choice deploys under a new name', async () => {
    const g = new FakeDraftGateway({
      ...DEFAULT_SCENARIO,
      deployError: 'worker_exists',
      stepMs: 1,
    });
    const v = await g.verifyToken('token');
    expect(v.workerExists).toBe(true);
    const steps: string[] = [];
    const made = await g.deploy(
      'token',
      { appId: 'wx1', appSecret: 's', name: '我的账号', onExisting: 'rename' },
      (p) => {
        if (p.state === 'done') steps.push(p.step);
      },
    );
    expect(steps).toEqual(['upload', 'secrets', 'route', 'check']);
    expect(made.relay.workerName).toBe('qiu-creator-gzh-relay-2');
    // Nothing about the secret comes back.
    expect(JSON.stringify(made)).not.toContain('"s"');
  });

  it('a network failure says at which step; retrying needs no secret again', async () => {
    const g = new FakeDraftGateway({ ...DEFAULT_SCENARIO, deployError: 'network', stepMs: 1 });
    await expect(
      g.deploy('token', { appId: 'wx1', appSecret: 's', name: 'n' }, () => undefined),
    ).rejects.toMatchObject({
      code: 'network',
      step: 3,
    });
    const made = await g.retryDeploy(() => undefined);
    expect(made.relay.version).toBe('1.3.0');
  });

  it('a Token without permission fails before anything changes', async () => {
    const g = new FakeDraftGateway({
      ...DEFAULT_SCENARIO,
      deployError: 'token_forbidden',
      stepMs: 1,
    });
    await expect(g.verifyToken('token')).rejects.toMatchObject({ code: 'token_forbidden' });
    expect(await g.state()).toEqual({ status: 'none' });
  });

  it('測試連線: 40164 the first time, with the IP; fine after it was added', async () => {
    const g = new FakeDraftGateway({
      ...DEFAULT_SCENARIO,
      connected: true,
      ipBlocked: true,
      stepMs: 1,
    });
    const first = await g.test();
    expect(first.relay).toEqual({ ok: true });
    expect(first.wechat).toEqual({ ok: false, code: '40164', ip: '203.0.113.24' });
    expect((await g.test()).wechat).toEqual({ ok: true });
  });
});
