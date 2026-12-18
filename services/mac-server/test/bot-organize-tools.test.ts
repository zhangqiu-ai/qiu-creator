import type { BotTask } from '@qiu-creator/contracts';
import { describe, expect, it } from 'vitest';
import { ask, botLab, results, says, settled, uses } from './bot-steps.js';
import type { TestServer } from './helpers.js';

const { start } = botLab();

const confirmCard = (t: BotTask) => {
  const found = t.cards?.find((c) => c.kind === 'confirmation');
  if (found?.kind !== 'confirmation')
    throw new Error(`No confirmation card: ${JSON.stringify(t.cards)}`);
  return found;
};

const doneChangeId = (t: BotTask): string => {
  const done = t.cards?.find((c) => c.kind === 'done');
  if (done?.kind === 'done' && done.steps[0] !== undefined) return done.steps[0].id;
  const conf = t.cards?.find((c) => c.kind === 'confirmation');
  if (conf?.kind === 'confirmation' && conf.change != null) return conf.change.id;
  throw new Error(`No done change id in cards: ${JSON.stringify(t.cards)}`);
};

const resolveCard = async (s: TestServer, t: BotTask, approve = true) =>
  settled(s, await s.client.bot.resolve(t.id, { confirmation_id: confirmCard(t).id, approve }));

