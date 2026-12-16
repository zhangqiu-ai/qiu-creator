import type { CreatorHubClient } from '@qiu-creator/api-client';
import {
  ExtractPublishDataRequestSchema,
  type AiJobRecord,
  type AiProviderStatus,
  type ExtractPublishDataRequest,
  type ExtractPublishDataResult,
} from '@qiu-creator/contracts';
import { describe, expect, it } from 'vitest';
import { AiProviders } from '../src/renderer/ai-session.js';
import {
  ExtractSession,
  fillRequest,
  type FillAsk,
  type FillService,
} from '../src/renderer/publish/extract-session.js';
import {
  askForField,
  asksFor,
  fillRows,
  isPicked,
  ownRows,
  rowKey,
  type FieldHow,
  type FillRow,
} from '../src/renderer/publish/fill-model.js';
import { gapsOf, type PublishValues } from '../src/renderer/publish/publish-model.js';

/** QC-268 AI 補齊: what the list ticks, the requests it makes, and several requests as one run. */

const values = (over: Partial<PublishValues> = {}): PublishValues => ({
  title: '阳台番茄',
  summary: null,
  tags: [],
  cover: null,
  shown: null,
  coverUrl: null,
  ...over,
});
const BASE = '7f1c2d3e-4a5b-4c6d-8e7f-0123456789ab';
const none = new Map<string, boolean>();
const provider = { provider: 'anthropic', name: 'Claude' } as AiProviderStatus;
const service: FillService = { provider, model: 'claude-x', agreed: true };
const valid = (ask: FillAsk): ExtractPublishDataRequest => {
  const request = fillRequest(ask, service);
  expect(ExtractPublishDataRequestSchema.safeParse(request).error).toBeUndefined();
  return request;
};
const row = (rows: FillRow[], field: string): FillRow => {
  const found = rows.find((r) => r.field === field);
  if (found === undefined) throw new Error(`no ${field}`);
  return found;
};

describe('what AI 補齊 ticks', () => {
  it('takes 未命名 for no title on every platform, as 創作 and the checklist do', () => {
    for (const title of ['未命名', ' Untitled ', ''])
      for (const platform of ['xiaohongshu', 'wechat_mp', 'douyin', 'wechat_channels'] as const) {
        const v = values({ title });
        const t = row(fillRows(platform, v, {}, true), 'title');
        expect(t).toMatchObject({ need: 'empty', count: 0 });
        expect(isPicked(t, none)).toBe(true);
        expect(gapsOf(platform, v).map((g) => g.field)).toContain('title');
        valid(asksFor([t], BASE, null)[0] as FillAsk);
      }
    // A title that only contains the word is the person's.
    const named = values({ title: '未命名的夏天' });
    expect(row(fillRows('douyin', named, {}, true), 'title').need).toBeNull();
  });

  it('ticks what is empty or too long, never what the person wrote, nor what is fine', () => {
    const rows = fillRows(
      'wechat_channels',
      values({ title: '字'.repeat(20), tags: ['番茄'] }),
      { title: 'user' },
      true,
    );
    expect(rows.map((r) => [r.field, r.need, isPicked(r, none)])).toEqual([
      ['title', 'over', false],
      ['summary', 'empty', true],
      ['tags', null, false],
      ['cover', 'empty', true],
    ]);
    expect(isPicked(row(rows, 'title'), new Map([['wechat_channels/title', true]]))).toBe(true);
  });

  it('leaves text with 【待補充】 to the person, though it is too long', () => {
    const long = `${'字'.repeat(20)}【待补充：几棵】`;
    const title = row(fillRows('wechat_channels', values({ title: long }), {}, true), 'title');
    expect(title).toMatchObject({ need: 'over', gaps: true });
    expect(isPicked(title, none)).toBe(false);
  });

  it('never shortens the text all platforms share unless it is ticked', () => {
    const over = values({ description: '字'.repeat(1151), tags: [] });
    const rows = fillRows('xiaohongshu', over, {}, true);
    const shared = row(rows, 'summary');
    expect(shared).toMatchObject({ own: 'description', need: 'over' });
    expect(isPicked(shared, none)).toBe(false);
    const asked = (picks: ReadonlyMap<string, boolean>) =>
      asksFor(
        rows.filter((r) => isPicked(r, picks)),
        'rev',
        null,
      ).flatMap((a) => a.own?.fields ?? []);
    expect(asked(none)).toEqual([]);
    expect(asked(new Map([[rowKey(shared), true]]))).toEqual(['description']);
    // An empty one is still filled.
    const empty = fillRows('xiaohongshu', values({ description: '' }), {}, true);
    expect(isPicked(row(empty, 'summary'), none)).toBe(true);
    // In 創作 too, for the title as for the description.
    const own = ownRows({
      title: '字'.repeat(400),
      untitled: false,
      description: over.description ?? '',
    });
    expect(own.filter((r) => isPicked(r, none))).toEqual([]);
  });

  it('cannot pick a cover without pictures, even when asked to', () => {
    const cover = row(fillRows('douyin', values(), {}, false), 'cover');
    expect(isPicked(cover, new Map([[rowKey(cover), true]]))).toBe(false);
  });

  it('has the work’s own description on 小紅書 for a 貼圖 only', () => {
    expect(fillRows('xiaohongshu', values(), {}, true).map((r) => r.field)).not.toContain(
      'summary',
    );
    expect(
      row(fillRows('xiaohongshu', values({ description: '' }), {}, true), 'summary'),
    ).toMatchObject({ own: 'description', need: 'empty', mine: false });
  });
});

