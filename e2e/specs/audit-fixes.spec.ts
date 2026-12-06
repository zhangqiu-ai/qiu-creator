import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';
import { goTo } from '../fixtures/nav.js';

const V2 = process.env['QC_SHELL'] === 'v2';

/*
 * QC-127, fixes from the QC-125 interface audit: a failed 匯入任務 list shows
 * only the failure (no 「無任務」, no fake zeros, the sidebar agreeing),
 * refused imports offer 編輯網址 instead of 重試, headings do not leave one
 * character on the last line, buttons answer a press, and empty states hold
 * only usable actions.
 * Set QC127_SHOTS=<dir> to also save screenshots for the acceptance record.
 */

type Desktop = Parameters<Parameters<typeof test>[2]>[0]['desktop'];

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['QC127_SHOTS'];
  if (dir === undefined || dir === '') return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `qc127-${name}.png`) });
}

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });

/** An import job written straight into the temporary database, in any state. */
function insertJob(
  desktop: Desktop,
  job: {
    status: 'running' | 'failed';
    file: string;
    errorCode?: string;
    error?: string;
    createdAt?: string;
  },
): string {
  const id = randomUUID();
  const at = job.createdAt ?? new Date().toISOString();
  desktop.backend.db
    .prepare(
      `INSERT INTO import_jobs (id, method, status, progress, retry_count, created_at, updated_at,
         url, error_code, error, created_by)
       VALUES (?, 'url', ?, 0, 0, ?, ?, ?, ?, ?, 'owner')`,
    )
    .run(
      id,
      job.status,
      at,
      at,
      `https://media.example.com/${job.file}`,
      job.errorCode ?? null,
      job.error ?? null,
    );
  return id;
}

test('匯入任務載入失敗：只換掉列表區，沒有假的 0，側欄一致（QC-127）', async ({ desktop }) => {
  const { page, backend } = desktop;
  await page.setViewportSize({ width: 1440, height: 900 });
  const main = page.getByRole('main', { name: '匯入任務' });
  const tabs = main.getByRole('group', { name: '狀態' }).locator('.seg__n');
  // Shell v1 counts queued and running imports beside 匯入任務 in the sidebar. Shell v2 (QC-180)
  // has no 匯入任務 row: the sidebar marks only failed imports, on 素材庫.
  const badge = V2
    ? nav(page).getByRole('button', { name: '素材庫', exact: true }).locator('.v2-sb__fail')
    : nav(page).getByRole('button', { name: '匯入任務', exact: true }).locator('.sb__count');
  /** The sidebar after the list loaded: v1 counts the one running import; v2 marks no failure. */
  const expectBadgeAgrees = async () => {
    if (V2) await expect(badge).toHaveCount(0);
    else await expect(badge).toHaveText(/1$/);
  };
  if (V2)
    test.info().annotations.push({
      type: 'not in v2',
      description:
        'the running count beside 匯入任務: the v2 sidebar has no 匯入任務 row and marks only failed imports on 素材庫 (QC-180); v2 checks that no failure mark shows',
    });
  const rows = main.locator('.trow__name');

  insertJob(desktop, { status: 'running', file: 'running.mp4' });
  // A row the API cannot answer with makes the whole list fail.
  const bad = insertJob(desktop, {
    status: 'failed',
    file: 'broken.mp4',
    createdAt: 'not a time',
  });
  await page.reload();
  await goTo(page, '匯入任務');

  await test.step('第一次就載入失敗：錯誤與重試，沒有「無任務」', async () => {
    const failure = main.getByRole('alert');
    await expect(failure).toContainText('無法載入服務端的匯入任務');
    await shot(page, '01-load-failed');
    await expect(failure.getByRole('button', { name: '重試' })).toBeVisible();
    await expect(main.getByText('無任務')).toHaveCount(0);
    // 上傳 and 貼上 URL stay in the header only.
    await expect(main.getByRole('button', { name: '上傳' })).toHaveCount(1);
    await expect(main.getByRole('button', { name: '貼上 URL' })).toHaveCount(1);
    await expect(tabs).toHaveText(['—', '—', '—', '—']);
    await expect(badge).toHaveCount(0);
  });

  await test.step('重試成功：列表、頁籤數字與側欄一起出現', async () => {
    backend.db.prepare('DELETE FROM import_jobs WHERE id = ?').run(bad);
    await main.getByRole('alert').getByRole('button', { name: '重試' }).click();
    await expect(rows).toHaveText(['running.mp4']);
    await expect(tabs).toHaveText(['1', '1', '0', '0']);
    await expectBadgeAgrees();
    await expect(main.getByRole('alert')).toHaveCount(0);
  });

  await test.step('之後更新失敗：保留上次的列表和數字，上方說明', async () => {
    insertJob(desktop, { status: 'failed', file: 'broken.mp4', createdAt: 'not a time' });
    await goTo(page, '素材庫');
    await goTo(page, '匯入任務');
    await expect(main.getByRole('alert')).toContainText('無法載入服務端的匯入任務');
    await expect(rows).toHaveText(['running.mp4']);
    await expect(tabs).toHaveText(['1', '1', '0', '0']);
    await expectBadgeAgrees();
  });
});

