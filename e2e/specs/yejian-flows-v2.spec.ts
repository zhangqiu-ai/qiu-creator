import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { expect, type Locator, type Page } from '@playwright/test';
import { streamed } from '../../services/mac-server/test/fake-ai.js';
import { test, type Desktop } from '../fixtures/desktop.js';
import { switchToV2 } from '../fixtures/shell.js';
import { showSideTab } from '../fixtures/side.js';
import { rewriteReply, yejian, yejianWritten } from '../fixtures/yejian.js';

/*
 * QC-211 頁間 flows the QC-209/QC-210 specs left open: a quick rewrite never
 * shows the drafting nib, a slow one shows it after 300 ms and can be
 * stopped; 停止 on a rewrite keeps the text and 重試 writes it; 立即顯示 on
 * the pen only ends the playback; the written revision keeps the snapshot and
 * names the model; the author's own typing while waiting wins (409, candidate
 * card); switching platform or work while waiting keeps the card's target and
 * the focus; a reply cut by a reconnect is caught up; 回到最新; reduced motion
 * keeps only the static range line. The AI service is a fake.
 */

const MOTION = process.env['QC_E2E_MOTION'] === 'on';
/** The drafting nib waits this long after send (reveal-phys `draftAfterMs`). */
const DRAFT_AFTER_MS = 300;
/** One animation frame: what a rAF sample can lag the moment it watches. */
const FRAME_MS = 17;

const P1 = '今年春天，我在六平米的阳台上种了四棵番茄。';
const P2 = '三月中旬播种，第七天出芽，第二十天移进大盆。';
const BODY = `${P1}\n\n${P2}\n`;
/** The paragraph rewritten with only the middle words changed: one line, the pen plays. */
const P2_NEW = '三月中旬播种，第七天冒出两片子叶，第二十天移进大盆。';
const WRITTEN = `${P1}\n\n${P2_NEW}\n`;

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const content = (page: Page): Locator => pane(page).locator('.qc-md-editor__content');
const layer = (page: Page): Locator => pane(page).locator('.qc-reveal');
const input = (page: Page): Locator => yejian(page).getByRole('textbox', { name: '交代這篇作品' });
const chip = (page: Page): Locator => yejian(page).getByRole('button', { name: /^本輪目標/ });
const waiting = (page: Page): Locator =>
  yejian(page).getByRole('status').filter({ hasText: /正在/ });
const tabs = (page: Page): Locator =>
  page.getByRole('banner', { name: '頂列' }).getByRole('tablist', { name: '已開啟的作品' });

async function openWork(page: Page, title: string, text: string): Promise<void> {
  await nav(page)
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
  await page.locator('.card-grid .wcard').filter({ hasText: title }).first().click();
  await expect(content(page)).toContainText(text);
}

async function open(desktop: Desktop) {
  const { page, backend } = desktop;
  const c = backend.client;
  await page.setViewportSize({ width: 1440, height: 900 });
  await c.ai.setKey('anthropic', 'fake-anthropic-key');
  await c.ai.consent('anthropic', backend.ai.providerStatus('anthropic').notice.version);
  const work = await c.works.create({ title: '番茄', markdown: BODY, source: 'mac-app' });
  await switchToV2(page);
  await openWork(page, '番茄', P2);
  await showSideTab(page, 'AI');
  await expect(yejian(page)).toBeVisible();
  const server = async () => (await c.works.get(work.id)).markdown;
  const accepted = async () =>
    (await c.works.revisions(work.id)).items.filter((r) => r.source === 'ai_accepted');
  return { c, work, server, accepted };
}

/** A caret in the second paragraph (no selection): commands act on it, words on the whole text. */
async function caretInP2(page: Page): Promise<void> {
  await content(page).getByText(P2).click();
  await expect(yejian(page).locator('.yj-qa__scope')).toHaveText('指令只改第 2 段');
  await expect(chip(page)).toContainText('原稿 · 全文');
}

/** 頁間's /潤色 quick action on the round's target. */
async function polish(page: Page): Promise<void> {
  await yejian(page).locator('.yj-qa').getByRole('button', { name: '/潤色', exact: true }).click();
}

interface Frame {
  t: number;
  drawn: number;
  line: boolean;
  pen: boolean;
  eraser: boolean;
}

