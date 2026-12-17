import { expect, type Locator, type Page } from '@playwright/test';
import { createClient, type FetchLike } from '../../packages/api-client/src/index.js';
import { fail, streamed } from '../../services/mac-server/test/fake-ai.js';
import { test, type Desktop } from '../fixtures/desktop.js';
import { goTo } from '../fixtures/nav.js';

async function pairPhone({ backend }: Desktop, transport?: FetchLike) {
  const { baseUrl, client } = backend;
  const { code } = await client.devices.createPairCode();
  const paired = await createClient({ baseUrl, token: '' }).devices.pair({
    code,
    device_name: 'Creator Bot iPhone',
    platform: 'ios',
  });
  return createClient({ baseUrl, token: paired.token, fetch: transport });
}

const watchText = '持續追蹤公眾號的發布檢查';
const countText = '有幾篇文章';

async function enableFakeAI({ backend }: Desktop) {
  await backend.client.ai.setKey('anthropic', 'fake-anthropic-key');
  await backend.client.ai.consent(
    'anthropic',
    backend.ai.providerStatus('anthropic').notice.version,
  );
}

/** One step of the Bot's loop: what the scripted model calls, or says. */
const uses = (name: string, input: Record<string, unknown>) =>
  streamed('anthropic', { chunks: [], calls: [{ name, input }] });
const says = (text: string, used: string[] = []) =>
  streamed('anthropic', {
    chunks: [text],
    ...(used.length === 0
      ? {}
      : { calls: [{ name: 'reply_cards', input: { used_memory: used } }] }),
  });

async function openBot(page: Page) {
  await goTo(page, 'AI 工作台');
  await page
    .getByRole('main', { name: 'AI 工作台' })
    .getByRole('button', { name: '創作 Bot', exact: true })
    .click();
  const dialog = page.getByRole('dialog', { name: '創作 Bot' });
  await expect(dialog.getByRole('textbox', { name: '交辦訊息' })).toBeVisible();
  await expect(dialog.getByRole('log', { name: '交辦記錄' })).toBeVisible();
  return dialog;
}

async function selectWork(page: Page, dialog: Locator, title: string) {
  const pick = dialog.getByRole('button', { name: '選擇作品', exact: true });
  await pick.click();
  const picker = page.getByRole('dialog', { name: '選擇作品', exact: true });
  await picker.getByRole('button', { name: title, exact: true }).click();
  await expect(pick).toHaveText(title);
}

test('Mac 選稿交辦追蹤，等待時仍可清除作品再提問，手機分頁查閱並停止原任務', async ({
  desktop,
}) => {
  const { backend, page, upstream } = desktop;
  const phone = await pairPhone(desktop);
  const work = await backend.client.works.create({ title: '河岸日記', markdown: '沿著河岸散步。' });
  const dialog = await openBot(page);
  const input = dialog.getByRole('textbox', { name: '交辦訊息' });
  const send = dialog.getByRole('button', { name: '傳送', exact: true });
  await expect(send).toBeDisabled();
  await selectWork(page, dialog, work.title);
  await input.fill(watchText);
  await input.press('Meta+Enter');
  const row = dialog.getByRole('article').filter({ hasText: watchText });
  await expect(row.getByRole('status')).toHaveText('等待中');
  await expect(row).toContainText('下次執行');
  const [watch] = (await phone.bot.list()).items;
  if (!watch) throw new Error('Missing Mac watch on paired device');
  expect(watch).toMatchObject({
    text: watchText,
    work_id: work.id,
    status: 'waiting',
    next_run_at: expect.any(String),
    steps: expect.arrayContaining([expect.objectContaining({ status: 'waiting' })]),
  });
  expect(watch.reply).toContain('公眾號');
  expect(watch.reply).toMatch(/帳號|封面/);
  const changed = await phone.works.patch(work.id, {
    base_revision: work.current_revision_id,
    title: '黃昏的河岸',
  });
  await expect
    .poll(async () => (await phone.bot.list()).items)
    .toMatchObject([{ id: watch.id, status: 'waiting', work_title: changed.title }]);
  await expect(row).toContainText(changed.title);

  await dialog.getByRole('button', { name: '清除作品' }).click();
  await input.fill(countText);
  await send.click();
  const count = dialog.getByRole('article').filter({ hasText: countText });
  await expect(count).toHaveAttribute('data-status', 'succeeded');
  const newest = await phone.bot.list({ limit: 1 });
  expect(newest.has_more).toBe(true);
  const [answer] = newest.items;
  if (!answer) throw new Error('Missing article count on paired device');
  expect(answer).toMatchObject({ text: countText, work_id: null, status: 'succeeded' });
  expect(answer.reply).toMatch(/\b1\s*篇文章/);
  await expect(count).toContainText(answer.reply);
  expect(await phone.bot.list({ before: answer.seq, limit: 1 })).toMatchObject({
    items: [{ id: watch.id, status: 'waiting' }],
    has_more: false,
  });
  expect(await phone.bot.cancel(watch.id)).toMatchObject({
    id: watch.id,
    status: 'cancelled',
    next_run_at: null,
  });
  await expect(row.getByRole('status')).toHaveText('已停止');
  await expect(row.getByRole('button', { name: '停止', exact: true })).toHaveCount(0);
  expect((await phone.bot.list()).items).toMatchObject([
    { id: watch.id, status: 'cancelled' },
    { id: answer.id, status: 'succeeded' },
  ]);
  expect(upstream.seen).toHaveLength(0);
});