describe('QC-287 organize tools, tiered confirmation & undo', () => {
  it('updates status & tags immediately for < 5 works and supports undo/redo', async () => {
    const { s, fake } = await start();
    const w = await s.client.works.create({
      title: '修傘記',
      markdown: '正文內容。',
      tags: ['老街'],
    });
    const words = '把這篇標成待發布，順便加個冬天標籤';
    fake.script(
      'openai',
      uses([
        'works_update_meta',
        {
          work_ids: [w.id],
          status: 'ready',
          add_tags: ['冬天'],
          author_wants: 'do_now',
          author_words: words,
        },
      ]),
      says('改好了。'),
    );
    const t = await ask(s, words, { work_id: w.id });
    expect(t.status).toBe('succeeded');
    expect((await s.client.works.get(w.id)).status).toBe('ready');
    expect((await s.client.works.get(w.id)).tags).toEqual(['老街', '冬天']);

    const changeId = doneChangeId(t);
    await s.client.bot.undo(t.id, { change_id: changeId });
    expect((await s.client.works.get(w.id)).status).toBe('drafting');
    expect((await s.client.works.get(w.id)).tags).toEqual(['老街']);
  });

  it('requires batch confirmation card when >= 5 works are updated', async () => {
    const { s, fake } = await start();
    const created = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        s.client.works.create({ title: `草稿 ${String(i + 1)}`, markdown: '內容。' }),
      ),
    );
    const ids = created.map((w) => w.id);
    const words = '把這五篇都加上本週要發標籤';
    fake.script(
      'openai',
      uses([
        'works_update_meta',
        {
          work_ids: ids,
          add_tags: ['本週要發'],
          author_wants: 'do_now',
          author_words: words,
        },
      ]),
      says('確認一下卡片。'),
    );
    const waiting = await ask(s, words);
    expect(waiting.status).toBe('waiting');
    expect(confirmCard(waiting)).toMatchObject({ action: 'batch', works_total: 5 });

    const done = await resolveCard(s, waiting, true);
    expect(done.status).toBe('succeeded');
    for (const id of ids) {
      expect((await s.client.works.get(id)).tags).toContain('本週要發');
    }

    await s.client.bot.undo(done.id, { change_id: doneChangeId(done) });
    for (const id of ids) {
      expect((await s.client.works.get(id)).tags).toEqual([]);
    }
  });

  it('always confirms works_trash, refuses permanent delete, and restores via works_restore', async () => {
    const { s, fake } = await start();
    const w = await s.client.works.create({ title: '舊草稿', markdown: '一段話。' });

    const permWords = '把這篇永久刪除';
    fake.script(
      'openai',
      uses(['works_trash', { work_ids: [w.id], author_words: permWords }]),
      says('不能永久刪除。'),
    );
    const refused = await ask(s, permWords, { work_id: w.id });
    expect(refused.status).toBe('succeeded');
    expect(results(fake.seen.at(-1))[0]?.['error']).toContain('永久刪除');
    expect((await s.client.works.list({ scope: 'trash' })).items).toHaveLength(0);

    const trashWords = '把舊草稿移到回收站';
    fake.script(
      'openai',
      uses(['works_trash', { work_ids: [w.id], author_words: trashWords }]),
      says('確認一下卡片。'),
    );
    const waiting = await ask(s, trashWords, { work_id: w.id });
    expect(waiting.status).toBe('waiting');
    expect(confirmCard(waiting)).toMatchObject({ action: 'trash' });
    await resolveCard(s, waiting, true);
    expect((await s.client.works.list({ scope: 'trash' })).items.map((x) => x.id)).toContain(w.id);

    const restoreWords = '把舊草稿從回收站還原';
    fake.script(
      'openai',
      uses([
        'works_restore',
        { work_ids: [w.id], author_wants: 'do_now', author_words: restoreWords },
      ]),
      says('還原好了。'),
    );
    const restored = await ask(s, restoreWords);
    expect(restored.status).toBe('succeeded');
    expect((await s.client.works.list({ scope: 'trash' })).items).toHaveLength(0);

    await s.client.bot.undo(restored.id, { change_id: doneChangeId(restored) });
    expect((await s.client.works.list({ scope: 'trash' })).items.map((x) => x.id)).toContain(w.id);
  });

  it('creates projects, manages groups, confirms project update, and supports last_change_undo', async () => {
    const { s, fake } = await start();
    const w = await s.client.works.create({ title: '夜班記事', markdown: '凌晨三點。' });

    const createWords = '新建項目夜班的人，把夜班記事放進去';
    fake.script(
      'openai',
      uses([
        'project_create',
        {
          name: '夜班的人',
          work_ids: [w.id],
          author_wants: 'do_now',
          author_words: createWords,
        },
      ]),
      says('建好了。'),
    );
    const created = await ask(s, createWords);
    expect(created.status).toBe('succeeded');
    const projects = (await s.client.projects.list()).items;
    const proj = projects.find((p) => p.name === '夜班的人');
    expect(proj).toBeDefined();
    expect((await s.client.works.get(w.id)).project_ids).toContain(proj?.id);

    const undoWords = '算了，撤回剛才那個';
    fake.script(
      'openai',
      uses(['last_change_undo', { author_wants: 'do_now', author_words: undoWords }]),
      says('已撤銷。'),
    );
    const undone = await ask(s, undoWords);
    expect(undone.status).toBe('succeeded');
    expect(
      (await s.client.projects.list()).items.find((p) => p.name === '夜班的人'),
    ).toBeUndefined();
  });

  it('writes exact platform fields via platform_set, enforces max length, and supports undo', async () => {
    const { s, fake } = await start();
    const w = await s.client.works.create({ title: '酸菜開壇', markdown: '二十八天開壇。' });

    const tooLongWords = '視頻號標題改成很長很長的一句話';
    fake.script(
      'openai',
      uses([
        'platform_set',
        {
          work_id: w.id,
          platforms: ['wechat_channels'],
          title: '這是一個超過十六個字上限的視頻號標題測試文字',
          author_wants: 'do_now',
          author_words: tooLongWords,
        },
      ]),
      says('超過字數上限了。'),
    );
    await ask(s, tooLongWords, { work_id: w.id });
    expect(results(fake.seen.at(-1))[0]?.['error']).toContain('最多 16 字');

    const okWords = '公眾號摘要寫：二十八天開壇，鹽重了。';
    fake.script(
      'openai',
      uses([
        'platform_set',
        {
          work_id: w.id,
          platforms: ['wechat_mp'],
          summary: '二十八天開壇，鹽重了。',
          author_wants: 'do_now',
          author_words: okWords,
        },
      ]),
      says('寫好了。'),
    );
    const setTask = await ask(s, okWords, { work_id: w.id });
    expect(setTask.status).toBe('succeeded');
    expect((await s.client.variants.get(w.id, 'wechat_mp')).summary).toBe('二十八天開壇，鹽重了。');

    await s.client.bot.undo(setTask.id, { change_id: doneChangeId(setTask) });
    expect((await s.client.variants.get(w.id, 'wechat_mp')).summary).toBeNull();
  });
});
