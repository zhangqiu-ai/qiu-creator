import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { botReplies, botStream } from '../../packages/contracts/fixtures/bot.js';
import type { BotTask, Work } from '../../packages/contracts/src/index.js';
import { translate, type MessageKey } from '../../packages/i18n/src/index.js';
import { botLibrary, PHOTOS_TEXT } from '../fixtures/bot-library.js';
import { botServer, type BotCall } from '../fixtures/bot-server.js';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test, type Desktop } from '../fixtures/desktop.js';
import { settle } from '../fixtures/layout.js';
import type { Lang } from '../fixtures/layout-matrix.js';
import { setLanguage } from '../fixtures/layout-stress.js';
import { startScreencast } from '../fixtures/screencast.js';

const captureDir = process.env['QC_BOT_CAPTURE_DIR']?.trim() ?? '';
const moving = process.env['QC_E2E_MOTION'] === 'on';
const name = (key: MessageKey, lang: Lang = 'zh-Hant') => ({
  name: translate(lang, key),
  exact: true,
});

/** A contract reply told now, so nothing in it has run out. */
function now(task: BotTask, rest: Partial<BotTask> = {}): BotTask {
  const shift = Date.now() - 1000 - Date.parse(task.updated_at);
  const moved = JSON.stringify(task).replaceAll(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z/g, (iso) =>
    new Date(Date.parse(iso) + shift).toISOString(),
  );
  const until = new Date(Date.now() + 20 * 60_000).toISOString();
  const open = moved.replaceAll(/"expires_at":"[^"]+"/g, `"expires_at":"${until}"`);
  return {
    ...(JSON.parse(open) as BotTask),
    started_at: new Date().toISOString(),
    ...rest,
  };
}
/** The reply is about a work that is really there. */
function about(task: BotTask, from: string, work: Work): BotTask {
  return JSON.parse(JSON.stringify(task).replaceAll(from, work.id)) as BotTask;
}
const later = (task: BotTask, rest: Partial<BotTask>): BotTask => ({
  ...task,
  updated_at: new Date().toISOString(),
  ...rest,
});

async function openBot(page: Page, lang: Lang = 'zh-Hant') {
  await page
    .getByRole('navigation', name('shell.mainNav', lang))
    .getByRole('button', name('shell.navAi', lang))
    .click();
  await page
    .getByRole('main', name('ai.page', lang))
    .getByRole('button', name('bot.title', lang))
    .click();
  const dialog = page.getByRole('dialog', name('bot.title', lang));
  await expect(dialog.getByRole('textbox', name('bot.message', lang))).toBeVisible();
  return dialog;
}

/** Before the app asks, so its one event stream asks for the Bot too. */
async function scripted(desktop: Desktop, answer: (call: BotCall) => BotTask | 409 | 404) {
  const bot = botServer(desktop.backend.app.server, answer);
  desktop.backend.app.server.closeAllConnections();
  await expect.poll(bot.connected, { timeout: 15_000 }).toBe(true);
  return bot;
}

async function record(page: Page, title: string) {
  return captureDir !== '' && moving ? startScreencast(page, captureDir, title) : null;
}

/** Pictures for the comparison with the prototype, light and dark. */
async function shot(page: Page, title: string) {
  if (captureDir === '' || moving) return;
  await mkdir(captureDir, { recursive: true });
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme });
    await settle(page);
    await page.screenshot({ path: path.join(captureDir, `${title}-${colorScheme}.png`) });
  }
}

const thinking = (dialog: Locator) => dialog.getByText('正在想', { exact: true });

