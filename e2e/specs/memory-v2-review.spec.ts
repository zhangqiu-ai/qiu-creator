import { randomUUID } from 'node:crypto';
import { expect, type Page } from '@playwright/test';
import type { Turn } from '../../services/mac-server/src/memory/service.js';
import { ok } from '../../services/mac-server/test/fake-ai.js';
import { plan } from '../../services/mac-server/test/semantic-fixture.js';
import { test, type Desktop } from '../fixtures/desktop.js';
import { goTo } from '../fixtures/nav.js';

const proposal = '訪談以真實場景開頭';
const original = '以後訪談請先寫當時的情景。';
const exception = '公告不用先寫場景。';

// Supply the structured extraction at the model boundary. All decisions go through the live API.
async function prepare({ backend, page }: Desktop) {
  const project = await backend.client.projects.create({ name: '訪談專欄', color: 2 });
  const { memory } = backend;
  for (const [text, stance] of [
    [exception, 'denied'],
    [original, 'affirmed'],
  ] as const) {
    const turn: Turn = {
      ref: randomUUID(),
      channel: 'home',
      project_id: project.id,
      session_id: randomUUID(),
      text,
    };
    memory.recordSource(turn);
    memory.pipeline.reviews.propose(turn, {
      subject: '作者',
      predicate: '開頭',
      value: '場景',
      content: proposal,
      evidence: text,
      scope: 'project',
      platform: 'wechat_mp',
      disposition: 'propose',
      stance,
    });
  }
  const pending = await backend.client.memory.reviews({ status: 'pending' });
  expect(pending.items).toHaveLength(1);
  const item = pending.items[0];
  if (!item) throw new Error('Missing proposal');
  expect(item.support.map((s) => s.text)).toEqual([original]);
  expect(item.counterevidence.map((s) => s.text)).toEqual([exception]);
  expect((await backend.client.memory.list()).items).toEqual([]);
  await goTo(page, '設定');
  await page
    .getByRole('navigation', { name: '設定分類' })
    .getByRole('button', { name: '記憶與提醒' })
    .click();
  const row = page.getByRole('article', { name: proposal, exact: true });
  await expect(row).toContainText(project.name);
  await expect(row).toContainText('改前 · 無');
  await expect(row).toContainText('改後 · ' + proposal);
  await expect(page.getByText(original, { exact: true })).toHaveCount(0);
  await button(page, '查看依據與審核').click();
  await expect(row.getByText(original, { exact: true })).toBeVisible();
  await expect(row.getByText(exception, { exact: true })).toBeVisible();
  return { project, item };
}
function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true });
}

test('修改後仍待確認，只有核准的版本生效，摘要與背景整理分開設定', async ({ desktop }) => {
  const {
    page,
    backend: { client },
  } = desktop;
  const { project, item } = await prepare(desktop);
  const edited = '訪談首段先交代地點';
  await button(page, '修改提案').click();
  await page.getByRole('textbox', { name: '修改提案' }).fill(edited);
  await button(page, '儲存並重新確認').click();
  const row = page.getByRole('article', { name: edited, exact: true });
  await expect(row).toContainText('版本 2');
  expect(await client.memory.review(item.id)).toMatchObject({
    status: 'pending',
    revision: 2,
    after: edited,
  });
  expect((await client.memory.list()).items).toEqual([]);
  await button(page, '查看依據與審核').click();
  await button(page, '核准').click();
  await expect(row).toContainText('生效中');
  const state = await client.memory.list();
  expect(state.items).toMatchObject([{ content: edited, scope_id: project.id, status: 'active' }]);
  expect(state.review_count).toBe(0);
  expect(await client.memory.review(item.id)).toMatchObject({ status: 'approved', revision: 2 });
  await expect(button(page, '啟用已核准摘要')).toBeDisabled();
  await page.getByRole('combobox', { name: '整理範圍' }).click();
  await page.getByRole('option', { name: project.name, exact: true }).click();
  await button(page, '啟用語意整理').click();
  await button(page, '啟用已核准摘要').click();
  await button(page, '暫停語意整理').click();
  await expect(button(page, '繼續語意整理')).toBeVisible();
  expect(await client.memory.list()).toMatchObject({
    background: state.background,
    background_state: { project_id: project.id, semantic: true, summaries: true, paused: true },
  });
  await button(page, '停用已核准摘要').click();
  await expect(button(page, '啟用已核准摘要')).toBeEnabled();
  expect((await client.memory.list()).items).toEqual(state.items);
});

