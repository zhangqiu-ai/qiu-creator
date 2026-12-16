import { ApiError, rewriteOf } from '@qiu-creator/api-client';
import { AI_NOTICE_VERSION, type AiJobRecord } from '@qiu-creator/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeAiServer, ok } from './fake-ai.js';
import { authHeaders, startTestServer, type TestServer } from './helpers.js';

/**
 * QC-161 G9 用 AI 起草: `POST …/ai/rewrite` with `mode: 'draft'` writes a first
 * draft into an empty article when the job succeeds. Fake AI; temporary home.
 */

const KEY = 'sk-proj-fake-draft-0123456789';
const DRAFT = '## 為什麼是秋天\n\n楓葉在十一月最紅。\n';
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
  await s.client.ai.setKey('openai', KEY);
  await s.client.ai.consent('openai', AI_NOTICE_VERSION);
  return { s, fake };
}

async function finished(s: TestServer, id: string): Promise<AiJobRecord> {
  await s.ai.drain();
  return s.client.ai.job(id);
}

async function apiError(p: Promise<unknown>): Promise<ApiError> {
  const err: unknown = await p.catch((e: unknown) => e);
  expect(err).toBeInstanceOf(ApiError);
  return err as ApiError;
}

describe('用 AI 起草 (QC-161 G9)', () => {
  it('writes the draft into the empty article as an AI revision; the empty one can be restored', async () => {
    const { s, fake } = await start();
    const work = await s.client.works.create({ title: '京都秋天' });
    fake.script('openai', ok('openai', `\`\`\`markdown\n${DRAFT}\`\`\``, 'gpt-5.5'));
    const { job } = await s.client.ai.rewrite(work.id, {
      provider: 'openai',
      mode: 'draft',
      instruction: '寫給第一次去的人',
      base_revision: work.current_revision_id,
    });
    const done = await finished(s, job.id);
    expect(done.status).toBe('succeeded');
    const result = rewriteOf(done);
    expect(result?.draft).toMatchObject({ status: 'written', reason: null });

    const now = await s.client.works.get(work.id);
    expect(now.markdown).toBe(DRAFT);
    expect(now.current_revision_id).toBe(result?.draft?.revision_id);
    const [latest, empty] = (await s.client.works.revisions(work.id)).items;
    expect(latest).toMatchObject({
      source: 'ai_accepted',
      ai_job_id: job.id,
      parent_revision_id: work.current_revision_id,
    });
    expect(empty?.source).toBe('create');

    // The prompt has the title and the instruction, and no <原文>.
    const sent = JSON.stringify(fake.for('openai')[0]?.body);
    expect(sent).toContain('京都秋天');
    expect(sent).toContain('寫給第一次去的人');
    expect(sent).not.toContain('<原文>');

    // 一鍵恢復: back to the empty text.
    const restored = await s.client.works.restore(work.id, work.current_revision_id, {
      base_revision: now.current_revision_id,
    });
    expect(restored.markdown).toBe('');
  });

  it('drafts a work whose text is only whitespace, from the title alone', async () => {
    const { s, fake } = await start();
    const work = await s.client.works.create({ title: '京都秋天', markdown: ' \n\n\t\n' });
    fake.script('openai', ok('openai', DRAFT, 'gpt-5.5'));
    const { job } = await s.client.ai.rewrite(work.id, {
      provider: 'openai',
      mode: 'draft',
      language: 'zh-Hant',
    });
    const done = await finished(s, job.id);
    expect(rewriteOf(done)?.draft?.status).toBe('written');
    expect((await s.client.works.get(work.id)).markdown).toBe(DRAFT);
  });

  it('is in one script: a stray Traditional character in a Simplified draft is converted', async () => {
    const { s, fake } = await start();
    const work = await s.client.works.create({ title: '照片怎么归档' });
    fake.script('openai', ok('openai', '现场的取捨决定了归档的成败，`取捨` 不动。', 'gpt-5.5'));
    const { job } = await s.client.ai.rewrite(work.id, {
      provider: 'openai',
      mode: 'draft',
      language: 'zh-Hans',
    });
    await finished(s, job.id);
    expect((await s.client.works.get(work.id)).markdown.trim()).toBe(
      '现场的取舍决定了归档的成败，`取捨` 不动。',
    );
  });

  it('leaves text the user typed while it ran: skipped, user_edited', async () => {
    const { s, fake } = await start();
    const work = await s.client.works.create({ title: '京都秋天' });
    fake.script('openai', { ...ok('openai', DRAFT, 'gpt-5.5'), delayMs: 1500 });
    const { job } = await s.client.ai.rewrite(work.id, {
      provider: 'openai',
      mode: 'draft',
      language: 'zh-Hant',
    });
    // Type only once the job's request reached the AI (its reply is held).
    for (let i = 0; fake.for('openai').length < 1; i += 1) {
      if (i > 500) throw new Error('the job never asked the AI');
      await new Promise((r) => setTimeout(r, 10));
    }
    await s.client.works.patch(work.id, {
      base_revision: work.current_revision_id,
      markdown: '我自己先寫了。\n',
    });
    const done = await finished(s, job.id);
    expect(done.status).toBe('succeeded');
    expect(rewriteOf(done)?.draft).toEqual({
      status: 'skipped',
      reason: 'user_edited',
      revision_id: null,
    });
    expect((await s.client.works.get(work.id)).markdown).toBe('我自己先寫了。\n');
  });

  it('still writes when only the title changed meanwhile, keeping the new title (G9b)', async () => {
    const { s, fake } = await start();
    const work = await s.client.works.create({ title: '京都秋天' });
    fake.script('openai', { ...ok('openai', DRAFT, 'gpt-5.5'), delayMs: 1500 });
    const { job } = await s.client.ai.rewrite(work.id, {
      provider: 'openai',
      mode: 'draft',
      language: 'zh-Hant',
    });
    for (let i = 0; fake.for('openai').length < 1; i += 1) {
      if (i > 500) throw new Error('the job never asked the AI');
      await new Promise((r) => setTimeout(r, 10));
    }
    const renamed = await s.client.works.patch(work.id, {
      base_revision: work.current_revision_id,
      title: '京都的秋天',
    });
    expect(renamed.current_revision_id).not.toBe(work.current_revision_id);
    const done = await finished(s, job.id);
    const draft = rewriteOf(done)?.draft;
    expect(draft).toMatchObject({ status: 'written', reason: null });
    const now = await s.client.works.get(work.id);
    expect(now).toMatchObject({ title: '京都的秋天', markdown: DRAFT });
    expect(now.current_revision_id).toBe(draft?.revision_id);
    const [latest] = (await s.client.works.revisions(work.id)).items;
    expect(latest).toMatchObject({
      source: 'ai_accepted',
      ai_job_id: job.id,
      parent_revision_id: renamed.current_revision_id,
    });
  });

  it('refuses a work with text, a stale base, a work with no title or instruction, and non-articles', async () => {
    const { s } = await start();
    const full = await s.client.works.create({ title: '有內容', markdown: '已經寫了。\n' });
    expect(
      await apiError(s.client.ai.rewrite(full.id, { provider: 'openai', mode: 'draft' })),
    ).toMatchObject({ status: 400, code: 'draft_needs_empty_work' });

    const empty = await s.client.works.create({ title: '空的' });
    const stale = await apiError(
      s.client.ai.rewrite(empty.id, {
        provider: 'openai',
        mode: 'draft',
        base_revision: '00000000-0000-4000-8000-000000000000',
      }),
    );
    expect(stale).toMatchObject({ status: 409, code: 'revision_conflict' });

    // Titles cannot be blank through the API; an external or older work can have one.
    s.db.prepare("UPDATE works SET title = '   ' WHERE id = ?").run(empty.id);
    expect(
      await apiError(s.client.ai.rewrite(empty.id, { provider: 'openai', mode: 'draft' })),
    ).toMatchObject({ status: 400, code: 'draft_needs_title' });

    const image = await s.client.works.create({ title: '貼圖', type: 'image' });
    expect(
      await apiError(s.client.ai.rewrite(image.id, { provider: 'openai', mode: 'draft' })),
    ).toMatchObject({ status: 400, code: 'draft_needs_article' });
    // Nothing was queued.
    expect((await s.client.ai.jobs()).total).toBe(0);
  });

  it('with no title an instruction is enough', async () => {
    const { s, fake } = await start();
    const work = await s.client.works.create({ title: '暫定' });
    s.db.prepare("UPDATE works SET title = '   ' WHERE id = ?").run(work.id);
    fake.script('openai', ok('openai', DRAFT, 'gpt-5.5'));
    const { job } = await s.client.ai.rewrite(work.id, {
      provider: 'openai',
      mode: 'draft',
      instruction: '寫京都的秋天',
    });
    expect(rewriteOf(await finished(s, job.id))?.draft?.status).toBe('written');
  });

  it('takes only an instruction, and still needs consent like every AI call', async () => {
    const { s } = await start();
    const work = await s.client.works.create({ title: '京都秋天' });
    for (const body of [
      { mode: 'draft', selection: { start: 0, end: 1 } },
      { mode: 'draft', tone: '輕鬆' },
      { mode: 'polish', base_revision: work.current_revision_id },
    ]) {
      // Raw request: the client would refuse these before sending.
      const res = await fetch(`${s.baseUrl}/api/v1/works/${work.id}/ai/rewrite`, {
        method: 'POST',
        headers: authHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({ provider: 'openai', ...body }),
      });
      expect(res.status).toBe(400);
    }
    await s.client.ai.withdrawConsent('openai');
    expect(
      (await apiError(s.client.ai.rewrite(work.id, { provider: 'openai', mode: 'draft' }))).code,
    ).toBe('ai_consent_required');
  });
});
