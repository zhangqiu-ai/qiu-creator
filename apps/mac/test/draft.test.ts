import { catalog } from '@qiu-creator/i18n';
import {
  PUBLISH_ERROR_CODES,
  type ChangeEvent,
  type Publication,
  type PublishAccount,
} from '@qiu-creator/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  APP_ID,
  APP_SECRET,
  CF_TOKEN,
  createPublishingFakes,
  type PublishingFakes,
} from '../../../services/mac-server/test/fake-publishing.js';
import { pngBytes } from '../../../services/mac-server/test/fixtures.js';
import { startTestServer, type TestServer } from '../../../services/mac-server/test/helpers.js';
import { endedPublication, publicationNote } from '../src/main/publication-notify.js';
import {
  ERROR_SPECS,
  canSend,
  isActive,
  primaryAction,
  recordOf,
  stateOf,
  summaryOf,
  taskCounts,
  taskOf,
  testLegs,
} from '../src/renderer/draft/draft-model.js';
import { DraftStore } from '../src/renderer/draft/draft-store.js';

/** QC-137 傳到草稿箱: how the screens read the service, and a send through the store. */

const AT = '2026-11-29T06:20:00.000Z';

function publication(change: Partial<Publication> = {}): Publication {
  return {
    id: 'p1',
    work_id: 'w1',
    account_id: 'a1',
    account_name: '我的账号',
    work_revision_id: 'r14',
    theme: 'sujian',
    action: 'create',
    target_media_id: null,
    fields: {
      title: '一人写作的周末流程',
      author: '',
      digest: '',
      content_source_url: '',
      need_open_comment: true,
      only_fans_can_comment: false,
    },
    status: 'running',
    step: 'images',
    images: [
      {
        n: 1,
        kind: 'image',
        label: 'desk.jpg',
        status: 'uploaded',
        compressed: true,
        original_bytes: 3_100_000,
        sent_bytes: 900_000,
        error: null,
      },
      {
        n: 2,
        kind: 'math',
        label: '公式 1',
        status: 'reused',
        compressed: false,
        original_bytes: null,
        sent_bytes: null,
        error: null,
      },
      {
        n: 3,
        kind: 'image',
        label: 'sunday.jpg',
        status: 'pending',
        compressed: false,
        original_bytes: null,
        sent_bytes: null,
        error: null,
      },
    ],
    images_reused: 1,
    needs: null,
    error: null,
    media_id: null,
    relay_version: '0.1.0+abc',
    created_at: AT,
    updated_at: AT,
    finished_at: null,
    ...change,
  };
}