test('配對手機可以交辦，外部 Agent 即使有讀寫權也不能查看、交辦或停止', async ({ desktop }) => {
  const phone = await pairPhone(desktop);
  const { backend } = desktop;
  const mac = backend.client;
  const work = await mac.works.create({ title: '旅行手記', markdown: '河岸散步。' });
  const watch = await phone.bot.send({
    text: watchText,
    work_id: work.id,
    base_revision: work.current_revision_id,
    idempotency_key: 'bot-private-watch',
  });
  const waiting = [{ id: watch.id, status: 'waiting', work_id: work.id }];
  await expect.poll(async () => (await mac.bot.list()).items).toMatchObject(waiting);
  const agent = createClient({
    baseUrl: backend.baseUrl,
    token: backend.tokens.create({ name: '外部助手', scopes: ['read', 'write'] }).secret,
  });
  expect((await agent.works.get(work.id)).id).toBe(work.id);
  const forbidden = { status: 403, code: 'forbidden' };
  await expect(agent.bot.list()).rejects.toMatchObject(forbidden);
  await expect(
    agent.bot.send({ text: countText, idempotency_key: 'bot-agent-send' }),
  ).rejects.toMatchObject(forbidden);
  await expect(agent.bot.cancel(watch.id)).rejects.toMatchObject(forbidden);
  expect((await phone.bot.list()).items).toMatchObject(waiting);
  const dialog = await openBot(desktop.page);
  const row = dialog.getByRole('article').filter({ hasText: watchText });
  await row.getByRole('button', { name: '停止', exact: true }).click();
  await expect(row.getByRole('status')).toHaveText('已停止');
  await expect
    .poll(async () => (await phone.bot.list()).items)
    .toMatchObject([{ id: watch.id, status: 'cancelled', next_run_at: null }]);
});

test('Mac 選稿後手機已存新版，交辦保留輸入並要求重新選稿', async ({ desktop }) => {
  const { page, backend, upstream } = desktop;
  const phone = await pairPhone(desktop);
  const work = await backend.client.works.create({ title: '海岸', markdown: '日出。' });
  const dialog = await openBot(page);
  await selectWork(page, dialog, work.title);
  const input = dialog.getByRole('textbox', { name: '交辦訊息' });
  const send = dialog.getByRole('button', { name: '傳送', exact: true });
  await input.fill(watchText);
  const latest = await phone.works.patch(work.id, {
    base_revision: work.current_revision_id,
    title: '暮色下的海岸',
    markdown: '日落。',
  });
  await send.click();
  await expect(dialog.getByRole('alert')).toContainText('作品版本已變更');
  await expect(input).toHaveValue(watchText);
  expect((await phone.bot.list()).items).toEqual([]);
  await selectWork(page, dialog, latest.title);
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await send.click();
  await expect
    .poll(async () => (await phone.bot.list()).items)
    .toMatchObject([
      { text: watchText, work_id: work.id, work_title: latest.title, status: 'waiting' },
    ]);
  expect(await backend.client.works.get(work.id)).toMatchObject({
    current_revision_id: latest.current_revision_id,
    markdown: latest.markdown,
  });
  expect(upstream.seen).toHaveLength(0);
});