test('被擋下的匯入不給「重試」，可改網址（QC-127）', async ({ desktop }) => {
  const { page } = desktop;
  await page.setViewportSize({ width: 1440, height: 900 });
  const main = page.getByRole('main', { name: '匯入任務' });
  const row = (file: string) => main.locator('.trow', { hasText: file });

  const refused = [
    'url_rejected',
    'blocked_address',
    'too_many_redirects',
    'unsupported_content_type',
    'unsupported_media_type',
    'payload_too_large',
  ];
  const transient = ['http_error', 'timeout', 'network_error', 'internal_error'];
  for (const code of [...refused, ...transient])
    insertJob(desktop, { status: 'failed', file: `${code}.bin`, errorCode: code, error: 'detail' });
  await page.reload();
  await goTo(page, '匯入任務');

  for (const code of refused) {
    await expect(row(`${code}.bin`).getByRole('button', { name: '編輯網址' })).toBeVisible();
    await expect(row(`${code}.bin`).getByRole('button', { name: '重試' })).toHaveCount(0);
  }
  for (const code of transient) {
    await expect(row(`${code}.bin`).getByRole('button', { name: '重試' })).toBeVisible();
    await expect(row(`${code}.bin`).getByRole('button', { name: '編輯網址' })).toHaveCount(0);
  }
  await shot(page, '02-refused');

  await row('blocked_address.bin').getByRole('button', { name: '編輯網址' }).click();
  const dialog = page.getByRole('dialog', { name: '從 URL 匯入' });
  await expect(dialog.getByLabel('網址')).toHaveValue(
    'https://media.example.com/blocked_address.bin',
  );
  await expect(dialog.getByLabel('網址')).toBeFocused();
  await shot(page, '03-edit-url');
  await dialog.getByRole('button', { name: '取消' }).click();
  // The header's 貼上 URL still starts empty.
  await main.getByRole('button', { name: '貼上 URL' }).click();
  await expect(dialog.getByLabel('網址')).toHaveValue('');
});

/** Every card title as the lines the browser broke it into. */
const TITLE_LINES = `[...document.querySelectorAll('.wcard__title')].map((el) => {
  const lines = new Map();
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    for (let i = 0; i < node.length; i += 1) {
      const range = document.createRange();
      range.setStart(node, i);
      range.setEnd(node, i + 1);
      const rect = [...range.getClientRects()].find((r) => r.width > 0);
      if (rect === undefined) continue;
      const top = Math.round(rect.top);
      lines.set(top, (lines.get(top) ?? '') + node.data[i]);
    }
  }
  return [...lines.entries()].sort((a, b) => a[0] - b[0]).map(([, text]) => text);
})`;

test('標題不留單一個字在末行（QC-127）', async ({ desktop }) => {
  const { page, backend } = desktop;
  await page.setViewportSize({ width: 1024, height: 700 });
  const text = '秋天的京都散步路線與咖啡館整理筆記清單收藏版本更新紀錄';
  // Every length around the card's line width, so some would end with one character.
  for (let n = 9; n <= 24; n += 1)
    await backend.client.works.create({
      title: text.slice(0, n),
      markdown: '',
      source: 'mac-app',
    });
  await page.reload();
  await expect(page.locator('.wcard__title')).toHaveCount(16);
  // Taller for the record, so every card is in the picture; the width stays.
  await page.setViewportSize({ width: 1024, height: 1400 });
  await shot(page, '04-titles');

  const lines = await page.evaluate<string[][]>(TITLE_LINES);
  // The card is narrow enough for the titles to wrap at all.
  const twoLines = lines.filter((l) => l.length === 2);
  expect(twoLines.length).toBeGreaterThan(4);
  // Longer titles are cut after two lines; one that fits never ends on a lone character.
  expect(twoLines.filter((l) => (l[1] ?? '').length < 2)).toEqual([]);
  await expect(page.locator('.wcard__title').first()).toHaveCSS('text-wrap-style', 'pretty');
  await expect(page.locator('main .page__title')).toHaveCSS('text-wrap-style', 'balance');
  // Deleting several asks first.
  for (const i of [0, 1])
    await page
      .locator('.wcard')
      .nth(i)
      .click({ modifiers: ['Meta'] });
  await page.keyboard.press('Meta+Backspace');
  await expect(page.locator('.dialog__title')).toHaveCSS('text-wrap-style', 'balance');
});