/** Every animation frame from now: what the visible work's reveal layer draws. */
const RECORD = `(() => {
  const log = [];
  window.__qc211 = log;
  const t0 = performance.now();
  const tick = (now) => {
    const layer = document.querySelector('.tab-pane:not([hidden]) .qc-reveal');
    log.push({
      t: Math.round(now - t0),
      drawn: layer ? layer.childElementCount : 0,
      line: layer ? layer.querySelector('.qc-reveal__line') !== null : false,
      pen: layer ? layer.querySelector('.qc-reveal__pen') !== null : false,
      eraser: layer ? layer.querySelector('.qc-reveal__eraser') !== null : false,
    });
    if (log.length < 900) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})()`;

/** A number read off 頁間's thread (`el`); e2e has no DOM types, so it is a string. */
const onThread = (page: Page, expr: string): Promise<number> =>
  page.evaluate<number>(
    `(() => { const el = document.querySelector('.tab-pane:not([hidden]) .yj-thread'); return ${expr}; })()`,
  );

/** How far the pen moves, in px: read every frame until it clearly did or is gone. */
const penTravel = (page: Page): Promise<number> =>
  page.evaluate<number>(`new Promise((done) => {
    let from = null;
    let far = 0;
    const look = () => {
      const svg = document.querySelector('.tab-pane:not([hidden]) .qc-reveal__pen svg');
      if (svg === null) return done(far);
      const at = svg.getBoundingClientRect();
      from ??= at;
      far = Math.max(far, Math.hypot(at.x - from.x, at.y - from.y));
      if (far > 2) done(far);
      else requestAnimationFrame(look);
    };
    look();
  })`);

const frames = (page: Page): Promise<Frame[]> => page.evaluate<Frame[]>('window.__qc211');

type Handler = (req: IncomingMessage, res: ServerResponse) => void;

/**
 * Drop the App's event stream (`GET /api/v1/events`) and keep it down: the
 * relay's reconnects are held until `reconnect()`, so `conversation.stream`
 * blocks sent meanwhile never reach the App (they are not replayed).
 */
function dropEventStream(server: Server) {
  const handlers = server.listeners('request') as Handler[];
  const held: [IncomingMessage, ServerResponse][] = [];
  const pass = (req: IncomingMessage, res: ServerResponse) => {
    for (const h of handlers) h.call(server, req, res);
  };
  server.removeAllListeners('request');
  server.on('request', (req: IncomingMessage, res: ServerResponse) => {
    if (req.method === 'GET' && (req.url ?? '').startsWith('/api/v1/events')) {
      held.push([req, res]);
      return;
    }
    pass(req, res);
  });
  // Every open connection goes, the stream with it; other requests reconnect as usual.
  server.closeAllConnections();
  return {
    held: () => held.length,
    reconnect: () => {
      server.removeAllListeners('request');
      for (const h of handlers) server.on('request', h);
      for (const [req, res] of held.splice(0)) pass(req, res);
    },
  };
}

test('頁間：快回覆不出草擬筆，直接擦寫；測試模式什麼都不畫（QC-211）', async ({ desktop }) => {
  const { page, upstream } = desktop;
  const { server, accepted } = await open(desktop);
  await caretInP2(page);
  upstream.script('anthropic', rewriteReply('anthropic', P2_NEW));
  await page.evaluate(RECORD);
  await polish(page);
  await expect.poll(server).toBe(WRITTEN);
  await expect(content(page)).toContainText(P2_NEW);
  await expect(layer(page).locator('*')).toHaveCount(0, { timeout: 5000 });
  const log = await frames(page);
  if (MOTION) {
    // The write came before 300 ms: the first hand on the text is the eraser, with no nib before it.
    const first = log.findIndex((f) => f.eraser);
    expect(first).toBeGreaterThan(0);
    expect(log.slice(0, first).some((f) => f.pen)).toBe(false);
  } else {
    expect(log.every((f) => f.drawn === 0)).toBe(true);
  }
  expect(await accepted()).toHaveLength(1);
});