test('一步沒改成、模型又中斷：整則只有一個重試，再失敗也還在', async ({ desktop }) => {
  const { backend, upstream, page } = desktop;
  const c = backend.client;
  await enableFakeAI(desktop);
  const work = await c.works.create({ title: '旅行', markdown: '清晨的河岸。' });
  const text = '請幫我改寫這篇';
  const rewrite = (markdown: string) =>
    uses('article_edit', {
      work_id: work.id,
      markdown,
      author_words: text,
      author_wants: 'do_now',
    });
  const broken = fail('anthropic', 400, 'invalid request');
  upstream.script(
    'anthropic',
    uses('work_read', { work_id: work.id }),
    { ...rewrite('改寫自舊稿。'), delayMs: 1500 },
    broken,
  );
  await c.bot.send({
    text,
    idempotency_key: 'bot-two-failures',
    work_id: work.id,
    base_revision: work.current_revision_id,
    provider: 'anthropic',
  });
  await expect.poll(() => upstream.for('anthropic').length).toBe(2);
  await c.works.patch(work.id, {
    base_revision: work.current_revision_id,
    markdown: '作者寫下的新段落。',
  });
  const turn = async () => (await c.bot.list()).items[0];
  await expect.poll(turn).toMatchObject({ status: 'failed', attempt: 1 });

  const dialog = await openBot(page);
  const row = dialog.getByRole('article');
  const retry = row.getByRole('button', { name: '重試', exact: true });
  await expect(row.getByText('原稿剛剛有更新，沒有覆蓋')).toBeVisible();
  await expect(retry).toHaveCount(1);
  await retry.click();
  upstream.script('anthropic', broken);
  await row.getByRole('button', { name: '用最新內容重試' }).click();
  await expect.poll(turn).toMatchObject({ status: 'failed', attempt: 2 });
  await expect(
    row.getByRole('alert').getByRole('button', { name: '重試', exact: true }),
  ).toBeVisible();
  await expect(retry).toHaveCount(1);

  const rewritten = '作者寫下的新段落，核對後改寫。';
  upstream.script(
    'anthropic',
    uses('work_read', { work_id: work.id }),
    rewrite(rewritten),
    says('改好了。'),
  );
  await retry.click();
  await expect.poll(turn).toMatchObject({ status: 'succeeded', attempt: 3 });
  await expect(row).toContainText('改好了。');
  await expect(retry).toHaveCount(0);
  expect((await c.works.get(work.id)).markdown).toBe(rewritten);
});

test('手機改寫途中 Mac 存入新版，Bot 保留新稿，核對新版本才重試', async ({ desktop }) => {
  const phone = await pairPhone(desktop);
  const { backend, upstream } = desktop;
  const mac = backend.client;
  await enableFakeAI(desktop);
  const work = await mac.works.create({ title: '旅行', markdown: '清晨的河岸。' });
  const request = {
    text: '請幫我改寫這篇',
    idempotency_key: 'bot-rewrite-original',
    work_id: work.id,
    base_revision: work.current_revision_id,
    provider: 'anthropic',
  } as const;
  const rewrite = (markdown: string) =>
    uses('article_edit', {
      work_id: work.id,
      markdown,
      author_words: request.text,
      author_wants: 'do_now',
    });
  // Hold the provider response until the author has had a chance to save.
  upstream.script(
    'anthropic',
    uses('work_read', { work_id: work.id }),
    { ...rewrite('改寫自舊稿。'), delayMs: 1500 },
    fail('anthropic', 400, 'invalid request'),
  );
  const sent = await phone.bot.send(request);
  await expect.poll(() => upstream.for('anthropic').length).toBe(2);
  const latest = await mac.works.patch(work.id, {
    base_revision: work.current_revision_id,
    markdown: '作者在 Mac 寫下的新段落。',
  });
  await expect
    .poll(async () => (await phone.bot.list()).items)
    .toMatchObject([{ id: sent.id, work_id: work.id, status: 'failed' }]);
  // The model was told to read the new text, not to write over it.
  expect(JSON.stringify(upstream.for('anthropic')[2]?.body)).toContain('作者剛剛改過這篇');
  await expect(
    phone.bot.send({ ...request, idempotency_key: 'bot-stale-rewrite' }),
  ).rejects.toMatchObject({
    status: 409,
    code: 'revision_conflict',
  });
  expect(await mac.works.get(work.id)).toMatchObject({
    current_revision_id: latest.current_revision_id,
    markdown: latest.markdown,
  });
  expect((await mac.works.revisions(work.id)).items.map((item) => item.revision_id)).toEqual([
    latest.current_revision_id,
    work.current_revision_id,
  ]);

  const dialog = await openBot(desktop.page);
  const row = dialog.getByRole('article');
  // The step that failed can be tried again by itself; this is the whole reply.
  const retry = row.getByRole('alert');
  await retry.getByRole('button', { name: '重試', exact: true }).click();
  await expect(retry).toContainText('這篇作品在你提問後改過了');
  expect(upstream.for('anthropic')).toHaveLength(3);
  const rewritten = '作者在 Mac 寫下的新段落，核對後改寫。';
  upstream.script(
    'anthropic',
    uses('work_read', { work_id: work.id }),
    rewrite(rewritten),
    says('改好了。'),
  );
  await retry.getByRole('button', { name: '用最新內容重試' }).click();
  await expect
    .poll(async () => (await phone.bot.list()).items)
    .toMatchObject([{ id: sent.id, text: request.text, work_id: work.id, status: 'succeeded' }]);
  // Answered in place, not as another message.
  expect((await phone.bot.list()).items).toHaveLength(1);
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('改好了。');
  expect(upstream.for('anthropic')).toHaveLength(6);
  expect((await phone.works.get(work.id)).markdown).toBe(rewritten);
  expect((await mac.works.revisions(work.id)).items[0]).toMatchObject({
    parent_revision_id: latest.current_revision_id,
    source: 'ai_accepted',
  });
});

