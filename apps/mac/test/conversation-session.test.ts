import { ApiError } from '@qiu-creator/api-client';
import { AI_NOTICE_VERSION, type ConversationStreamEvent } from '@qiu-creator/contracts';
import { t } from '../src/renderer/i18n.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeAiServer, ok, streamed } from '../../../services/mac-server/test/fake-ai.js';
import { startTestServer, type TestServer } from '../../../services/mac-server/test/helpers.js';
import { AiProviders } from '../src/renderer/ai-session.js';
import { ConversationSession } from '../src/renderer/conversation-session.js';
import type { RevealSignal } from '../src/renderer/RevealLayer.js';
import { WorkSession } from '../src/renderer/work-session.js';

/**
 * 頁間 (QC-209): the panel's conversation session against a real mac-server
 * with a fake AI service; no request leaves the machine.
 */
const MARKDOWN = '# 京都秋天\n\n今年的紅葉比往年早。\n\n清水寺人很多，嵐山比較安靜。\n';
const OPENING = '今年的紅葉比往年早。';

const servers: TestServer[] = [];
const fakes: FakeAiServer[] = [];
const disposers: (() => void)[] = [];
afterEach(async () => {
  for (const d of disposers.splice(0)) d();
  for (const s of servers.splice(0)) await s.close();
  for (const f of fakes.splice(0)) await f.stop();
});