describe('reading the service', () => {
  it('a running send: steps before are done, the next picture is uploading, real counts', () => {
    const task = taskOf(publication());
    expect(task.state).toBe('running');
    expect(task.steps).toEqual({
      layout: 'done',
      images: 'running',
      cover: 'waiting',
      draft: 'waiting',
    });
    expect(task.images.map((i) => i.status)).toEqual(['done', 'reused', 'uploading']);
    expect(task.images[0]?.compressed).toEqual({ from: 3_100_000, to: 900_000 });
    expect(taskCounts(task)).toEqual({ done: 2, total: 3 });
    expect(isActive(task)).toBe(true);
  });

  it('pictures that failed pause it before the draft, with the failed one named', () => {
    const wx = {
      code: 'wechat_image_rejected' as const,
      segment: 'relay_wechat' as const,
      wx_errcode: 40005,
      wx_errmsg: null,
      ip: null,
      at: AT,
    };
    const task = taskOf(
      publication({
        status: 'needs_action',
        needs: 'images_failed',
        images: publication().images.map((i) =>
          i.n === 3 ? { ...i, status: 'failed', error: wx } : i,
        ),
      }),
    );
    expect(task.state).toBe('paused');
    expect(task.steps.images).toBe('failed');
    expect(task.steps.draft).toBe('waiting');
    expect(task.error).toMatchObject({
      code: 'images_partial_failed',
      image: { n: 3, label: 'sunday.jpg' },
    });
    expect(task.error?.detail).toBe('errcode 40005 · 1/3');
  });

  it('a picture that would lose too much quality asks, naming it', () => {
    const q = {
      code: 'image_quality_too_low' as const,
      segment: 'mac' as const,
      wx_errcode: null,
      wx_errmsg: null,
      ip: null,
      at: AT,
    };
    const task = taskOf(
      publication({
        status: 'needs_action',
        needs: 'image_quality',
        images: publication().images.map((i) => (i.n === 3 ? { ...i, error: q } : i)),
      }),
    );
    expect(task.error).toMatchObject({
      code: 'image_quality_too_low',
      image: { label: 'sunday.jpg' },
    });
    expect(ERROR_SPECS.image_quality_too_low.actions[0]).toBe('acceptQuality');
  });

  it('ends: done, 原草稿不在 (not a failure), and 40164 with the egress IP', () => {
    const done = taskOf(
      publication({ status: 'succeeded', step: 'draft', media_id: 'MEDIA_Xk2Q', finished_at: AT }),
    );
    expect(done.state).toBe('done');
    expect(done.steps).toEqual({ layout: 'done', images: 'done', cover: 'done', draft: 'done' });
    expect(done.mediaTail).toBe('Xk2Q');
    const gone = taskOf(
      publication({
        status: 'failed',
        step: 'draft',
        action: 'update',
        error: {
          code: 'wechat_draft_missing',
          segment: 'relay_wechat',
          wx_errcode: 40007,
          wx_errmsg: null,
          ip: null,
          at: AT,
        },
      }),
    );
    expect(gone.state).toBe('draft_missing');
    const ip = taskOf(
      publication({
        status: 'failed',
        error: {
          code: 'wechat_ip_not_whitelisted',
          segment: 'relay_wechat',
          wx_errcode: 40164,
          wx_errmsg: 'x',
          ip: '203.0.113.24',
          at: AT,
        },
      }),
    );
    expect(ip.error).toMatchObject({
      ip: '203.0.113.24',
      detail: 'errcode 40164 · wechat_ip_not_whitelisted',
    });
    expect(
      testLegs({
        at: AT,
        relay_ok: true,
        wechat_ok: false,
        error: {
          code: 'wechat_ip_not_whitelisted',
          segment: 'relay_wechat',
          wx_errcode: 40164,
          wx_errmsg: null,
          ip: '203.0.113.24',
          at: AT,
        },
      }),
    ).toEqual({
      relay: true,
      wechat: false,
      code: '40164',
      ip: '203.0.113.24',
    });
  });

  it('summaries: the last good send, the draft to update, 「已修改，未重傳」; records for 歷史', () => {
    const last = publication({
      status: 'succeeded',
      step: 'draft',
      media_id: 'm_Xk2Q',
      finished_at: AT,
    });
    const s = summaryOf(
      {
        work_id: 'w1',
        count: 2,
        last,
        drafts: [{ account_id: 'a1', media_id: 'm_Xk2Q', work_revision_id: 'r14', at: AT }],
        changed_since: true,
      },
      'a1',
    );
    expect(s).toMatchObject({
      count: 2,
      last: { ok: true, code: null },
      lastDraft: { revisionId: 'r14', mediaTail: 'Xk2Q' },
      modified: true,
      running: null,
    });
    const running = summaryOf(
      { work_id: 'w1', count: 0, last: publication(), drafts: [], changed_since: false },
      'a1',
    );
    expect(running.running?.state).toBe('running');
    expect(running.last).toBeNull();
    expect(recordOf({ ...last, created_at: '2026-11-29T06:19:42.000Z' })).toMatchObject({
      ok: true,
      revisionId: 'r14',
      durationSec: 18,
      reused: 1,
      images: 3,
    });
  });

  it('複製 leads until an account is connected; a too old relay cannot send', () => {
    const relayInfo = { version: '0.1.0+abc', protocol: 1 };
    expect(primaryAction({ status: 'loading' })).toBe('copy');
    expect(primaryAction(stateOf({ items: [], connections: [], relay: relayInfo }))).toBe('copy');
    const account = { id: 'a1', relay: { protocol_ok: false } } as unknown as PublishAccount;
    const state = stateOf({ items: [account], connections: [], relay: relayInfo });
    expect(primaryAction(state)).toBe('draft');
    expect(canSend(state)).toBe(false);
  });

  it('every error code has a card in all three languages: who fixes it, what happened, what next', () => {
    for (const code of PUBLISH_ERROR_CODES) {
      const spec = ERROR_SPECS[code];
      expect(spec.actions.length, code).toBeGreaterThan(0);
      for (const lang of ['zh-Hant', 'zh-Hans', 'en'] as const) {
        const msgs = catalog.draft[lang] as Readonly<Record<string, unknown>>;
        expect(msgs[spec.title.replace('draft.', '')], `${lang} ${code}`).toBeDefined();
        expect(msgs[spec.body.replace('draft.', '')], `${lang} ${code}`).toBeDefined();
      }
    }
    expect(ERROR_SPECS.wechat_ip_not_whitelisted.actions).toEqual([
      'copyIp',
      'openBackstage',
      'addedRetry',
    ]);
    expect(ERROR_SPECS.relay_outdated.actions[0]).toBe('redeploy');
  });

  it('notifications: only when a send ends, saying how', () => {
    const event = (status: string): ChangeEvent =>
      ({
        seq: 1,
        entity: 'work',
        entity_id: 'w1',
        action: 'publication.changed',
        data: { publication_id: 'p1', status, step: 'draft' },
        created_at: AT,
      }) as unknown as ChangeEvent;
    expect(endedPublication(event('running'))).toBeNull();
    expect(endedPublication(event('succeeded'))).toBe('p1');
    expect(endedPublication(event('needs_action'))).toBe('p1');
    expect(publicationNote(publication({ status: 'succeeded', action: 'update' }))?.key).toBe(
      'draft.notifyUpdated',
    );
    expect(publicationNote(publication({ status: 'failed' }))?.key).toBe('draft.notifyFailed');
    expect(publicationNote(publication())).toBeNull();
  });
});