test('送出後 Bot 的臉在等，文字到了就出現，說完才給卡片；停止鈕在傳送的位置', async ({
  desktop,
}) => {
  const { page, backend } = desktop;
  const c = backend.client;
  const picture = await c.assets.upload({
    data: await pngBytes(800, 600, '#B5442E'),
    filename: 'cover.png',
  });
  const work = await c.works.create({ title: '泡菜的三种做法', type: 'image', source: 'mac-app' });
  await c.works.patch(work.id, {
    base_revision: work.current_revision_id,
    images: [picture.asset.id],
  });
  const card = (await c.works.list()).items[0]?.card_image;
  if (!card) throw new Error('No card image');
  const [begin] = botStream;
  const end = botReplies.works.cards?.[0];
  if (begin?.type !== 'task' || end?.kind !== 'works') throw new Error('fixture');
  const [first] = end.items;
  if (!first) throw new Error('fixture');
  const turn = (task: BotTask): BotTask => {
    const moved = about(now(task), first.id, work);
    return {
      ...moved,
      cards: moved.cards?.map((item) =>
        item.kind === 'works'
          ? {
              ...item,
              items: item.items.map((row) =>
                row.id === work.id ? { ...row, cover: { version: card.version } } : row,
              ),
            }
          : item,
      ),
    };
  };
  const bot = await scripted(desktop, () => turn(begin.task));
  const dialog = await openBot(page);
  const stop = await record(page, 'waiting-and-writing');
  await dialog.getByRole('textbox', name('bot.message')).fill('我今天发了几个作品');
  const send = dialog.getByRole('button', name('bot.send'));
  await settle(page);
  const place = await send.boundingBox();
  await send.click();
  await expect(thinking(dialog)).toBeVisible();
  const halt = dialog.getByRole('button', name('ai.stop'));
  const spot = await halt.boundingBox();
  expect(Math.abs((spot?.x ?? 0) - (place?.x ?? 0))).toBeLessThan(2);
  expect(spot?.y).toBe(place?.y);
  await shot(page, 'state-waiting');
  if (stop) await page.waitForTimeout(2500);

  const reply = dialog.getByRole('article');
  const words = botStream.filter((event) => event.type !== 'task' && event.type !== 'card');
  for (const event of words) {
    bot.emit(event);
    await page.waitForTimeout(stop ? 160 : 20);
  }
  await expect(reply).toContainText('今天发布了 2 件，都是视频。');
  // Text used before it looked something up is gone, and cards wait for the end.
  await expect(reply).not.toContainText('我先查一下');
  await expect(thinking(dialog)).toHaveCount(0);
  await expect(reply.getByRole('button', { name: /泡菜|泡菜的三种做法/ })).toHaveCount(0);
  bot.emit({ type: 'task', task_id: begin.task_id, attempt: 1, task: turn(botReplies.works) });
  await expect(reply).toHaveAttribute('data-status', 'succeeded');
  await expect(send).toBeVisible();
  await expect(halt).toHaveCount(0);
  await expect(reply.getByText(first.title, { exact: true })).toBeVisible();
  // What to ask next is sent as it is.
  await expect(reply.getByRole('button', { name: '哪些还没发', exact: true })).toBeVisible();
  if (stop) {
    await page.waitForTimeout(900);
    await stop();
  }

  // The work's platform texts open in place, and nothing leaves the conversation.
  const row = reply.getByRole('button', { name: new RegExp(first.title) });
  await row.click();
  await expect(row).toHaveAttribute('aria-expanded', 'true');
  await expect(reply.getByRole('tablist')).toBeVisible();
  // The cover is the work's own card picture.
  await expect
    .poll(() => row.locator('img').evaluate((img: { naturalWidth: number }) => img.naturalWidth))
    .toBeGreaterThan(0);
  await shot(page, 'state-platforms');
  await reply.getByRole('button', name('botReply.openWork')).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('main', { name: /^編輯/ })).toBeVisible();
});