async function until(check: () => boolean, label: string): Promise<void> {
  const deadline = Date.now() + 5000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
const FRONT = '---\ntitle: 京都秋天\ntags:\n  - 京都\nslug: kyoto\n---\n\n';

/** A work of each kind whose file starts with front matter. */
async function withFrontMatter(s: TestServer, kind: 'article' | 'image' | 'video') {
  if (kind === 'article')
    return s.client.works.create({ title: '京都秋天', markdown: `${FRONT}${OPENING}\n` });
  const work = await s.client.works.create({ title: '京都秋天', type: kind });
  const { asset } = await s.client.assets.upload({ data: PIXEL, filename: 'a.png' });
  return s.client.works.patch(work.id, {
    base_revision: work.current_revision_id,
    description: OPENING,
    tags: ['京都'],
    cover: { asset_id: asset.id },
    ...(kind === 'image' ? { images: [asset.id] } : {}),
  });
}

async function open(
  what: 'article' | 'image' | 'video' | { markdown: string } = { markdown: MARKDOWN },
) {
  const fake = new FakeAiServer();
  await fake.start();
  fakes.push(fake);
  const s = await startTestServer({
    ai: { baseUrls: fake.baseUrls(), retryBaseMs: 10, pollMs: 10, timeoutMs: 5000 },
  });
  servers.push(s);
  await s.client.ai.setKey('anthropic', 'sk-fake-anthropic-0123456789abcdef');
  await s.client.ai.consent('anthropic', AI_NOTICE_VERSION);
  const work =
    typeof what === 'string'
      ? await withFrontMatter(s, what)
      : await s.client.works.create({ title: '京都秋天', markdown: what.markdown });
  const ws = new WorkSession(s.client, work, { autosaveMs: 10_000 });
  const providers = new AiProviders(s.client);
  const conversation = new ConversationSession(s.client, ws, providers);
  const signals: RevealSignal[] = [];
  conversation.subscribeReveal((sig) => signals.push(sig));
  // The SSE relay: the service's stream blocks go to the session as the main process sends them.
  const off = s.conversation.subscribe((e: ConversationStreamEvent) => {
    void conversation.onStream(e);
  });
  disposers.push(() => {
    off();
    conversation.dispose();
    ws.dispose();
  });
  await conversation.load();
  return { s, fake, work, ws, conversation, signals, providers };
}

const opening = () => {
  const start = MARKDOWN.indexOf(OPENING);
  return {
    kind: 'body' as const,
    scope: 'paragraph' as const,
    range: { start, end: start + OPENING.length },
    label: '第 1 段',
  };
};

describe('ConversationSession (QC-209)', () => {
  it('sends the selected memory scope and rotates the session after clearing the thread', async () => {
    const { s, conversation, fake, work } = await open();
    const project = await s.client.projects.create({ name: '京都', color: 1 });
    await s.client.projects.batchWorks({ work_ids: [work.id], add: [project.id] });
    const memory = {
      ...conversation.snapshot.memory,
      memory_mode: 'read_only' as const,
      project_id: project.id,
    };
    conversation.setMemory(memory);
    const send = vi.spyOn(s.client.conversation, 'send');
    fake.script('anthropic', streamed('anthropic', { chunks: ['回覆'] }));
    await conversation.send({ text: '查閱偏好', target: { kind: 'body', scope: 'full' } });
    expect(send).toHaveBeenCalledWith(work.id, expect.objectContaining(memory));
    await s.ai.drain();
    await until(() => conversation.streaming() === null, 'reply done');
    await conversation.clear();
    expect(conversation.snapshot.memory).toMatchObject({
      memory_mode: 'read_only',
      project_id: project.id,
    });
    expect(conversation.snapshot.memory.session_id).not.toBe(memory.session_id);
  });

  it('streams a quick answer into the thread and writes nothing', async () => {
    const { s, fake, work, conversation, signals } = await open();
    fake.script('anthropic', streamed('anthropic', { chunks: ['開場', '可以更短。'] }));
    expect(
      await conversation.send({ text: '開場怎麼樣？', target: { kind: 'body', scope: 'full' } }),
    ).toBe('done');
    await s.ai.drain();
    await until(() => conversation.streaming() === null, 'reply done');
    const [author, reply] = conversation.snapshot.messages;
    expect(author).toMatchObject({ role: 'author', text: '開場怎麼樣？' });
    expect(reply).toMatchObject({
      role: 'assistant',
      status: 'done',
      text: '開場可以更短。',
      result: null,
    });
    expect((await s.client.works.get(work.id)).current_revision_id).toBe(work.current_revision_id);
    // A free answer on the whole text frames the text, then ends.
    expect(signals.map((x) => x.kind)).toEqual(['send', 'end']);
  });

  it('takes a written rewrite into the editor, feeds the reveal, and restores it once', async () => {
    const { s, fake, ws, conversation, signals } = await open();
    fake.script(
      'anthropic',
      streamed('anthropic', { chunks: ['改短了。'], tool: { text: '紅葉今年早到。' } }),
    );
    await conversation.send({ text: '開場短一點', target: opening() });
    await s.ai.drain();
    await until(() => conversation.snapshot.messages.at(-1)?.result != null, 'written');
    await until(() => ws.snapshot.draft.markdown.includes('紅葉今年早到。'), 'adopted');
    const written = signals.find((x) => x.kind === 'written');
    expect(written).toMatchObject({ original: OPENING });
    if (written?.kind !== 'written') throw new Error('no written signal');
    expect(written.written.slice(written.range.start, written.range.end)).toBe('紅葉今年早到。');
    const reply = conversation.snapshot.messages.at(-1);
    if (reply === undefined) throw new Error('no reply');
    expect(conversation.canRestore(reply)).toBe(true);
    expect(await conversation.diffOf(reply)).toEqual({ before: OPENING, after: '紅葉今年早到。' });
    // ⌘Z in the text reaches this write while the text is what it left.
    expect(conversation.undoByKey()).not.toBeNull();

    expect(await conversation.restore(reply.id)).toBe('restored');
    expect(ws.snapshot.draft.markdown).toBe(MARKDOWN);
    expect(conversation.snapshot.restored.has(reply.id)).toBe(true);
    // Once: the card has no 復原 left, and ⌘Z no longer reaches it.
    expect(conversation.canRestore(reply)).toBe(false);
    expect(conversation.undoByKey()).toBeNull();
    expect(await conversation.restore(reply.id)).toBe('blocked');
  });

  it('stops a slow reply: the text so far stays, nothing is written', async () => {
    const { s, fake, work, conversation, signals } = await open();
    fake.script(
      'anthropic',
      streamed('anthropic', { chunks: ['第一段', '第二段'], pauseAfter: 3, pauseMs: 3000 }),
    );
    await conversation.send({ text: '慢慢說', target: opening() });
    await until(() => conversation.streaming()?.text === '第一段', 'first block');
    const id = conversation.streaming()?.id ?? '';
    await conversation.stop(id);
    await s.ai.drain();
    await until(
      () => conversation.snapshot.messages.find((m) => m.id === id)?.status === 'stopped',
      'stopped',
    );
    expect(conversation.snapshot.messages.find((m) => m.id === id)?.text).toBe('第一段');
    expect((await s.client.works.get(work.id)).current_revision_id).toBe(work.current_revision_id);
    expect(signals.at(-1)?.kind).toBe('end');
  });

  it('keeps a conflicting rewrite as a candidate and applies it to the current version', async () => {
    const { s, fake, work, ws, conversation } = await open();
    fake.script(
      'anthropic',
      streamed('anthropic', {
        chunks: ['好'],
        tool: { text: '新的開場。' },
        pauseAfter: 3,
        pauseMs: 500,
      }),
    );
    await conversation.send({ text: '改開場', target: opening() });
    await until(() => conversation.streaming()?.text === '好', 'reply started');
    // The author changes the opening meanwhile (another window): the write is refused.
    const mine = await s.client.works.patch(work.id, {
      base_revision: work.current_revision_id,
      markdown: MARKDOWN.replace(OPENING, '今年的紅葉比往年早很多。'),
    });
    await s.ai.drain();
    await until(() => conversation.snapshot.messages.at(-1)?.status === 'conflict', 'conflict');
    const reply = conversation.snapshot.messages.at(-1);
    if (reply === undefined) throw new Error('no reply');
    expect(reply.conflict?.candidate).toBe('新的開場。');
    expect((await s.client.works.get(work.id)).current_revision_id).toBe(mine.current_revision_id);

    await ws.remoteRevision(mine.current_revision_id, 'edit');
    await until(() => ws.snapshot.baseRevision === mine.current_revision_id, 'took the edit');
    expect(await conversation.applyCandidate(reply.id)).toBe('done');
    const now = await s.client.works.get(work.id);
    expect(now.markdown).toBe(MARKDOWN.replace(OPENING, '新的開場。'));
    expect(conversation.snapshot.applied.has(reply.id)).toBe(true);
  });

  describe.each(['article', 'image', 'video'] as const)(
    'the whole text of a work with front matter (%s, QC-268)',
    (kind) => {
      const full = { kind: 'body' as const, scope: 'full' as const };
      const front = (markdown: string) => markdown.slice(0, markdown.indexOf(OPENING));

      it('compares and reveals the text alone', async () => {
        const { s, fake, work, conversation, signals } = await open(kind);
        fake.script(
          'anthropic',
          streamed('anthropic', { chunks: ['好'], tool: { text: '紅葉今年早到。' } }),
        );
        await conversation.send({ text: '改短', target: full });
        await s.ai.drain();
        await until(() => conversation.snapshot.messages.at(-1)?.result != null, 'written');
        await until(() => signals.some((x) => x.kind === 'written'), 'revealed');
        const reply = conversation.snapshot.messages.at(-1);
        if (reply === undefined) throw new Error('no reply');
        const diff = await conversation.diffOf(reply);
        expect(diff?.before.trim()).toBe(OPENING);
        expect(diff?.after.trim()).toBe('紅葉今年早到。');
        const signal = signals.find((x) => x.kind === 'written');
        if (signal?.kind !== 'written') throw new Error('no signal');
        expect(signal.original.trim()).toBe(OPENING);
        expect(signal.written.slice(signal.range.start, signal.range.end).trim()).toBe(
          '紅葉今年早到。',
        );
        expect(
          (await s.client.works.get(work.id)).markdown.startsWith(front(work.markdown).trim()),
        ).toBe(true);
      });

      it('keeps the front matter when a refused rewrite is applied', async () => {
        const { s, fake, work, ws, conversation } = await open(kind);
        fake.script(
          'anthropic',
          streamed('anthropic', {
            chunks: ['好'],
            tool: { text: '新的全文。' },
            pauseAfter: 3,
            pauseMs: 500,
          }),
        );
        await conversation.send({ text: '改寫', target: full });
        await until(() => conversation.streaming()?.text === '好', 'reply started');
        const typed = `${OPENING}我補一句。`;
        const mine = await s.client.works.patch(work.id, {
          base_revision: work.current_revision_id,
          ...(kind === 'article'
            ? { markdown: work.markdown.replace(OPENING, typed) }
            : { description: typed }),
        });
        await s.ai.drain();
        await until(() => conversation.snapshot.messages.at(-1)?.status === 'conflict', 'conflict');
        await ws.remoteRevision(mine.current_revision_id, 'edit');
        await until(() => ws.snapshot.baseRevision === mine.current_revision_id, 'took the edit');
        const reply = conversation.snapshot.messages.at(-1);
        if (reply === undefined) throw new Error('no reply');
        expect(await conversation.applyCandidate(reply.id)).toBe('done');
        const now = await s.client.works.get(work.id);
        expect(now.markdown).toContain('新的全文。');
        expect(now.markdown).not.toContain('我補一句');
        expect(now.markdown.split('新的全文。')[0]?.trim()).toBe(front(mine.markdown).trim());
        expect(now.tags).toEqual(mine.tags);
        expect(now.media?.images).toEqual(mine.media?.images);
        expect(now.media?.cover).toEqual(mine.media?.cover);
      });
    },
  );

  it('applies a kept rewrite of an article to its text, never to its front matter', async () => {
    const front = '---\ncover: assets/a.png\ntags: [楓葉]\n---\n';
    const { s, fake, work, conversation } = await open({
      markdown: `${front}\n楓葉紅了很多，見 https://example.com/maple 。\n`,
    });
    // It loses the link twice, so the service keeps it as a candidate.
    const lost = streamed('anthropic', { chunks: ['楓葉紅了。'] });
    fake.script('anthropic', lost, lost);
    await conversation.send({
      text: '',
      command: { name: 'shorten' },
      target: { kind: 'body', scope: 'full' },
    });
    await s.ai.drain();
    await until(() => conversation.snapshot.messages.at(-1)?.status === 'conflict', 'conflict');
    const reply = conversation.snapshot.messages.at(-1);
    expect(reply?.conflict?.references?.missing).toEqual(['https://example.com/maple']);
    expect(await conversation.applyCandidate(reply?.id ?? '')).toBe('done');
    expect((await s.client.works.get(work.id)).markdown).toBe(`${front}\n楓葉紅了。\n`);
  });

  it('writes a platform title for a variant target and undoes it', async () => {
    const { s, fake, work, conversation } = await open();
    await s.client.variants.patch(work.id, 'xiaohongshu', {
      base_revision: 0,
      title: '京都秋天的紅葉之旅',
    });
    fake.script('anthropic', streamed('anthropic', { chunks: ['京都紅葉', '早到了'] }));
    await conversation.send({
      text: '',
      command: { name: 'shorten' },
      target: { kind: 'variant', platform: 'xiaohongshu', field: 'title' },
    });
    await s.ai.drain();
    await until(() => conversation.snapshot.messages.at(-1)?.result != null, 'written');
    const reply = conversation.snapshot.messages.at(-1);
    if (reply === undefined) throw new Error('no reply');
    expect(reply.result).toMatchObject({
      kind: 'variant',
      platform: 'xiaohongshu',
      field: 'title',
    });
    expect((await s.client.variants.get(work.id, 'xiaohongshu')).title).toBe('京都紅葉早到了');
    expect(await conversation.diffOf(reply)).toEqual({
      before: '京都秋天的紅葉之旅',
      after: '京都紅葉早到了',
    });
    expect(await conversation.restore(reply.id)).toBe('restored');
    expect((await s.client.variants.get(work.id, 'xiaohongshu')).title).toBe('京都秋天的紅葉之旅');
  });

  it('lists what a fill wrote on two platforms and takes both back, keeping a later change (QC-268)', async () => {
    const { s, fake, work, conversation } = await open();
    fake.script(
      'anthropic',
      // The words alone do not settle it: the model is asked first.
      ok('anthropic', '{"change_now":"yes"}'),
      streamed('anthropic', {
        chunks: [],
        tool: {
          targets: [
            { platform: 'douyin', fields: ['summary', 'tags'] },
            { platform: 'wechat_channels', fields: ['summary', 'tags'] },
          ],
          work_fields: [],
          only_empty: false,
          title_only: false,
        },
        toolName: 'fill_platforms',
      }),
      ok(
        'anthropic',
        JSON.stringify({
          douyin: { summary: '抖音的描述', tags: ['京都', '紅葉'] },
          wechat_channels: { summary: '視頻號的描述', tags: ['旅行'] },
        }),
      ),
    );
    await conversation.send({ text: '兩個平台都填', target: { kind: 'body', scope: 'full' } });
    await s.ai.drain();
    await until(() => conversation.snapshot.messages.at(-1)?.result != null, 'filled');
    const reply = conversation.snapshot.messages.at(-1);
    if (reply === undefined) throw new Error('no reply');
    expect(await conversation.filledOf(reply)).toEqual(
      expect.arrayContaining([
        { platform: 'douyin', field: 'summary', text: '抖音的描述' },
        { platform: 'douyin', field: 'tags', text: '#京都 #紅葉' },
        { platform: 'wechat_channels', field: 'summary', text: '視頻號的描述' },
        { platform: 'wechat_channels', field: 'tags', text: '#旅行' },
      ]),
    );
    const mine = await s.client.variants.get(work.id, 'douyin');
    await s.client.variants.patch(work.id, 'douyin', {
      base_revision: mine.revision,
      summary: '我改過的描述',
    });
    expect(await conversation.restore(reply.id)).toBe('restored');
    expect(await s.client.variants.get(work.id, 'douyin')).toMatchObject({
      summary: '我改過的描述',
      tags: [],
    });
    expect(await s.client.variants.get(work.id, 'wechat_channels')).toMatchObject({
      summary: null,
      tags: [],
    });
    expect(conversation.canRestore(reply)).toBe(false);
  });

  it('lists and takes back the work’s own title, unless the work changed since (QC-268)', async () => {
    const { s, fake, work, ws, conversation } = await open();
    const ask = async (title: string) => {
      fake.script(
        'anthropic',
        streamed('anthropic', {
          chunks: [],
          tool: { targets: [], work_fields: ['title'], only_empty: false, title_only: false },
          toolName: 'fill_platforms',
        }),
        ok('anthropic', JSON.stringify({ work: { title } })),
      );
      const before = conversation.snapshot.messages.length;
      await conversation.send({ text: '換個標題', target: { kind: 'body', scope: 'full' } });
      await s.ai.drain();
      await until(
        () =>
          conversation.snapshot.messages.length > before &&
          conversation.snapshot.messages.at(-1)?.result != null,
        'filled',
      );
      const reply = conversation.snapshot.messages.at(-1);
      if (reply === undefined) throw new Error('no reply');
      expect(await conversation.filledOf(reply)).toEqual([
        { platform: null, field: 'title', text: title },
      ]);
      await ws.reloadFromServer();
      return reply;
    };
    const first = await ask('京都紅葉提早了');
    expect(await conversation.restore(first.id)).toBe('restored');
    expect(await s.client.works.get(work.id)).toMatchObject({
      title: '京都秋天',
      markdown: MARKDOWN,
    });

    const second = await ask('今年的京都紅葉');
    ws.edit({ markdown: `${MARKDOWN}\n後來補的一段。\n` });
    await conversation.restore(second.id);
    const now = await s.client.works.get(work.id);
    expect(now.title).toBe('今年的京都紅葉');
    expect(now.markdown).toContain('後來補的一段。');
    expect(conversation.snapshot.notice).toContain('保留你的版本');
  });

  it('says what is missing instead of sending without a ready provider', async () => {
    const { s, work, conversation, providers } = await open();
    await s.client.ai.deleteKey('anthropic');
    providers.invalidate();
    expect(await conversation.send({ text: '在嗎', target: { kind: 'body', scope: 'full' } })).toBe(
      'blocked',
    );
    expect(conversation.snapshot.block).toBe('key');
    expect((await s.client.conversation.list(work.id)).items).toEqual([]);
  });

  it('explains when the local service is too old for conversation routes (QC-217)', async () => {
    const { s, ws, providers } = await open();
    const route404 = (method: string, path: string) => {
      const msg = `Route ${method}:${path} not found`;
      return new ApiError(404, { error: { code: 'not_found', message: msg } }, msg);
    };
    s.client.conversation.list = () =>
      Promise.reject(route404('GET', '/api/v1/works/w/conversation'));
    s.client.conversation.send = () =>
      Promise.reject(route404('POST', '/api/v1/works/w/conversation/messages'));
    const fresh = new ConversationSession(s.client, ws, providers);
    disposers.push(() => {
      fresh.dispose();
    });
    await fresh.load();
    expect(fresh.snapshot.notice).toBe(t('yejian.serviceOutdated'));
    fresh.dismissNotice();
    expect(await fresh.send({ text: '在嗎', target: { kind: 'body', scope: 'full' } })).toBe(
      'blocked',
    );
    expect(fresh.snapshot.notice).toBe(t('yejian.serviceOutdated'));
  });
});