describe('a send through the store, against the service with fake Cloudflare and WeChat', () => {
  let fakes: PublishingFakes;
  let server: TestServer;

  beforeEach(async () => {
    fakes = createPublishingFakes();
    vi.stubGlobal('fetch', fakes.fetch);
    server = await startTestServer({ publishing: fakes.options });
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    await server.close();
  });

  async function setUp() {
    const c = server.client;
    const conn = await c.publishing.connect({ api_token: CF_TOKEN });
    await c.publishing.deploy({ connection_id: conn.id, app_id: APP_ID, app_secret: APP_SECRET });
    const work = await c.works.create({ title: '京都散步', markdown: '# 京都散步\n\n第一段。\n' });
    const pic = (
      await c.assets.upload({ filename: 'p.png', data: await pngBytes(300, 200, '#aa3300') })
    ).asset.id;
    const src = (await c.works.attachMedia(work.id, pic)).src;
    const fresh = await c.works.get(work.id);
    const updated = await c.works.patch(work.id, {
      base_revision: fresh.current_revision_id,
      markdown: `# 京都散步\n\n第一段。\n\n![](${src})\n`,
    });
    const cover = (
      await c.assets.upload({ filename: 'cover.png', data: await pngBytes(900, 383, '#226644') })
    ).asset.id;
    const store = new DraftStore(c);
    await store.refreshState();
    const state = store.snapshot.publish;
    if (state.status !== 'connected') throw new Error('not connected');
    return {
      store,
      account: state.account,
      workId: work.id,
      revision: updated.current_revision_id,
      cover,
    };
  }

  const request = (account: PublishAccount, revision: string, cover: string) => ({
    account_id: account.id,
    base_revision: revision,
    action: 'create' as const,
    fields: {
      title: '京都散步',
      author: '',
      digest: '',
      content_source_url: '',
      need_open_comment: true,
      only_fans_can_comment: false,
    },
    cover_asset_id: cover,
    figures: [],
  });

  it('starts, follows the service to the end, then the summary and the record say so', async () => {
    const { store, account, workId, revision, cover } = await setUp();
    const started = await store.send(workId, request(account, revision, cover));
    expect(isActive(started)).toBe(true);
    await server.publications.idle();
    await store.refreshTask(started.id);
    const done = store.snapshot.tasks.get(workId);
    expect(done?.state).toBe('done');
    expect(done?.mediaTail).not.toBeNull();
    await store.refreshSummaries([workId]);
    expect(store.snapshot.summaries.get(workId)).toMatchObject({
      count: 1,
      last: { ok: true },
      modified: false,
    });
    const records = await store.records(workId);
    expect(records[0]).toMatchObject({ ok: true, revisionId: revision, action: 'create' });
  });

  it('a picture WeChat refuses pauses it; 略過 makes the draft with a placeholder', async () => {
    fakes.wx.fail.set('/cgi-bin/media/uploadimg', [40005]);
    const { store, account, workId, revision, cover } = await setUp();
    const started = await store.send(workId, request(account, revision, cover));
    await server.publications.idle();
    await store.refreshTask(started.id);
    const paused = store.snapshot.tasks.get(workId);
    expect(paused?.state).toBe('paused');
    expect(paused?.error?.code).toBe('images_partial_failed');
    if (paused === undefined) throw new Error('no task');
    await store.resolve(paused, 'skip');
    await server.publications.idle();
    await store.refreshTask(started.id);
    expect(store.snapshot.tasks.get(workId)?.state).toBe('done');
    expect(store.snapshot.tasks.get(workId)?.images[0]?.status).toBe('skipped');
  });
});