test('停止後從斷的地方繼續；失敗在原位重試，不多出訊息；作品變了先問', async ({ desktop }) => {
  const { page } = desktop;
  const running = now(botReplies.running, { id: botReplies.stoppedText.id, reply: '' });
  const cut = now(botReplies.stoppedText, { seq: running.seq });
  const failed = now(botReplies.failed, { seq: 90 });
  const changed = now(botReplies.failedChanged, { seq: 91 });
  let refuse = true;
  const bot = await scripted(desktop, ({ path: at, body }) => {
    if (at === `/${cut.id}/cancel`) return later(cut, {});
    if (at === `/${cut.id}/retry`)
      return later(cut, { attempt: 2, status: 'running', cut_at: null });
    if (at === `/${failed.id}/retry`) {
      if (refuse) {
        refuse = false;
        return 409;
      }
      return later(failed, { attempt: 2, status: 'running', reply: '', error: undefined });
    }
    if (at === `/${changed.id}/retry` && body['use_latest'] === true)
      return later(changed, { attempt: 2, status: 'running', reply: '' });
    return 404;
  });
  bot.put(running);
  const dialog = await openBot(page);
  const stop = await record(page, 'stop-and-retry');
  const turns = dialog.getByRole('article');
  await expect(thinking(dialog)).toBeVisible();
  bot.emit({ type: 'delta', task_id: cut.id, attempt: 1, offset: 0, text: cut.reply });
  await expect(turns).toContainText('从一个具体的画面开始');
  await dialog.getByRole('button', name('ai.stop')).click();
  await expect(turns.getByRole('status')).toHaveText('已停止');
  if (stop) await page.waitForTimeout(700);
  await turns.getByRole('button', name('botReply.resume')).click();
  expect(bot.calls.at(-1)).toMatchObject({
    path: `/${cut.id}/retry`,
    body: { attempt: 1, mode: 'continue' },
  });
  await expect(turns).toContainText('从一个具体的画面开始');
  // What was read already does not come in again.
  await expect(turns.locator('.bx-word')).toHaveCount(0);
  const whole = `${cut.reply}后面。`;
  bot.emit({
    type: 'task',
    task_id: cut.id,
    attempt: 2,
    task: later(cut, { attempt: 2, status: 'succeeded', cut_at: null, reply: whole }),
  });
  await expect(turns).toContainText(whole);
  await expect(turns).toHaveCount(1);

  // A failure is one sentence. The reason is under 技術細節.
  bot.emit({ type: 'task', task_id: failed.id, attempt: 1, task: failed });
  bot.emit({ type: 'task', task_id: changed.id, attempt: 1, task: changed });
  await expect(turns).toHaveCount(3);
  const second = turns.nth(1);
  await expect(second.getByRole('alert')).toContainText('AI 服务暂时没有回应');
  await expect(second).not.toContainText('503');
  await second.getByRole('button', name('common.retry')).click();
  await expect(second.getByRole('alert')).toContainText(translate('zh-Hant', 'botReply.stale'));
  await second.getByRole('button', name('botReply.useLatest')).click();
  await expect(second.getByText('正在想', { exact: true })).toBeVisible();
  expect(bot.calls.at(-1)?.body).toEqual({ attempt: 1, mode: 'retry', use_latest: true });
  if (stop) await page.waitForTimeout(1800);
  bot.emit({
    type: 'task',
    task_id: failed.id,
    attempt: 2,
    task: later(failed, { attempt: 2, status: 'succeeded', reply: '还有 12 件没发布。' }),
  });
  await expect(second).toContainText('还有 12 件没发布。');
  await expect(second.getByRole('alert')).toHaveCount(0);
  await expect(turns).toHaveCount(3);
  if (stop) {
    await page.waitForTimeout(600);
    await stop();
  }

  // Known to have changed: asked at once, without a call that fails first.
  const third = turns.nth(2);
  const before = bot.calls.length;
  await third.getByRole('button', name('common.retry')).click();
  await expect(third.getByRole('alert')).toContainText(translate('zh-Hant', 'botReply.stale'));
  expect(bot.calls).toHaveLength(before);
  await third.getByRole('button', name('common.cancel')).click();
  await expect(third.getByRole('button', name('common.retry'))).toBeVisible();
  // Why it failed, for who asks.
  await third.hover();
  await third.getByRole('button', name('botReply.more')).click();
  await page.getByRole('menuitem', name('botReply.techShow')).click();
  await expect(third.getByRole('region', name('botReply.tech'))).toBeVisible();
  await shot(page, 'state-details');
});

