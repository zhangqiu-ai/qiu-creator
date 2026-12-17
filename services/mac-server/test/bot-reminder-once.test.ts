import fs from 'node:fs';
import { AI_NOTICE_VERSION } from '@qiu-creator/contracts';
import { expect, it } from 'vitest';
import { says, send, settled, uses } from './bot-steps.js';
import { FakeAiServer } from './fake-ai.js';
import { startTestServer } from './helpers.js';

it('says whether a reminder rings once, to confirm and in the list', async () => {
  const fake = new FakeAiServer();
  await fake.start();
  const s = await startTestServer({
    ai: { baseUrls: fake.baseUrls(), retryBaseMs: 10, pollMs: 10 },
  });
  try {
    await s.client.ai.setKey('openai', 'fake-reminder-once-key');
    await s.client.ai.consent('openai', AI_NOTICE_VERSION);
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const wanted = [
      ['每天晚上八點提醒我寫作', { title: '寫作', repeat: 'daily', time: '20:00' }, false],
      [
        `${tomorrow} 15:00 提醒我交稿`,
        { title: '交稿', repeat: 'once', time: `${tomorrow}T15:00:00Z` },
        true,
      ],
    ] as const;
    for (const [author_words, input, once] of wanted) {
      fake.script(
        'openai',
        uses(['reminder_create', { ...input, author_words }]),
        says('請確認。'),
      );
      const task = await settled(
        s,
        await s.client.bot.send({ ...send(author_words), timezone: 'UTC' }),
      );
      expect(task.cards).toMatchObject([{ kind: 'confirmation', action: 'reminder', once }]);
      await s.client.bot.resolve(task.id, {
        confirmation_id: task.confirmation?.id ?? '',
        approve: true,
      });
    }
    fake.script(
      'openai',
      uses(['reminders_list']),
      says('都在這裡。', { cards: [{ kind: 'reminders', from: 'r1' }] }),
    );
    const { cards } = await settled(s, await s.client.bot.send(send('我有哪些提醒')));
    const list = cards?.find((c) => c.kind === 'reminders');
    if (list?.kind !== 'reminders') throw new Error('no reminders card');
    expect(Object.fromEntries(list.items.map((i) => [i.title, i.once]))).toEqual({
      寫作: false,
      交稿: true,
    });
  } finally {
    await s.close();
    fs.rmSync(s.home, { recursive: true, force: true });
    await fake.stop();
  }
});
