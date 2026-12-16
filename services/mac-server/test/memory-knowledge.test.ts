import { interpret, type DocumentQuery } from '../src/memory/semantic.js';
import { ScriptedMemory, documents, plan } from './semantic-fixture.js';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runAs } from '../src/auth/actor-context.js';
import { searchKnowledge } from '../src/memory/knowledge.js';
import { pngBytes } from './fixtures.js';
import { startTestServer, type TestServer } from './helpers.js';

describe('Bot knowledge retrieval (QC-257)', () => {
  let s: TestServer;
  const search = (text: DocumentQuery | null, project?: string) =>
    searchKnowledge(s.works, s.assets, text, project);
  const day = (offset: number) => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() + offset);
    const end = new Date(start);
    end.setDate(start.getDate() + 1);
    return { from: start.toISOString(), to: end.toISOString() };
  };
  const picture = async (filename: string, size = 12) =>
    (await s.client.assets.upload({ filename, data: await pngBytes(size, size) })).asset;

  beforeEach(async () => {
    s = await startTestServer({
      assetSearch: { ocr: { recognize: () => Promise.resolve(['遠方的紅葉與湖水']) } },
    });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await s.close();
  });

  it('does not query the library for personal memory, new drafts, negative requests or rewrites', async () => {
    const works = vi.spyOn(s.works, 'list');
    const assets = vi.spyOn(s.assets, 'list');
    for (const query of [
      '我習慣哪種標題？',
      '幫我找一下昨天的決定',
      '請寫一篇關於貓的文章',
      '圖片怎麼壓縮？',
      '不要搜尋我的素材',
      '不要引用「松林」的文章',
      '請完整改寫這篇文章',
      '找文章',
      '記住這句話「找今天的素材」',
      '幫我檢查這篇文章的文法',
      '不要幫我搜尋之前的文章',
    ]) {
      const model = new ScriptedMemory();
      model.plans.push(plan({ documents: documents('松林', 'both'), deny: ['works', 'assets'] }));
      const denied = await interpret(model, { text: query, ref: randomUUID(), channel: 'bot' });
      expect(await search(denied.documents)).toEqual([]);
    }
    expect(works).not.toHaveBeenCalled();
    expect(assets).not.toHaveBeenCalled();
  });

  it('extracts a Chinese phrase and uses local calendar weeks, not a rolling seven days', async () => {
    const now = new Date();
    const monday = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - ((now.getDay() + 6) % 7),
    );
    const last = new Date(monday);
    last.setDate(last.getDate() - 7);
    const body = '前言'.repeat(260) + 'AI 辅导的案例，附練習。' + '結尾'.repeat(300);
    const work = s.works.create({ title: '教室', markdown: body });
    const newer = s.works.create({ title: '本週', markdown: body });
    const older = s.works.create({ title: '更早', markdown: body });
    const update = s.db.prepare('UPDATE works SET updated_at = ? WHERE id = ?');
    update.run(last.toISOString(), work.id);
    update.run(monday.toISOString(), newer.id);
    update.run(new Date(last.getTime() - 1).toISOString(), older.id);
    const hits = await search(
      documents('AI 輔導', 'work', { from: last.toISOString(), to: monday.toISOString() }),
    );
    expect(hits).toMatchObject([
      {
        id: work.id,
        kind: 'work',
        title: work.title,
        revision: work.current_revision_id,
      },
    ]);
    expect(hits[0]?.excerpt).toContain('AI 辅导的案例');
    expect(hits[0]?.excerpt.length).toBeLessThanOrEqual(322);
    expect(
      (
        await search(
          documents('AI 辅导', 'work', {
            from: monday.toISOString(),
            to: new Date(monday.getTime() + 604800000).toISOString(),
          }),
        )
      ).map((h) => h.id),
    ).toEqual([newer.id]);
  });

  it('preserves topic words and tolerates missing spacing at script boundaries', async () => {
    const work = s.works.create({ title: '萬里長城', markdown: 'AI輔導試驗' });
    for (const [i, query] of [
      '幫我找之前寫過的關於萬里長城的文章',
      '請把那篇談過 AI 輔導的稿子找出來',
      '哪篇文件提到 AI 輔導？',
      '找那篇 AI輔導 的稿',
    ].entries()) {
      expect(await search(documents(i === 0 ? '萬里長城' : 'AI輔導')), query).toMatchObject([
        { id: work.id },
      ]);
    }
  });

  it('pages past newer results and limits date-only recall to three current works', async () => {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const previous = s.works.create({ title: '昨天的日記' });
    s.db
      .prepare('UPDATE works SET updated_at = ? WHERE id = ?')
      .run(yesterday.toISOString(), previous.id);
    for (let i = 0; i < 33; i++) s.works.create({ title: '今天的日記' + String(i) });
    expect(await search(documents(null, 'work', day(-1)))).toMatchObject([{ id: previous.id }]);
    expect(await search(documents(null, 'work', day(0)))).toHaveLength(3);
  });

  it('returns only current asset metadata while the index catches up', async () => {
    const photo = await picture('sample.png');
    const original = await s.client.assets.update(photo.id, {
      base_revision: photo.revision ?? 1,
      note: '舊版插圖',
    });
    await s.assets.search.drain();
    expect(await search(documents('舊版插圖', 'asset'))).toMatchObject([
      { id: photo.id, revision: String(original.revision), excerpt: '舊版插圖' },
    ]);
    const edited = await s.client.assets.update(photo.id, {
      base_revision: original.revision ?? 1,
      note: '全新插圖',
    });
    expect(await search(documents('舊版插圖', 'asset'))).toEqual([]);
    await s.assets.search.drain();
    expect(await search(documents('全新插圖', 'asset'))).toMatchObject([
      { id: photo.id, revision: String(edited.revision), excerpt: '全新插圖' },
    ]);
  });

  it('matches titles and OCR, pinyin and file text, with source revisions and asset import dates', async () => {
    const work = s.works.create({ title: '京都紅葉', markdown: '秋季行程' });
    const photo = await picture('京都紅葉.png');
    const note = (
      await s.client.assets.upload({
        filename: '旅行.md',
        data: Buffer.from('# 路線\n\n搭乘電車前往嵐山。'),
      })
    ).asset;
    await s.assets.search.drain();
    expect((await search(documents('jingduhongye', 'both'))).map((h) => h.id)).toEqual([
      work.id,
      photo.id,
    ]);
    expect(await search(documents('红叶与湖水', 'asset', day(0)))).toEqual([
      {
        id: photo.id,
        kind: 'asset',
        title: '京都紅葉.png',
        revision: String(photo.revision),
        excerpt: '遠方的紅葉與湖水',
      },
    ]);
    expect(await search(documents('紅葉', 'asset', day(-1)))).toEqual([]);
    const notes = await search(documents('電車', 'asset'));
    expect(notes).toMatchObject([{ id: note.id }]);
    expect(notes[0]?.excerpt).toContain('搭乘電車');
  });

  it('isolates owner, project and restricted agent scopes including shared asset index hits', async () => {
    const a = await s.client.projects.create({ name: '秋哥助手' });
    const b = await s.client.projects.create({ name: '秋哥助手二' });
    const mine = s.works.create({ title: '旅行日誌' });
    const one = s.works.create({ title: '旅行日誌甲', project_ids: [a.id] });
    const two = s.works.create({ title: '旅行日誌乙隱藏字樣', project_ids: [b.id] });
    const shared = await picture('旅行日誌.png');
    const privatePhoto = await picture('旅行日誌乙.png', 14);
    const free = await picture('旅行日誌散圖.png', 16);
    s.assets.link(one.id, shared.id, 'body');
    s.assets.link(two.id, shared.id, 'body');
    s.assets.link(two.id, privatePhoto.id, 'body');
    await s.assets.search.drain();
    const text = documents('旅行日誌', 'both');
    expect((await search(text)).map((h) => h.id)).toEqual([mine.id, free.id]);
    expect((await search(text, a.id)).map((h) => h.id)).toEqual([one.id, shared.id]);
    expect(await search(documents('隱藏字樣', 'asset'), a.id)).toEqual([]);
    expect(await search(text, randomUUID())).toEqual([]);
    expect(await search(text, '')).toEqual([]);
    await runAs(
      {
        kind: 'agent',
        id: randomUUID(),
        name: 'reader',
        scopes: ['read'],
        projectIds: [a.id],
        allowDirectBodyEdit: false,
      },
      async () => {
        expect(await search(text)).toEqual([]);
        expect(await search(text, b.id)).toEqual([]);
        expect((await search(text, a.id)).map((h) => h.id)).toEqual([one.id, shared.id]);
      },
    );
    await s.client.projects.remove(a.id);
    expect(await search(text, a.id)).toEqual([]);
  });

  it('excludes front-matter-only project media and unlinked AI assets even before indexing', async () => {
    const p = await s.client.projects.create({ name: '山景' });
    const work = s.works.create({ title: '剪輯', type: 'image', project_ids: [p.id] });
    const front = await picture('山景日出.png');
    const generated = await picture('山景日落.png', 13);
    s.db
      .prepare('UPDATE works SET media_index = ? WHERE id = ?')
      .run(JSON.stringify({ 'assets/front.png': front.id }), work.id);
    s.assets.recordAiSource(generated.id, {
      job_id: randomUUID(),
      candidate_index: 0,
      work_id: work.id,
      provider: 'fixture',
      model: 'fixture',
      prompt: 'private',
      purpose: 'cover',
      platform: null,
      aspect_ratio: '1:1',
      generated_at: new Date().toISOString(),
    });
    expect(await search(documents('山景', 'asset'))).toEqual([]);
    expect((await search(documents('山景', 'asset'), p.id)).map((h) => h.id)).toEqual([front.id]);
  });
  it('rechecks paraphrased document evidence and rejects stale or merely related passages', async () => {
    const model = new ScriptedMemory();
    const work = await s.client.works.create({
      title: '晚餐',
      markdown: '父親把最後的一塊餅分給妹妹。',
    });
    const query = { ...documents(null), query: '誰拿到了剩下的食物？' };
    const find = () => searchKnowledge(s.works, s.assets, query, undefined, model);
    expect((await find()).map((row) => row.id)).toEqual([work.id]);
    expect(model.requests).toEqual(['judge']);
    model.verdicts.push({
      decisions: [{ index: 0, relation: 'related_only', group: 'recipient', score: 1 }],
    });
    expect(await find()).toEqual([]);
    const send = model.generate.bind(model);
    model.generate = async (system, prompt) => {
      await s.client.works.patch(work.id, {
        base_revision: work.current_revision_id,
        markdown: '改稿。',
      });
      return send(system, prompt);
    };
    expect(await find()).toEqual([]);
  });
});