test('頁間：慢回覆 300 ms 後才出草擬筆，等待中可以停止（QC-211）', async ({ desktop }) => {
  const { page, upstream } = desktop;
  const { server } = await open(desktop);
  await caretInP2(page);
  upstream.script('anthropic', rewriteReply('anthropic', P2_NEW, { pauseAfter: 1, pauseMs: 1500 }));
  await page.evaluate(RECORD);
  await polish(page);
  await expect(waiting(page).getByRole('button', { name: '停止' })).toBeVisible();
  await expect.poll(server).toBe(WRITTEN);
  await expect(layer(page).locator('*')).toHaveCount(0, { timeout: 5000 });
  const log = await frames(page);
  if (MOTION) {
    // The range line comes at send; the nib (a pen with no eraser yet) only 300 ms later.
    const sent = log.find((f) => f.line);
    const nib = log.find((f) => f.pen && !f.eraser);
    expect(sent).toBeDefined();
    expect(nib).toBeDefined();
    expect((nib?.t ?? 0) - (sent?.t ?? 0)).toBeGreaterThanOrEqual(DRAFT_AFTER_MS - FRAME_MS);
  } else {
    expect(log.every((f) => f.drawn === 0)).toBe(true);
  }
});

test('頁間：停止正在改寫的段落，原文不變、畫面沒有殘留；重試就寫入（QC-211）', async ({
  desktop,
}) => {
  const { page, upstream } = desktop;
  const { server, accepted } = await open(desktop);
  await caretInP2(page);
  upstream.script('anthropic', rewriteReply('anthropic', P2_NEW, { pauseAfter: 1, pauseMs: 8000 }));
  await polish(page);
  await waiting(page).getByRole('button', { name: '停止' }).click();
  const stopped = yejian(page).getByRole('status').filter({ hasText: '已停止，原文沒有改動' });
  await expect(stopped).toContainText('原稿 · 第 2 段');
  await expect(layer(page).locator('*')).toHaveCount(0);
  await expect(content(page).locator('p').nth(1)).toHaveText(P2);
  expect(await server()).toBe(BODY);
  expect(await accepted()).toHaveLength(0);

  upstream.script('anthropic', rewriteReply('anthropic', P2_NEW));
  await stopped.getByRole('button', { name: '重試' }).click();
  await expect.poll(server).toBe(WRITTEN);
  await expect(yejianWritten(page)).toContainText('原稿 · 第 2 段');
  await expect(content(page).locator('p').nth(1)).toHaveText(P2_NEW);
  expect(await accepted()).toHaveLength(1);
});

test('頁間：寫入一次留快照、標明模型；立即顯示只結束筆尖播放；復原一次就回到原文（QC-211）', async ({
  desktop,
}) => {
  const { page, upstream } = desktop;
  const { c, work, server, accepted } = await open(desktop);
  await caretInP2(page);
  upstream.script('anthropic', rewriteReply('anthropic', P2_NEW));
  await polish(page);
  await expect.poll(server).toBe(WRITTEN);
  const card = yejianWritten(page);
  if (MOTION) {
    // The pen's own box is 0×0 at its nib; what one sees is the drawing in it.
    await expect(layer(page).locator('.qc-reveal__pen svg')).toBeVisible();
    expect(await penTravel(page)).toBeGreaterThan(2);
    await card.getByRole('button', { name: '立即顯示' }).click();
    await expect(layer(page).locator('*')).toHaveCount(0);
  }
  await expect(card.getByRole('button', { name: '立即顯示' })).toHaveCount(0);
  await expect(content(page).locator('p').nth(1)).toHaveText(P2_NEW);
  // 立即顯示 wrote nothing more: one write, the text before it kept as its snapshot.
  const written = await accepted();
  expect(written).toHaveLength(1);
  const rev = written[0];
  expect(rev?.parent_revision_id).toBeTruthy();
  expect((await c.works.revision(work.id, rev?.parent_revision_id ?? '')).markdown).toBe(BODY);
  // The revision names the AI that wrote it.
  expect(rev?.ai_job_id).toBeTruthy();
  const job = await c.ai.job(rev?.ai_job_id ?? '');
  expect(job.provider).toBe('anthropic');
  expect(job.model).not.toBe('');

  await card.getByRole('button', { name: '復原' }).click();
  await expect.poll(server).toBe(BODY);
  await expect(content(page).locator('p').nth(1)).toHaveText(P2);
  const after = await c.works.revisions(work.id);
  expect(after.items.filter((r) => r.source === 'restore')).toHaveLength(1);
  expect(after.items.filter((r) => r.source === 'ai_accepted')).toHaveLength(1);
});