test('手機建稿重送只生成一篇，已開啟的 Mac 對話收到成果並開啟正文', async ({ desktop }) => {
  // Lose only the first successful response, after the Mac accepted the request.
  let drop = true;
  const phone = await pairPhone(desktop, async (url, init) => {
    const response = await fetch(url, init);
    if (drop && response.ok && init?.method === 'POST') {
      drop = false;
      await response.body?.cancel();
      throw new TypeError('Lost response');
    }
    return response;
  });
  const { page, backend, upstream } = desktop;
  await enableFakeAI(desktop);
  const dialog = await openBot(page);
  const request = {
    text: '幫我寫一篇關於旅行的文章',
    idempotency_key: 'bot-travel-draft',
    provider: 'anthropic',
  } as const;
  upstream.script(
    'anthropic',
    uses('article_create', {
      title: '旅行',
      markdown: '旅程。',
      author_words: request.text,
      author_wants: 'do_now',
    }),
    says('已寫好'),
  );
  await expect(phone.bot.send(request)).rejects.toThrow('Lost response');
  const [sent] = (await backend.client.bot.list()).items;
  if (!sent) throw new Error('Mac did not accept the original draft');
  expect((await phone.bot.send(request)).id).toBe(sent.id);
  await expect
    .poll(async () => (await phone.bot.list()).items)
    .toMatchObject([{ id: sent.id, status: 'succeeded', work_title: '旅行' }]);
  const replay = await phone.bot.send(request);
  expect(replay.id).toBe(sent.id);
  expect(replay).toEqual((await backend.client.bot.list()).items[0]);
  await expect(phone.bot.send({ ...request, text: countText })).rejects.toMatchObject({
    status: 422,
    code: 'idempotency_key_reused',
  });
  const works = await backend.client.works.list({ type: 'article' });
  expect(works.total).toBe(1);
  expect(works.items).toMatchObject([{ id: replay.work_id, title: '旅行' }]);
  expect(upstream.for('anthropic')).toHaveLength(2);
  const row = dialog.getByRole('article').filter({ hasText: request.text });
  await expect(row).toBeVisible();
  await expect(row).toHaveAttribute('data-status', 'succeeded');
  await row.getByRole('button', { name: '訊息選項' }).click();
  await page.getByRole('menuitem', { name: '複製', exact: true }).click();
  await expect
    .poll(() =>
      desktop.app.evaluate(() => {
        const g = globalThis as { qcE2e?: { clipboard?: { text?: string } | null } };
        return g.qcE2e?.clipboard?.text;
      }),
    )
    .toBe(replay.reply);
  await row.getByRole('button', { name: '旅行', exact: true }).click();
  await expect(dialog).toBeHidden();
  const editor = page.getByRole('main', { name: '編輯作品' });
  await expect(editor.getByRole('textbox', { name: '標題', exact: true })).toHaveValue('旅行');
  await expect(editor.getByLabel('正文', { exact: true })).toContainText('旅程。');
});