test('想的時候再說一句會併進同一則；說的時候再說一句，先停再送', async ({ desktop }) => {
  const { page } = desktop;
  const running = now(botReplies.running);
  const next = now(botReplies.running, { id: crypto.randomUUID(), seq: 95, text: '换一个问题' });
  const bot = await scripted(desktop, ({ path: at, body }) => {
    if (at === `/${running.id}/messages`)
      return later(running, {
        joined: [{ text: String(body['text']), at: new Date().toISOString() }],
      });
    if (at === `/${running.id}/cancel`)
      return later(running, { status: 'cancelled', reply: '这周发布了，', cut_at: 6 });
    return at === '' ? next : 404;
  });
  bot.put(running);
  const dialog = await openBot(page);
  const input = dialog.getByRole('textbox', name('bot.message'));
  await expect(thinking(dialog)).toBeVisible();
  await input.fill('只看视频');
  await input.press('Meta+Enter');
  await expect(dialog.getByRole('article')).toContainText('只看视频');
  await expect(dialog.getByRole('article')).toHaveCount(1);
  await expect(input).toHaveValue('');
  expect(bot.calls.map(({ path: at }) => at)).toEqual([`/${running.id}/messages`]);

  bot.emit({ type: 'delta', task_id: running.id, attempt: 1, offset: 0, text: '这周发布了，' });
  await expect(dialog.getByRole('article')).toContainText('这周发布了，');
  await input.fill('换一个问题');
  await input.press('Meta+Enter');
  await expect(dialog.getByRole('article')).toHaveCount(2);
  expect(bot.calls.map(({ path: at }) => at)).toEqual([
    `/${running.id}/messages`,
    `/${running.id}/cancel`,
    '',
  ]);
  await expect(dialog.getByRole('article').first().getByRole('status')).toHaveText('已停止');
});

test('確認、撤銷、單獨重試一步、選哪一件、改過就去歷史', async ({ desktop }) => {
  const { page, backend } = desktop;
  const work = await backend.client.works.create({ title: '阳台朝南', markdown: '先说阳台。' });
  const partial = now(botReplies.partial, { seq: 1 });
  const edit = now(botReplies.edit, { seq: 2 });
  const [editCard] = botReplies.editLater.cards ?? [];
  const [choiceCard] = botReplies.choices.cards ?? [];
  const [ask] = botReplies.confirmTrash.cards ?? [];
  if (editCard?.kind !== 'edit' || choiceCard?.kind !== 'choices' || ask?.kind !== 'confirmation')
    throw new Error('fixture');
  const gone = about(now(botReplies.editLater, { seq: 3 }), editCard.work.id, work);
  const trash = now(botReplies.confirmTrash, { seq: 4 });
  const which = about(now(botReplies.choices, { seq: 5 }), choiceCard.items[0]?.id ?? '', work);
  const undone = (task: BotTask, state: 'done' | 'undone'): BotTask =>
    later(task, {
      cards: task.cards?.map((card) =>
        card.kind === 'edit' ? { ...card, change: { ...card.change, state } } : card,
      ),
    });
  const bot = await scripted(desktop, ({ path: at, body }) => {
    if (at === `/${partial.id}/retry`) return later(partial, { attempt: 2, status: 'running' });
    if (at === `/${edit.id}/undo`) return undone(edit, body['redo'] === true ? 'done' : 'undone');
    if (at === `/${trash.id}/resolve`)
      return later(trash, {
        status: 'succeeded',
        cards: [{ ...ask, state: 'confirmed', outcome: '1 件已移到回收站' }],
      });
    return at === ''
      ? now(botReplies.works, { id: crypto.randomUUID(), seq: 6, work_id: work.id, cards: [] })
      : 404;
  });
  for (const task of [partial, edit, gone, trash, which]) bot.put(task);
  const dialog = await openBot(page);
  const turns = dialog.getByRole('article');
  await expect(turns).toHaveCount(5);

  // Only the step that failed goes again; the rest of the reply stays.
  await turns.nth(0).getByRole('button', name('common.retry')).click();
  expect(bot.calls.at(-1)?.body).toMatchObject({ attempt: 1, change_id: expect.any(String) });
  await expect(turns.nth(0)).toContainText('正文改短了。');
  await expect(thinking(dialog)).toHaveCount(0);
  bot.emit({
    type: 'task',
    task_id: partial.id,
    attempt: 2,
    task: later(partial, { attempt: 2, reply: '都好了。' }),
  });
  await expect(turns.nth(0)).toContainText('都好了。');

  await turns.nth(1).getByRole('button', name('botReply.undo')).click();
  await expect(turns.nth(1).getByRole('button', name('botReply.redo'))).toBeVisible();
  await turns.nth(1).getByRole('button', name('botReply.redo')).click();
  await expect(turns.nth(1).getByRole('button', name('botReply.undo'))).toBeVisible();

  const card = turns.nth(3).getByRole('region', { name: ask.question });
  await card.getByRole('button', { name: ask.confirm_label, exact: true }).click();
  await expect(turns.nth(3).getByRole('status')).toHaveText('1 件已移到回收站');
  expect(bot.calls.at(-1)?.body).toEqual({
    confirmation_id: ask.id,
    approve: true,
  });

  await turns
    .nth(4)
    .getByRole('button', { name: new RegExp(choiceCard.items[0]?.title ?? '') })
    .click();
  await expect(turns).toHaveCount(6);
  expect(bot.calls.at(-1)?.body).toMatchObject({
    work_id: work.id,
    base_revision: work.current_revision_id,
  });

  await expect(turns.nth(2).getByRole('button', name('botReply.undo'))).toHaveCount(0);
  await turns.nth(2).getByRole('button', name('botReply.openHistory')).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('main', name('editor.pageLabel'))).toBeVisible();
});