test('頁間：等待中作者自己改了那段，作者的字留著，改寫留成候選卡（409，QC-211）', async ({
  desktop,
}) => {
  const { page, upstream } = desktop;
  const { server, accepted } = await open(desktop);
  await caretInP2(page);
  upstream.script('anthropic', rewriteReply('anthropic', P2_NEW, { pauseAfter: 1, pauseMs: 2500 }));
  await polish(page);
  await expect(waiting(page)).toBeVisible();
  // The author keeps typing in the same paragraph; it is saved before the reply ends.
  await content(page).getByText(P2).click();
  await page.keyboard.press('End');
  await page.keyboard.type('（补记）');
  const mine = BODY.replace('大盆。', '大盆。（补记）');
  await expect.poll(server).toBe(mine);

  const cand = yejian(page).locator('.yj-cand');
  await expect(cand).toContainText('沒寫進去，先留在這裡');
  await expect(cand.locator('.yj-cand__text')).toHaveText(P2_NEW);
  await expect(content(page)).toContainText('大盆。（补记）');
  expect(await server()).toBe(mine);
  expect(await accepted()).toHaveLength(0);
  await expect(layer(page).locator('*')).toHaveCount(0);
});

test('頁間：等待中切到適配、換平台，結果仍寫進原目標、卡片標原平台，焦點不動（QC-211）', async ({
  desktop,
}) => {
  const { page, upstream } = desktop;
  const { c, work } = await open(desktop);
  await chip(page).click();
  await page.getByRole('menuitemradio', { name: '小紅書 · 標題' }).click();
  await expect(chip(page)).toContainText('小紅書 · 標題');
  upstream.script(
    'anthropic',
    streamed('anthropic', {
      chunks: ['換一個。'],
      tool: { text: '阳台番茄日记' },
      pauseAfter: 1,
      pauseMs: 2500,
    }),
  );
  await input(page).fill('標題換一個');
  await input(page).press('Enter');
  await expect(waiting(page)).toBeVisible();

  await page.keyboard.press('Alt+Meta+Digit2');
  await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
  const wechat = pane(page)
    .locator('.v2-platbar')
    .getByRole('tablist', { name: '平台' })
    .getByRole('tab', { name: /公眾號/ });
  await wechat.click();
  await expect(wechat).toBeFocused();

  await showSideTab(page, 'AI');
  const card = yejian(page).locator('.yj-card[data-result="variant"]');
  await expect(card).toContainText('已改寫標題');
  await expect(card.locator('[data-platform-icon="xiaohongshu"]')).toHaveCount(1);
  await expect
    .poll(async () => (await c.variants.get(work.id, 'xiaohongshu')).title)
    .toBe('阳台番茄日记');
  expect((await c.variants.get(work.id, 'wechat_mp')).title).not.toBe('阳台番茄日记');
  await expect(chip(page)).toContainText('小紅書 · 標題');
});

test('頁間：等待中切到另一篇作品，改寫寫進原作品；另一篇不動、焦點留在那裡，回來卡片標原段落、沒有動畫（QC-211）', async ({
  desktop,
}) => {
  const { page, upstream } = desktop;
  const { c, server } = await open(desktop);
  const other = '腌泡菜要用凉白开。';
  const second = await c.works.create({
    title: '泡菜',
    markdown: `${other}\n`,
    source: 'mac-app',
  });
  await caretInP2(page);
  upstream.script('anthropic', rewriteReply('anthropic', P2_NEW, { pauseAfter: 1, pauseMs: 2500 }));
  await polish(page);
  await expect(waiting(page)).toBeVisible();

  await openWork(page, '泡菜', other);
  await content(page).getByText(other).click();
  await page.keyboard.press('End');
  await expect(content(page)).toBeFocused();
  await expect.poll(server).toBe(WRITTEN);
  // The other work in front: untouched, nothing drawn over it, the caret still in its text.
  await expect(content(page)).toBeFocused();
  await expect(layer(page).locator('*')).toHaveCount(0);
  expect((await c.works.get(second.id)).markdown).toBe(`${other}\n`);

  await tabs(page).getByRole('tab', { name: /番茄/ }).click();
  await expect(content(page).locator('p').nth(1)).toHaveText(P2_NEW);
  await expect(layer(page).locator('*')).toHaveCount(0);
  await showSideTab(page, 'AI');
  await expect(yejianWritten(page)).toContainText('原稿 · 第 2 段');
});