test('手機更正記憶後，Mac 對話帶入有效版本與作品來源，忘記後停止帶入', async ({ desktop }) => {
  const { page, upstream, backend } = desktop;
  await enableFakeAI(desktop);
  const phone = await pairPhone(desktop);
  const draft = await phone.works.create({ title: '松林散步', markdown: '合成雨聲紀錄。' });
  const initial = await phone.memory.apply({
    op: 'remember',
    scope: 'personal',
    content: '標題使用四個字',
  });
  const pref = initial.items[0];
  if (!pref) throw new Error('Missing preference');
  const dialog = await openBot(page);
  const input = dialog.getByRole('textbox', { name: '交辦訊息' });
  const send = dialog.getByRole('button', { name: '傳送', exact: true });
  const corrected = await phone.memory.apply({
    op: 'correct',
    id: pref.id,
    revision: pref.revision,
    content: '標題採描述句',
  });
  upstream.script(
    'anthropic',
    uses('works_find', { title: '松林散步' }),
    uses('work_read', { work_id: draft.id }),
    says('找到松林這篇', ['M1']),
    says('請再告訴我偏好'),
  );
  await input.fill('找「松林散步」的文章，給我標題建議');
  await send.click();
  await expect(dialog.getByText('找到松林這篇', { exact: true })).toBeVisible();
  const sent = JSON.stringify(upstream.seen[0]?.body);
  expect(sent).toContain('標題採描述句');
  expect(sent).not.toContain('標題使用四個字');
  expect(JSON.stringify(upstream.seen[2]?.body)).toContain('合成雨聲紀錄');
  const turn = async () => (await backend.client.bot.list()).items.at(-1);
  // The words are on screen while they are written; what they drew on is known at the end.
  await expect.poll(async () => (await turn())?.status).toBe('succeeded');
  expect((await turn())?.memory_used).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ kind: 'memory', id: pref.id, revision: '2' }),
      expect.objectContaining({ kind: 'work', id: draft.id, revision: draft.current_revision_id }),
    ]),
  );
  await phone.memory.apply({
    op: 'forget',
    id: pref.id,
    revision: corrected.items[0]?.revision ?? 0,
  });
  await input.fill('我偏好什麼標題？');
  await send.click();
  await expect(dialog.getByText('請再告訴我偏好', { exact: true })).toBeVisible();
  expect(JSON.stringify(upstream.seen[3]?.body)).not.toContain('標題採描述句');
});

test('手機交辦缺少時間的寫作提醒，補充時間並確認後，兩端只收到一條有效排程', async ({
  desktop,
}) => {
  const { page, backend, upstream } = desktop;
  await enableFakeAI(desktop);
  const phone = await pairPhone(desktop);
  const task = (text: string) =>
    phone.bot.send({
      text,
      interface_language: 'zh-Hans',
      timezone: 'America/Los_Angeles',
      idempotency_key: crypto.randomUUID(),
    });
  const ask = (author_words: string, time?: string) =>
    uses('reminder_create', {
      title: '练习写作',
      repeat: 'daily',
      devices: ['mobile'],
      author_words,
      ...(time === undefined ? {} : { time }),
    });
  upstream.script(
    'anthropic',
    ask('每天提醒我练习写作'),
    says('每天几点提醒你？'),
    ask('早上八点', '08:00'),
    says('请确认下面的提醒。'),
  );
  const dialog = await openBot(page);
  await task('每天提醒我练习写作');
  await expect(dialog.getByText(/几点提醒/)).toBeVisible();
  expect((await phone.reminders.list()).rules).toEqual([]);
  const second = await task('早上八点');
  const row = dialog.getByRole('article').filter({ hasText: '早上八点' });
  const card = row.getByRole('region', { name: '提醒', exact: false });
  await expect(card).toContainText('08:00');
  await expect(card).toContainText('练习写作');
  // Nothing is set before the author confirms.
  expect((await phone.reminders.list()).rules).toEqual([]);
  expect(JSON.stringify(upstream.seen[2]?.body)).toContain('每天提醒我练习写作');
  const agent = createClient({
    baseUrl: backend.baseUrl,
    token: backend.tokens.create({ name: '外部助手', scopes: ['read', 'write'] }).secret,
  });
  await expect(
    agent.bot.resolve(second.id, { confirmation_id: crypto.randomUUID(), approve: true }),
  ).rejects.toMatchObject({ status: 403 });
  const waiting = (await phone.bot.list()).items.find((item) => item.id === second.id);
  const settled = await phone.bot.resolve(second.id, {
    confirmation_id: waiting?.confirmation?.id ?? '',
    approve: true,
  });
  expect(settled.status).toBe('succeeded');
  expect(settled.confirmation).toBeUndefined();
  expect(settled.reminder_scheduled).toBe(true);
  expect((await phone.reminders.list()).rules).toMatchObject([
    {
      authorized: true,
      trigger: { kind: 'daily', time: '08:00' },
      channels: ['mobile'],
      timezone: 'America/Los_Angeles',
    },
  ]);
  expect((await backend.client.works.list()).total).toBe(0);
  expect(upstream.seen).toHaveLength(4);
});