test('先看再改的確認卡：標出每處改動，取消、過期、作品已改過都說清楚，鍵盤操作不丟焦點', async ({
  desktop,
}) => {
  const { page } = desktop;
  const until = (ms: number) => new Date(Date.now() + ms).toISOString();
  const asked = now(botReplies.confirmReminder);
  const [card] = asked.cards ?? [];
  if (card?.kind !== 'confirmation') throw new Error('fixture');
  const done = now(botReplies.edit);
  const [edit] = done.cards ?? [];
  if (edit?.kind !== 'edit') throw new Error('fixture');
  const proposal = (rest: Partial<typeof card> = {}): typeof card => ({
    ...card,
    action: 'other',
    works: [edit.work],
    works_total: 1,
    question: '要這樣改嗎？',
    subject: [
      '《收摊》→《收摊以后》',
      '「第1个摊子慢慢收起来了，老板和很多客人打招呼…」',
      '→「第1个摊子收起来了，老板和七八个客人打招呼…」',
      '「第5个摊子收起来了。」',
      `→「${'她说这条街每天晚上十一点以后才算安静下来，'.repeat(5)}…」`,
      '另外還有 3 處沒有列出',
    ].join('\n'),
    when: null,
    next_run_at: null,
    effects: ['正文 549 字變成 702 字', '標題會換掉'],
    confirm_label: '就這樣改',
    expires_at: until(20 * 60_000),
    ...rest,
  });
  const told = (rest: Partial<typeof card>, more: Partial<BotTask> = {}) =>
    later(asked, { cards: [proposal(rest)], ...more });
  const partial = now(botReplies.partial);
  const steps = partial.cards?.find((item) => item.kind === 'done');
  if (steps?.kind !== 'done') throw new Error('fixture');
  const failed = steps.steps.find(({ state }) => state === 'failed');
  if (!failed) throw new Error('fixture');
  const next = now(botReplies.works);
  const bot = await scripted(desktop, (call) => {
    if (call.path === '') return next;
    if (call.path.endsWith('/retry')) return told({}, { attempt: 2 });
    if (call.path.endsWith('/undo'))
      return later(asked, {
        status: 'succeeded',
        cards: [
          { ...edit, change: { ...edit.change, state: 'undone', can_undo: true } },
          proposal({ state: 'confirmed', outcome: '照你說的做了' }),
        ],
      });
    return call.body['approve'] === true
      ? later(asked, {
          status: 'succeeded',
          cards: [
            { ...edit, change: { ...edit.change, state: 'done', can_undo: true } },
            proposal({ state: 'confirmed', outcome: '照你說的做了' }),
          ],
        })
      : told(
          { state: 'cancelled', outcome: '好，這次不做，什麼都沒動。' },
          { status: 'cancelled' },
        );
  });
  bot.put(told({}));
  await page.setViewportSize({ width: 760, height: 820 });
  const dialog = await openBot(page);
  const box = dialog.getByRole('textbox', name('bot.message'));
  const ask = dialog.getByRole('region', { name: '要這樣改嗎？' });
  const changes = ask.getByRole('listitem');
  await expect(changes).toHaveCount(4);
  await expect(changes.nth(1).getByRole('deletion')).toHaveText(['慢慢', '很多']);
  await expect(changes.nth(1).getByRole('insertion')).toHaveText(['七八个']);
  await expect(changes.nth(2).getByRole('deletion')).toHaveText(['「第5个摊子收起来了。」']);
  await settle(page);
  expect(await wide(dialog)).toEqual([]);
  await shot(page, 'proposal-narrow');

  // Cancelled: nothing was touched, and the next thing can be typed at once.
  await ask.getByRole('button', name('botReply.notNow')).focus();
  await page.keyboard.press('Enter');
  await expect(dialog.getByText('好，這次不做，什麼都沒動。')).toBeVisible();
  await expect(box).toBeFocused();

  // Confirmed: what was done is one card, and the list is not said twice.
  bot.emit({ type: 'task', task_id: asked.id, attempt: 1, task: told({}) });
  await ask.getByRole('button', { name: '就這樣改' }).focus();
  await page.keyboard.press('Space');
  await expect(dialog.getByRole('button', name('botReply.undo'))).toBeVisible();
  await expect(box).toBeFocused();
  await expect(ask).toHaveCount(0);
  await dialog.getByRole('button', name('botReply.undo')).focus();
  await page.keyboard.press('Enter');
  await expect(dialog.getByText(translate('zh-Hant', 'botReply.undone'))).toBeVisible();
  await expect(dialog.getByRole('button', name('botReply.redo'))).toBeFocused();
  await expect(ask).toHaveCount(0);

  // Changed by the author meanwhile: said so, and the way on starts from the latest text.
  bot.emit({
    type: 'task',
    task_id: asked.id,
    attempt: 1,
    task: later(asked, {
      status: 'failed',
      error: { code: 'unknown' },
      retry: { can_retry: true, target_changed: true },
      cards: [
        {
          ...steps,
          work: edit.work,
          steps: [{ ...failed, note: '原稿剛剛有更新，沒有覆蓋', can_retry: true }],
        },
        proposal({ state: 'failed', outcome: '原稿剛剛有更新，沒有覆蓋' }),
      ],
    }),
  });
  await expect(dialog.getByText('原稿剛剛有更新，沒有覆蓋')).toHaveCount(1);
  await expect(dialog.getByText(asked.reply)).toBeVisible();
  await dialog.getByRole('button', name('common.retry')).click();
  await expect(changes).toHaveCount(4);
  expect(bot.calls.at(-1)?.body).toMatchObject({ change_id: failed.id, use_latest: true });

  // It runs out by itself while a button of it has focus.
  const soon = told({ expires_at: until(2500) }, { attempt: 2 });
  bot.emit({ type: 'task', task_id: asked.id, attempt: 2, task: soon });
  await ask.getByRole('button', { name: '就這樣改' }).focus();
  await expect(ask.getByText(translate('zh-Hant', 'botReply.expired'))).toBeVisible();
  await expect(ask.getByRole('button', name('botReply.askAgain'))).toBeVisible();
  await expect(box).toBeFocused();

  // A card that waits keeps nobody from going on: what is sent next is a message of its own.
  bot.emit({ type: 'task', task_id: asked.id, attempt: 2, task: told({}, { attempt: 2 }) });
  await expect(changes).toHaveCount(4);
  await expect(ask.getByText(translate('zh-Hant', 'botReply.cost'))).toHaveCount(0);
  await expect(dialog.getByRole('button', name('ai.stop'))).toHaveCount(0);
  await box.fill('我今天发了几个作品');
  await dialog.getByRole('button', name('bot.send')).click();
  await expect(dialog.getByRole('article')).toHaveCount(2);
  expect(bot.calls.at(-1)).toMatchObject({ path: '', body: { text: '我今天发了几个作品' } });
});