test('另一端已拒絕，舊畫面不能再核准或留下原句', async ({ desktop }) => {
  const {
    page,
    backend: { client },
  } = desktop;
  const { item } = await prepare(desktop);
  await client.memory.resolve(item.id, {
    action: 'reject',
    revision: item.revision,
    idempotency_key: randomUUID(),
  });
  await button(page, '核准').click();
  await expect(page.getByText('另一端已處理', { exact: true })).toBeVisible();
  await expect(page.getByText(original, { exact: true })).toHaveCount(0);
  await expect(button(page, '核准')).toHaveCount(0);
  expect((await client.memory.list()).items).toEqual([]);
  expect((await client.memory.review(item.id)).status).toBe('rejected');
});

test('撤回依據後拒絕舊版本，不會自動重送', async ({ desktop }) => {
  const {
    page,
    backend: { client },
  } = desktop;
  const { item } = await prepare(desktop);
  const source = item.support[0];
  if (!source) throw new Error('Missing evidence');
  await client.memory.apply({ op: 'delete_source', id: source.id });
  await button(page, '核准').click();
  await expect(page.getByText('版本或依據已變更，請重新核對。', { exact: true })).toBeVisible();
  await expect(page.getByText(original, { exact: true })).toHaveCount(0);
  expect((await client.memory.review(item.id)).status).toBe('stale');
  expect((await client.memory.list()).items).toEqual([]);
});

test('拒絕不會建立正式記憶', async ({ desktop }) => {
  const {
    page,
    backend: { client },
  } = desktop;
  const { item } = await prepare(desktop);
  await button(page, '拒絕').click();
  await expect(page.getByText('已拒絕', { exact: true })).toBeVisible();
  await expect(page.getByText(original, { exact: true })).toHaveCount(0);
  expect((await client.memory.review(item.id)).status).toBe('rejected');
  expect((await client.memory.list()).items).toEqual([]);
});

test('確認期限已過時清除候選原文，不能把過期當作另一端已處理', async ({ desktop }) => {
  const { page, backend } = desktop;
  const { item } = await prepare(desktop);
  backend.db
    .prepare('UPDATE memory_candidates SET expires_at=? WHERE id=? AND revision=?')
    .run('2000-01-01T00:00:00.000Z', item.id, item.revision);
  await button(page, '核准').click();
  await expect(page.getByText('提案已過期', { exact: true })).toBeVisible();
  await expect(page.getByText(original, { exact: true })).toHaveCount(0);
  expect((await backend.client.memory.review(item.id)).status).toBe('expired');
  expect((await backend.client.memory.list()).items).toEqual([]);
});

test('Bot 分開顯示提供與引用，單次略過不會改掉記憶模式', async ({ desktop }) => {
  const { page, backend, upstream, memoryModel } = desktop;
  const { client } = backend;
  await client.ai.setKey('anthropic', 'fake-anthropic-key');
  await client.ai.consent('anthropic', backend.ai.providerStatus('anthropic').notice.version);
  const content = '偏好以海岸風景開場';
  await client.memory.apply({ op: 'remember', scope: 'personal', content });
  const answer = (reply: string) =>
    ok(
      'anthropic',
      JSON.stringify({
        action: 'answer',
        title: '',
        markdown: '',
        reply,
        prepare: false,
        watch: false,
        platforms: [],
      }),
    );
  upstream.script('anthropic', answer('可以從旅行開始。'), answer('也可以試試另一種方式。'));
  memoryModel.plans.push(plan({ memory: 'apply', history: false }), plan({ history: false }));
  await goTo(page, 'AI 工作台');
  await page
    .getByRole('main', { name: 'AI 工作台' })
    .getByRole('button', { name: '創作 Bot', exact: true })
    .click();
  const dialog = page.getByRole('dialog', { name: '創作 Bot' });
  const input = dialog.getByRole('textbox', { name: '交辦訊息' });
  const send = dialog.getByRole('button', { name: '傳送', exact: true });
  await input.fill('給我一個開頭建議');
  await send.click();
  await expect(dialog.getByText('可以從旅行開始。', { exact: true })).toBeVisible();
  expect(JSON.stringify(upstream.seen[0]?.body)).toContain(content);
  const sources = dialog.getByRole('button', { name: '參考了 1 條記憶' });
  await sources.click();
  for (const label of ['本次提供 · 1', '本次套用 · 0', '實際引用 · 0', '為何採用'])
    await expect(dialog.getByText(label, { exact: true })).toBeVisible();
  await expect(dialog.getByText(content, { exact: true })).toHaveCount(2);
  await dialog.getByRole('button', { name: '下一次不讀不寫記憶' }).click();
  await sources.click();
  await input.fill('再給一個建議');
  await send.click();
  await expect(dialog.getByText('也可以試試另一種方式。', { exact: true })).toBeVisible();
  expect(upstream.seen).toHaveLength(2);
  expect(JSON.stringify(upstream.seen[1]?.body)).not.toContain(content);
  await expect(dialog.getByRole('combobox', { name: '記憶模式' })).toHaveText('記憶讀寫');
  await expect(dialog.getByRole('button', { name: '下次不讀不寫 · 取消' })).toHaveCount(0);
});
