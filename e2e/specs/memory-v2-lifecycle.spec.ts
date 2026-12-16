import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { createClient, type CreatorHubClient } from '../../packages/api-client/src/index.js';
import { AI_NOTICE_VERSION } from '../../packages/contracts/src/index.js';
import { FakeAiServer, ok } from '../../services/mac-server/test/fake-ai.js';
import { startTestServer } from '../../services/mac-server/test/helpers.js';
import { ScriptedMemory, plan } from '../../services/mac-server/test/semantic-fixture.js';

test('配對手機交辦，Mac 核對提取及摘要，另一次提問僅使用獲准版本，忘記後撤回引用', async () => {
  const model = new ScriptedMemory();
  const upstream = new FakeAiServer();
  await upstream.start();
  try {
    const backend = await startTestServer({
      memoryModel: model,
      ai: { baseUrls: upstream.baseUrls(), pollMs: 10 },
    });
    try {
      const { client: mac, baseUrl } = backend;
      const { code } = await mac.devices.createPairCode();
      const { token } = await createClient({ baseUrl, token: '' }).devices.pair({
        code,
        device_name: '合成測試手機',
        platform: 'ios',
      });
      const phone = createClient({ baseUrl, token });
      await mac.ai.setKey('openai', 'fake-memory-end-to-end');
      await mac.ai.consent('openai', AI_NOTICE_VERSION);
      const project = await mac.projects.create({ name: '採訪專欄', color: 2 });
      const settings = (await mac.memory.list()).background_state;
      if (!settings) throw new Error('Missing review settings');
      await mac.memory.apply({
        op: 'review_settings',
        ...settings,
        project_id: project.id,
        semantic: true,
        summaries: true,
        paused: false,
      });
      const original = '我寫這個專欄的公眾號作品時，習慣先記下當事人的難處。';
      const summary = '首段以當事人的困境引入。';
      model.claims.push([
        {
          subject: '作者',
          predicate: 'intro',
          value: 'challenge',
          platform: 'wechat_mp',
          disposition: 'propose',
          content: '公眾號開頭先交代難處',
          scope: 'project',
          stance: 'affirmed',
          evidence: original,
        },
      ]);
      model.outputs.push({
        operation: 'summary',
        sentences: [summary],
        reason: '作者明確說明寫作習慣',
      });
      const ask = async (client: CreatorHubClient, text: string, apply = false) => {
        model.plans.push(
          plan({
            memory: apply ? 'apply' : 'none',
            platform: 'wechat_mp',
            summary: apply,
            history: false,
          }),
        );
        upstream.script(
          'openai',
          ok(
            'openai',
            JSON.stringify({
              action: 'answer',
              reply: '已收到',
              title: '',
              markdown: '',
              prepare: false,
              watch: false,
              platforms: [],
            }),
          ),
        );
        const task = await client.bot.send({
          idempotency_key: randomUUID(),
          text,
          provider: 'openai',
          project_id: project.id,
        });
        await expect
          .poll(
            async () => (await client.bot.list()).items.find((row) => row.id === task.id)?.status,
          )
          .toBe('succeeded');
        return task.id;
      };
      await ask(phone, original);
      const approve = async (client: CreatorHubClient, kind: 'item' | 'summary') => {
        await mac.memory.apply({ op: 'consolidate' });
        const next = async () => (await client.memory.reviews({ status: 'pending' })).items[0];
        await expect.poll(async () => !!(await next())).toBe(true);
        const item = await next();
        if (!item) throw new Error('Missing candidate');
        expect(item.support.map((row) => row.text)).toContain(original);
        if (kind === 'summary') expect(item.operation).toBe('summary');
        else expect((await phone.memory.list()).items).toEqual([]);
        return client.memory.resolve(item.id, {
          action: 'approve',
          idempotency_key: randomUUID(),
          revision: item.revision,
        });
      };
      const accepted = await approve(mac, 'item');
      await approve(phone, 'summary');
      const query = '請依訂閱號一貫的起筆方式構思下一篇';
      const id = await ask(phone, query, true);
      const { supplied } = await mac.memory.uses(id);
      expect(supplied[0]?.id).toBe(accepted.item_id);
      expect(supplied[0]?.sentences).toContain(summary);
      expect(JSON.stringify(upstream.seen.at(-1)?.body)).toContain(summary);
      const current = (await mac.memory.list()).items.find((row) => row.id === accepted.item_id);
      if (!current) throw new Error('Approved item missing');
      await mac.memory.apply({ op: 'forget', id: current.id, revision: current.revision });
      expect((await phone.bot.list()).items.find((row) => row.id === id)?.memory_used).toEqual([]);
      await ask(phone, query, true);
      const body = JSON.stringify(upstream.seen.at(-1)?.body);
      expect(body).not.toContain(summary);
      expect(body).not.toContain(current.content);
      expect(body).not.toContain(original);
    } finally {
      await backend.close();
    }
  } finally {
    await upstream.stop();
  }
});