test('長回答不把問題推出畫面；往上看時不拉回，可一鍵回到最新；空白時給建議', async ({
  desktop,
}) => {
  const { page } = desktop;
  const running = now(botReplies.running, { seq: 200, text: '给我讲讲番茄' });
  const bot = await scripted(desktop, ({ path: at }) => (at === '' ? running : 404));
  bot.suggestions.push({ text: '看看哪些还没发', reason: '有 3 件三天没动了' });
  const dialog = await openBot(page);
  const hint = dialog.getByRole('button', { name: /看看哪些还没发/ });
  await expect(hint).toContainText('有 3 件三天没动了');
  await shot(page, 'state-empty');
  await hint.click();
  expect(bot.calls[0]?.body).toMatchObject({ text: '看看哪些还没发' });
  const question = dialog.getByText('给我讲讲番茄', { exact: true });
  await expect(question).toBeInViewport();
  let reply = '';
  for (let i = 0; i < 30; i += 1) {
    const text = `第 ${String(i)} 段。番茄要晒太阳，也要通风，浇水见干见湿。\n\n`;
    bot.emit({ type: 'delta', task_id: running.id, attempt: 1, offset: reply.length, text });
    reply += text;
  }
  bot.emit({
    type: 'task',
    task_id: running.id,
    attempt: 1,
    task: later(running, { status: 'succeeded', reply }),
  });
  await expect(dialog.getByText(/第 29 段/)).toBeAttached({ timeout: 20_000 });
  await expect(question).toBeInViewport();
  const latest = dialog.getByRole('button', name('botReply.latest'));
  await latest.click();
  await expect(dialog.getByText(/第 29 段/)).toBeInViewport();
  await expect(latest).toHaveCount(0);
});

