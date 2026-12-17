import fs from 'node:fs';
import { AI_NOTICE_VERSION } from '@qiu-creator/contracts';
import { afterEach, expect, it } from 'vitest';
import { results, says, send, settled, uses } from './bot-steps.js';
import { FakeAiServer } from './fake-ai.js';
import { startTestServer, type TestServer } from './helpers.js';

let s: TestServer | undefined;
const fake = new FakeAiServer();
afterEach(async () => {
  await s?.close();
  if (s) fs.rmSync(s.home, { recursive: true, force: true });
  await fake.stop();
});

it('takes the description of an image work on 小紅書 from the work, and of others from the platform', async () => {
  await fake.start();
  s = await startTestServer({ ai: { baseUrls: fake.baseUrls(), retryBaseMs: 10, pollMs: 10 } });
  await s.client.ai.setKey('openai', 'fake-platform-text-key');
  await s.client.ai.consent('openai', AI_NOTICE_VERSION);
  const { works } = s.client;
  const full = await works.create({ title: '河岸', type: 'image', description: '三月的河岸。' });
  const bare = await works.create({ title: '山谷', type: 'image' });
  const article = await works.create({ title: '長文', markdown: '正文。' });
  const card = async (work_id: string) => {
    fake.script(
      'openai',
      uses(['platform_check', { work_id, platforms: ['xiaohongshu', 'douyin'] }]),
      says('看好了。', { cards: [{ kind: 'platforms', from: 'r1' }] }),
    );
    if (!s) throw new Error('not started');
    const task = await settled(s, await s.client.bot.send(send('這件還缺什麼')));
    const found = task.cards?.find((c) => c.kind === 'platforms');
    if (found?.kind !== 'platforms') throw new Error('no platforms card');
    return found.platforms;
  };
  const [xhs, douyin] = await card(full.id);
  expect(xhs?.summary).toBe('三月的河岸。');
  expect(xhs?.missing).not.toContain('summary');
  expect(xhs?.missing).not.toContain('body');
  expect(douyin).toMatchObject({ summary: null });
  expect(douyin?.missing).toContain('summary');
  const [empty] = await card(bare.id);
  expect(empty).toMatchObject({ summary: null });
  expect(empty?.missing).toContain('summary');
  expect(empty?.missing).not.toContain('body');
  const [long] = await card(article.id);
  expect(long).toMatchObject({ summary: null });
  expect(long?.missing).not.toContain('summary');

  const platform = { name: 'xiaohongshu', field: 'summary', filled: false };
  fake.script('openai', uses(['works_find', { platform }]), says('一件。'));
  await settled(s, await s.client.bot.send(send('小紅書哪些沒寫描述')));
  const [found] = results(fake.seen.at(-1));
  expect(found).toMatchObject({ total: 1, items: [{ id: bare.id }] });
  expect(found?.['without_description']).toContain('1 篇文章');
});