test('頁間：串流回覆逐字出現，事件串流斷線重連後補齊（QC-211）', async ({ desktop }) => {
  const { page, upstream, backend } = desktop;
  const { c, work, server } = await open(desktop);
  upstream.script(
    'anthropic',
    streamed('anthropic', {
      chunks: ['第一段最好。', '第二段有点拖。', '结尾可以再短。'],
      pauseAfter: 3,
      pauseMs: 2500,
    }),
  );
  await input(page).fill('哪一段最好？');
  await input(page).press('Enter');
  const reply = yejian(page).locator('.yj-a');
  await expect(reply).toHaveText('第一段最好。');
  await expect(yejian(page).locator('.yj-caret')).toHaveCount(1);

  // The stream drops while the reply goes on; what is sent meanwhile is lost to the App.
  const drop = dropEventStream(backend.app.server);
  await expect.poll(drop.held).toBeGreaterThan(0);
  await expect
    .poll(async () => (await c.conversation.list(work.id)).items.at(-1)?.status)
    .toBe('done');
  await expect(reply).toHaveText('第一段最好。');

  drop.reconnect();
  await expect(reply).toHaveText('第一段最好。第二段有点拖。结尾可以再短。');
  await expect(yejian(page).locator('.yj-caret')).toHaveCount(0);
  expect(await server()).toBe(BODY);
});

test('頁間：往上捲時新回覆不拉走畫面，出現「回到最新」，按了回到底部（QC-211）', async ({
  desktop,
}) => {
  const { page, upstream } = desktop;
  await open(desktop);
  const long = Array.from({ length: 20 }, (_, i) => `第 ${String(i + 1)} 点：再写具体一些。`).join(
    '\n\n',
  );
  const replies = yejian(page).locator('.yj-a');
  for (const [i, q] of ['开头怎么样？', '中间怎么样？'].entries()) {
    upstream.script('anthropic', streamed('anthropic', { chunks: [long] }));
    await input(page).fill(q);
    await input(page).press('Enter');
    await expect(replies).toHaveCount(i + 1);
    await expect(replies.last()).toContainText('第 20 点');
    await expect(yejian(page).locator('.yj-caret')).toHaveCount(0);
  }
  // The author reads to the end. (A long reply landing at once is not followed down: reported
  // with QC-211, so this does not lean on it.)
  await onThread(page, '(el.scrollTop = el.scrollHeight)');
  const fromBottom = () => onThread(page, 'el.scrollHeight - el.scrollTop - el.clientHeight');
  await expect.poll(fromBottom).toBeLessThanOrEqual(1);
  expect(await onThread(page, 'el.scrollHeight / el.clientHeight')).toBeGreaterThan(2);

  // A reply comes in while the author reads further up.
  upstream.script(
    'anthropic',
    streamed('anthropic', { chunks: ['结尾', long], pauseAfter: 3, pauseMs: 1200 }),
  );
  await input(page).fill('结尾怎么样？');
  await input(page).press('Enter');
  await expect(yejian(page).locator('.yj-a').last()).toHaveText('结尾');
  await onThread(page, '(el.scrollTop = 0)');
  const latest = yejian(page).getByRole('button', { name: '回到最新' });
  await expect(latest).toBeVisible();
  await expect(yejian(page).locator('.yj-caret')).toHaveCount(0);
  expect(await onThread(page, 'el.scrollTop')).toBe(0);

  await latest.click();
  await expect.poll(fromBottom).toBeLessThanOrEqual(1);
  await expect(latest).toHaveCount(0);
});

test('頁間：減少動態效果時只有靜態範圍線，沒有筆尖和橡皮（QC-211）', async ({ desktop }) => {
  const { page, upstream } = desktop;
  const { server } = await open(desktop);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await caretInP2(page);
  upstream.script('anthropic', rewriteReply('anthropic', P2_NEW, { pauseAfter: 1, pauseMs: 800 }));
  await page.evaluate(RECORD);
  await polish(page);
  await expect.poll(server).toBe(WRITTEN);
  await expect(layer(page).locator('*')).toHaveCount(0, { timeout: 5000 });
  await expect(content(page).locator('p').nth(1)).toHaveText(P2_NEW);
  const log = await frames(page);
  expect(log.some((f) => f.pen || f.eraser)).toBe(false);
  // With motion on, the static line marks the range while waiting; with motion off nothing is drawn.
  if (MOTION) expect(log.some((f) => f.line)).toBe(true);
  else expect(log.every((f) => f.drawn === 0)).toBe(true);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
});