/** Every picture inside is decoded, so none is the icon or a broken image. */
async function pictures(where: Locator, count: number) {
  await expect(where.locator('img')).toHaveCount(count);
  await expect
    .poll(() =>
      where
        .locator('img')
        .evaluateAll((all: { naturalWidth: number }[]) => all.every((img) => img.naturalWidth > 0)),
    )
    .toBe(true);
}

test('素材、作品清單、改稿卡都有真的縮圖；視頻只有抖音和視頻號，貼圖帶自己的描述', async ({
  desktop,
}) => {
  const { page, backend } = desktop;
  const { real } = await botLibrary(backend.client);
  const bot = await scripted(desktop, () => 404);
  const [assets, works, todo, edit] = (['assets', 'works', 'manyWorks', 'edit'] as const).map(
    (key, i) => real(now(botReplies[key], { seq: i + 1 })),
  );
  for (const task of [assets, works, todo, edit]) if (task) bot.put(task);
  await page.setViewportSize({ width: 1180, height: 820 });
  const dialog = await openBot(page);
  const turns = dialog.getByRole('article');
  await expect(turns).toHaveCount(4);
  await pictures(turns.nth(0), 2);
  await pictures(turns.nth(1), 2);
  await pictures(turns.nth(2), 5);
  await pictures(turns.nth(3), 1);

  const video = turns.nth(1).getByRole('button', { name: /阳台番茄全记录/ });
  await video.click();
  await expect(turns.nth(1).getByRole('tab')).toHaveText([/^抖音/, /^視頻號/]);
  await expect(turns.nth(1).getByText(/三月播种/)).toBeVisible();
  await turns.nth(1).scrollIntoViewIfNeeded();
  await shot(page, 'state-video');
  // The answer stays as readable as the button it is on.
  const all = turns.nth(1).getByRole('button', name('workV2.copyAll'));
  const color = () =>
    all.evaluate(
      (el) =>
        (
          globalThis as unknown as { getComputedStyle: (of: unknown) => { color: string } }
        ).getComputedStyle(el).color,
    );
  const before = await color();
  await all.click();
  await expect(all).toHaveText(translate('zh-Hant', 'common.copied'));
  await settle(page);
  // Read once: a retry would wait until the answer is gone.
  expect(await color()).toBe(before);

  await turns
    .nth(2)
    .getByRole('button', { name: /九张照片/ })
    .click();
  await turns
    .nth(2)
    .getByRole('tab', { name: /^小紅書/ })
    .click();
  await expect(turns.nth(2).getByText(PHOTOS_TEXT)).toBeVisible();
  await shot(page, 'state-picture-post');
});