describe('the requests of AI 補齊', () => {
  const all = [
    ...fillRows('xiaohongshu', values({ description: '' }), {}, true),
    ...fillRows(
      'wechat_channels',
      values({ title: '字'.repeat(20), tags: ['a'] }),
      { summary: 'user' },
      true,
    ),
    ...fillRows('douyin', values({ title: '字'.repeat(40) }), { tags: 'agent' }, true),
  ].filter((r) => r.need !== null);

  it('each keep to the contract, cover every row once, and upload at most once', () => {
    for (const from of [null, 'title', 'video'] as const) {
      const requests = asksFor(all, BASE, from).map(valid);
      const asked = requests.flatMap((r) => [
        ...(r.work_fields ?? []).map(() => 'xiaohongshu/summary'),
        ...(r.targets ?? [{ platform: r.platform, fields: r.fields ?? [] }]).flatMap((x) =>
          x.fields.map((f) => `${x.platform}/${f}`),
        ),
      ]);
      expect(asked.sort()).toEqual(all.map(rowKey).sort());
      expect(requests.filter((r) => r.analyze_video !== undefined)).toHaveLength(
        from === 'video' ? 1 : 0,
      );
      expect(requests.some((r) => r.title_only === true)).toBe(from === 'title');
    }
  });

  it('say so only for fields the person chose to have written over', () => {
    const requests = asksFor(all, BASE, null).map(valid);
    const explicit = requests.filter((r) => r.explicit === true);
    expect(explicit.map((r) => [r.platform, r.fields])).toEqual([
      ['wechat_channels', ['summary']],
      ['douyin', ['tags']],
    ]);
  });

  it('ask for the work’s own title and description together, and for each alone', () => {
    const rows = ownRows({
      title: '未命名',
      untitled: true,
      description: '',
      cover: { set: false, pickable: true },
    });
    expect(rows.map((r) => [r.field, r.own, r.need])).toEqual([
      ['title', 'title', 'empty'],
      ['summary', 'description', 'empty'],
      ['cover', null, 'empty'],
    ]);
    const texts = rows.filter((r) => r.own !== null);
    expect(asksFor(texts, BASE, null).map(valid)).toMatchObject([
      { targets: [], work_fields: ['title', 'description'], base_revision: BASE },
    ]);
    const [title] = ownRows({ title: '字'.repeat(60), untitled: false });
    if (title === undefined) throw new Error('no title row');
    expect(title.need).toBeNull();
    for (const how of ['main', 'optimize', 'shorter', 'another'] satisfies FieldHow[])
      expect(valid(askForField(title, how, BASE)).work_fields).toEqual(['title']);
  });

  it('ask for nothing when nothing is ticked', () => {
    expect(asksFor([], BASE, 'video')).toEqual([]);
  });

  it('each keep to the contract from a field’s own buttons', () => {
    const full = values({ title: '字'.repeat(40), summary: '一段', tags: ['a'] });
    for (const r of [
      ...fillRows('douyin', full, {}, true),
      ...fillRows('douyin', values({ title: '' }), {}, true),
      ...fillRows('xiaohongshu', values({ description: '描述' }), {}, true),
    ]) {
      valid(askForField(r, 'main', BASE));
      if (r.field === 'cover' || r.field === 'tags') continue;
      for (const how of ['optimize', 'shorter', 'another'] satisfies FieldHow[])
        valid(askForField(r, how, BASE));
    }
  });
});