test('按鈕按下有回饋；減少動態效果只變顏色（QC-127）', async ({ desktop }) => {
  const { page } = desktop;
  await page.setViewportSize({ width: 1440, height: 900 });
  await goTo(page, 'Prompt');
  // Selectors rather than locators, so the computed colour can be read as a string.
  const buttons = [
    ['primary', 'Prompt', '.page--prompts .page__header .btn--primary'],
    ['ghost', 'Prompt', '.page--prompts .page__header .btn--ghost'],
    ['secondary', '匯入任務', 'main[aria-label="匯入任務"] .page__header .btn'],
  ] as const;
  const background = async (selector: string) =>
    String(
      await page.evaluate(
        `getComputedStyle(document.querySelector('${selector}')).backgroundColor`,
      ),
    );

  /** Press and hold, check, then let go away from the button so nothing is clicked. */
  const press = async (selector: string, moves: boolean) => {
    const target = page.locator(selector).first();
    await page.mouse.move(0, 0);
    await expect(target).toHaveCSS('translate', 'none');
    await target.hover();
    // Hovering changes the border only, so this is the colour a press must change.
    const resting = await background(selector);
    expect(resting).toMatch(/^(rgb|color|oklab)/);
    await page.mouse.down();
    await expect(target).toHaveCSS('translate', moves ? '0px 1px' : 'none');
    await expect.poll(() => background(selector)).not.toBe(resting);
    await shot(page, `07-pressed-${moves ? 'full' : 'reduced'}`);
    await page.mouse.move(0, 0);
    await page.mouse.up();
    await expect(target).toHaveCSS('translate', 'none');
  };

  for (const reduced of [false, true]) {
    await page.emulateMedia({ reducedMotion: reduced ? 'reduce' : 'no-preference' });
    for (const [kind, pageName, selector] of buttons) {
      await test.step(`${kind}${reduced ? '，減少動態效果' : ''}`, async () => {
        await goTo(page, pageName);
        await press(selector, !reduced);
      });
    }
  }
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('空狀態只放能用的操作；Prompt 頁打開就有選中的指令（QC-127）', async ({ desktop }) => {
  const { page } = desktop;
  await page.setViewportSize({ width: 1440, height: 900 });

  await test.step('AI 工作台沒有金鑰：只有「前往設定」', async () => {
    await goTo(page, 'AI 工作台');
    const empty = page.locator('.aiw__empty');
    await expect(empty.getByRole('button', { name: '前往設定' })).toBeVisible();
    await shot(page, '05-ai-empty');
    await expect(empty.getByRole('button')).toHaveCount(1);
  });

  await test.step('Prompt：沒有自訂指令時選中第一條內建指令', async () => {
    await goTo(page, 'Prompt');
    const editor = page.getByRole('region', { name: '指令編輯' });
    await expect(page.getByText('7 個內建 · 0 個自訂')).toBeVisible();
    await shot(page, '06-prompts');
    await expect(editor.getByRole('textbox', { name: '名稱' })).toHaveValue('潤色');
    await expect(editor.getByRole('textbox', { name: '名稱' })).toHaveJSProperty('readOnly', true);
    await expect(page.getByText('還沒有自訂指令')).toHaveCount(0);
  });

  await test.step('Prompt：刪掉最後一條自訂指令，回到第一條內建指令', async () => {
    const editor = page.getByRole('region', { name: '指令編輯' });
    await editor.getByRole('button', { name: '複製成自訂' }).click();
    await expect(editor.getByRole('textbox', { name: '名稱' })).toHaveValue('潤色（副本）');
    await editor.getByRole('button', { name: '刪除' }).click();
    await page.getByRole('dialog').getByRole('button', { name: '刪除' }).click();
    await expect(editor.getByRole('textbox', { name: '名稱' })).toHaveValue('潤色');
    await expect(page.getByText('還沒有自訂指令')).toHaveCount(0);
  });
});