const SHOTS = [
  ...(['works', 'manyWorks', 'groups', 'dates', 'platforms', 'choices', 'noResult'] as const),
  ...(['stats', 'assets', 'sources', 'reminders', 'memories', 'edit', 'editLater'] as const),
  ...(['done', 'partial', 'stoppedWork', 'stoppedText', 'failed', 'setupNeeded'] as const),
  ...(['confirmReminder', 'confirmMemory', 'confirmTrash', 'confirmDraft'] as const),
  ...(['confirmImage', 'confirmed', 'expired', 'declined', 'brief', 'unknownCard'] as const),
];

/**
 * What is wider than its place and not cut with an ellipsis or scrolled on purpose. A citation's
 * hit area is larger than its number, so it is left out.
 */
function wide(dialog: Locator): Promise<string[]> {
  return dialog.page().evaluate<string[]>(`(() => {
    const log = document.querySelector('[role="dialog"] [role="log"]');
    return [log, ...log.querySelectorAll('*')]
      .filter((el) => el instanceof HTMLElement && el.clientWidth > 2 && !el.closest('.visually-hidden, .bx-cite'))
      .filter((el) => el.scrollWidth > el.clientWidth + 1)
      .filter((el) => {
        const style = getComputedStyle(el);
        return style.textOverflow !== 'ellipsis' && style.overflowX !== 'auto' && style.display !== 'inline';
      })
      .map((el) => (el.className || el.tagName) + ': ' + el.textContent.slice(0, 40));
  })()`);
}

for (const lang of ['zh-Hans', 'en'] as const) {
  test(`每種卡片在寬窄、深淺都放得下 · ${lang}`, async ({ desktop }) => {
    const { real } = await botLibrary(desktop.backend.client);
    const bot = await scripted(desktop, () => 404);
    const page = await setLanguage(desktop, lang);
    const keys = SHOTS;
    for (const [i, key] of keys.entries()) bot.put(real(now(botReplies[key], { seq: i + 1 })));
    await page.setViewportSize({ width: 1180, height: 820 });
    const dialog = await openBot(page, lang);
    const turns = dialog.getByRole('article');
    await expect(turns).toHaveCount(keys.length);
    for (const width of [1180, 760]) {
      await page.setViewportSize({ width, height: 820 });
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme });
        await settle(page);
        expect(await wide(dialog)).toEqual([]);
        if (captureDir === '' || moving) continue;
        await mkdir(captureDir, { recursive: true });
        for (const [i, key] of keys.entries()) {
          await turns.nth(i).evaluate((el: { scrollIntoView: (to: object) => void }) => {
            el.scrollIntoView({ block: 'center' });
          });
          await dialog.screenshot({
            path: path.join(captureDir, `${lang}-${key}-${String(width)}-${colorScheme}.png`),
          });
        }
      }
    }
  });
}