describe('several requests as one run', () => {
  type Field = ExtractPublishDataResult['fields'][number];
  const field = (over: Partial<Field> & Pick<Field, 'field' | 'status'>): Field => ({
    reason: null,
    revision: null,
    error_code: null,
    platform: 'douyin',
    ...over,
  });

  /** A service that answers each request with the next scripted fields. */
  function harness(replies: Field[][]) {
    const sent: ExtractPublishDataRequest[] = [];
    const undone: unknown[] = [];
    const client = {
      ai: {
        extract: (_work: string, input: ExtractPublishDataRequest) => {
          const fields = replies[sent.length] ?? [];
          sent.push(input);
          const json: ExtractPublishDataResult = {
            type: 'platform_extract',
            platform: 'douyin',
            before_revision: 0,
            fields,
            cover_choice: null,
          };
          return Promise.resolve({
            job: {
              id: `job-${String(sent.length)}`,
              status: 'succeeded',
              error_code: null,
              result: { text: '', json },
            } as AiJobRecord,
          });
        },
      },
      variants: {
        undo: (_work: string, input: unknown) => {
          undone.push(input);
          return Promise.resolve({ items: [] });
        },
      },
    } as unknown as CreatorHubClient;
    const session = new ExtractSession(client, 'work-1', new AiProviders(client));
    return { session, sent, undone };
  }

  const write: FillAsk = {
    targets: [{ platform: 'douyin', fields: ['summary', 'tags'] }],
    analyzeVideo: true,
  };
  const shorten: FillAsk = {
    targets: [{ platform: 'douyin', fields: ['title'] }],
    instruction: 'shorten',
  };

  it('goes through all of them, keeps every field, and undoes the latest first', async () => {
    const { session, sent, undone } = harness([
      [
        field({ field: 'summary', status: 'written', revision: 1 }),
        field({ field: 'tags', status: 'written', revision: 2 }),
      ],
      [field({ field: 'title', status: 'written', revision: 3 })],
    ]);
    await session.fill([write, shorten], service);
    await expect.poll(() => session.snapshot.phase).toBe('done');
    expect(sent).toHaveLength(2);
    expect(session.snapshot.fields.map((f) => [f.field, f.status])).toEqual([
      ['summary', 'written'],
      ['tags', 'written'],
      ['title', 'written'],
    ]);
    await session.undoRun(() => 3);
    expect(undone).toMatchObject([
      { changes: [{ ai_job_id: 'job-2' }] },
      { changes: [{ ai_job_id: 'job-1' }] },
    ]);
  });

  it('goes on with what is left only, and never uploads again by itself', async () => {
    const { session, sent } = harness([
      [
        field({ field: 'summary', status: 'written', revision: 1 }),
        field({ field: 'tags', status: 'failed', error_code: 'rate_limited' }),
      ],
      [field({ field: 'tags', status: 'written', revision: 2 })],
    ]);
    await session.fill([write], service);
    await expect.poll(() => session.snapshot.phase).not.toBe('running');
    expect(sent[0]?.analyze_video).toEqual({ upload_confirmed: true });
    await session.resume(service, null);
    await expect.poll(() => session.snapshot.phase).toBe('done');
    expect(sent[1]).toMatchObject({ fields: ['tags'] });
    expect(sent[1]?.analyze_video).toBeUndefined();
    expect(session.snapshot.fields.every((f) => f.status === 'written')).toBe(true);
  });

  it('keeps the result of a taken field: only a failure is settled', async () => {
    const { session } = harness([
      [field({ field: 'title', status: 'failed', error_code: 'over_limit', candidate: '长一点' })],
    ]);
    await session.fill([shorten], service);
    await expect.poll(() => session.snapshot.phase).not.toBe('running');
    expect(session.snapshot.fields[0]?.candidate).toBe('长一点');
    session.settle('douyin', 'title');
    expect(session.snapshot.fields).toEqual([]);
  });
});
