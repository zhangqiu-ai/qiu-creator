import { AI_NOTICE_VERSION, type Prompt } from '@qiu-creator/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeAiServer, ok } from '../../../services/mac-server/test/fake-ai.js';
import { startTestServer, type TestServer } from '../../../services/mac-server/test/helpers.js';
import { AiLibrary } from '../src/renderer/ai-library.js';
import { PromptAi, promptHistory, type PromptRequest } from '../src/renderer/prompt-ai.js';
import { emptyDraft } from '../src/renderer/prompts-page.js';

/* AI on the Prompt page (QC-144) against a real service and a fake provider. */

const servers: TestServer[] = [];
const fakes: FakeAiServer[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) await s.close();
  for (const f of fakes.splice(0)) await f.stop();
});

async function start() {
  const fake = new FakeAiServer();
  await fake.start();
  fakes.push(fake);
  const s = await startTestServer({
    ai: { baseUrls: fake.baseUrls(), retryBaseMs: 10, pollMs: 10, timeoutMs: 2000 },
  });
  servers.push(s);
  await s.client.ai.setKey('openai', 'sk-proj-fake-prompts-0123456789');
  await s.client.ai.consent('openai', AI_NOTICE_VERSION);
  const library = new AiLibrary(s.client);
  const ai = new PromptAi(s.client, library, 10);
  const custom = async () => (await s.client.ai.prompts.list()).items.filter((p) => !p.builtin);
  const only = async (): Promise<Prompt> => {
    const [first, ...rest] = await custom();
    if (first === undefined || rest.length > 0) throw new Error('expected one prompt');
    return first;
  };
  const reply = (content: string) => {
    fake.script(
      'openai',
      ok('openai', JSON.stringify({ name: 'AI 取的名字', scene: 'full', content }), 'gpt-5.5'),
    );
  };
  const settled = () =>
    vi.waitFor(() => {
      expect(ai.getSnapshot().running).toBeNull();
    });
  const ask = async (over: Partial<PromptRequest> = {}) => {
    const against = over.against ?? null;
    await ai.ask({
      target: against?.id ?? 'draft:1',
      against,
      draft: emptyDraft(),
      description: '寫短一點',
      placeholderName: false,
      ...over,
    });
  };
  return { s, fake, ai, custom, only, reply, settled, ask };
}

describe('PromptAi (QC-144)', () => {
  it('writes a new prompt straight away, and 撤銷 removes it and brings the draft back', async () => {
    const t = await start();
    t.reply('把 {全文} 縮短。');
    const draft = { ...emptyDraft(), group: '公眾號' };
    await t.ask({ draft });
    expect(t.ai.getSnapshot().running).toBe('draft:1');
    await t.settled();
    const made = await t.only();
    expect(made).toMatchObject({
      name: 'AI 取的名字',
      content: '把 {全文} 縮短。',
      group: '公眾號',
    });
    expect(t.ai.getSnapshot().write).toMatchObject({ kind: 'ai', model: 'gpt-5.5' });
    expect(t.ai.getSnapshot().editor).toMatchObject({ from: 'draft:1', prompt: { id: made.id } });

    await t.ai.undo();
    expect(await t.custom()).toEqual([]);
    expect(t.ai.getSnapshot().write).toBeNull();
    expect(t.ai.getSnapshot().editor).toMatchObject({ from: made.id, target: 'draft:1', draft });
  });

  it('keeps what each rewrite replaced, to undo or to restore later', async () => {
    const t = await start();
    const first = await t.s.client.ai.prompts.create({ name: '縮短', content: '第一版' });
    t.reply('第二版');
    await t.ask({ against: first });
    await t.settled();
    const second = await t.only();
    // The person's name for it stays.
    expect(second).toMatchObject({ name: '縮短', content: '第二版', scene: 'full', revision: 2 });
    await t.ai.undo();
    expect(await t.only()).toMatchObject({ content: '第一版', scene: first.scene, revision: 3 });

    t.reply('第三版');
    await t.ask({ against: await t.only() });
    await t.settled();
    const history = await promptHistory(t.s.client, first.id);
    expect(history.map((e) => e.before.content)).toEqual(['第一版', '第一版']);
    expect(await promptHistory(t.s.client, 'nothing')).toEqual([]);

    const [entry] = history;
    if (entry === undefined) throw new Error('no history');
    await t.ai.restore(await t.only(), entry.before);
    expect((await t.only()).content).toBe('第一版');
    expect(t.ai.getSnapshot().write).toMatchObject({ kind: 'restore' });
    await t.ai.undo();
    expect((await t.only()).content).toBe('第三版');
  });

  it('replaces a name that was only made up to save under', async () => {
    const t = await start();
    const unnamed = await t.s.client.ai.prompts.create({ name: '未命名指令', content: '縮短' });
    t.reply('把 {全文} 縮短。');
    await t.ask({ against: unnamed, placeholderName: true });
    await t.settled();
    expect((await t.only()).name).toBe('AI 取的名字');
  });

  it('writes nothing over a change made meanwhile, nor undoes past one', async () => {
    const t = await start();
    const first = await t.s.client.ai.prompts.create({ name: '縮短', content: '第一版' });
    t.reply('第二版');
    await t.ask({ against: first });
    await t.s.client.ai.prompts.patch(first.id, { base_revision: 1, content: '別處的版本' });
    await t.settled();
    expect((await t.only()).content).toBe('別處的版本');
    expect(t.ai.getSnapshot()).toMatchObject({ write: null, problem: { kind: 'conflict' } });

    t.reply('第三版');
    await t.ask({ against: await t.only() });
    await t.settled();
    const written = await t.only();
    await t.s.client.ai.prompts.patch(first.id, {
      base_revision: written.revision,
      content: '之後又改',
    });
    await t.ai.undo();
    expect((await t.only()).content).toBe('之後又改');
    expect(t.ai.getSnapshot()).toMatchObject({
      running: null,
      write: null,
      problem: { kind: 'undo_conflict' },
    });
  });

  it('keeps a new prompt that was changed after the AI made it', async () => {
    const t = await start();
    t.reply('第一版');
    await t.ask();
    await t.settled();
    const made = await t.only();
    await t.s.client.ai.prompts.patch(made.id, { base_revision: 1, content: '改過' });
    await t.ai.undo();
    expect((await t.only()).content).toBe('改過');
    expect(t.ai.getSnapshot().problem?.kind).toBe('undo_conflict');
  });

  it('says a reply it cannot use failed, and takes one request at a time', async () => {
    const t = await start();
    const first = await t.s.client.ai.prompts.create({ name: '縮短', content: '第一版' });
    t.fake.script('openai', ok('openai', '不是 JSON', 'gpt-5.5'));
    await t.ask({ against: first });
    await t.ask({ against: first, target: 'other' });
    expect(t.ai.getSnapshot().running).toBe(first.id);
    await t.settled();
    expect(t.ai.getSnapshot().problem).toMatchObject({ target: first.id, kind: 'failed' });
    expect((await t.only()).content).toBe('第一版');
    expect((await t.s.client.ai.jobs()).total).toBe(1);
  });
});
