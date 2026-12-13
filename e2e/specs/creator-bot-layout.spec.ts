import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { translate, type MessageKey } from '../../packages/i18n/src/index.js';
import { test } from '../fixtures/desktop.js';
import { settle } from '../fixtures/layout.js';
import { LANGS, SHORT_SIZES, SIZES } from '../fixtures/layout-matrix.js';
import { LONG_PROJECT, LONG_TITLE, setLanguage, TAGS } from '../fixtures/layout-stress.js';

const captureDir = process.env['QC_BOT_CAPTURE_DIR']?.trim();
const normal =
  process.env['QC_E2E_MOTION'] !== 'on' &&
  process.env['QC_E2E_LANE'] !== 'v1' &&
  process.env['QC_SHELL'] !== 'v1';

async function capture(page: Page, name: string) {
  if (!normal || !captureDir) return;
  await mkdir(captureDir, { recursive: true });
  await page.screenshot({ path: path.join(captureDir, `creator-bot-${name}.png`) });
}

const paragraph =
  '午後的光從窗簾邊緣照進來，桌面靠窗的一側很亮，螢幕卻映著背後的書架。把椅子往牆邊移了半步，才看清楚照片裡的細節。';
const watch = '持續追蹤公眾號的發布檢查。這篇文章的背景如下。\n' + paragraph.repeat(12);
const followUp = '有幾篇文章？';

async function inView(control: Locator) {
  await expect(control).toBeVisible();
  await expect(control).toBeInViewport({ ratio: 0.99 });
}

// The thread and the growing textarea can scroll vertically. The rest of the
// dialog must fit, including the controls below the input. Only an ellipsized
// label may have a wider text run than its box. The e2e project has no DOM lib.
async function checkDialog(page: Page) {
  const violations = await page.evaluate<string[]>(`(() => {
    const modal = document.querySelector('[aria-modal="true"]');
    if (!modal) return ['missing modal'];
    const problems = [];
    if (document.documentElement.scrollWidth > innerWidth + 1) problems.push('window overflow');
    const controls = [];
    for (const el of [modal, ...modal.querySelectorAll('*')]) {
      if (!(el instanceof HTMLElement) || el.clientWidth < 2 || el.clientHeight < 2) continue;
      const style = getComputedStyle(el);
      const name = el.getAttribute('aria-label') || el.textContent.trim().slice(0, 32) || el.tagName;
      if (el.scrollWidth > el.clientWidth + 1 && style.textOverflow !== 'ellipsis')
        problems.push(name + ' exceeds width by ' + (el.scrollWidth - el.clientWidth));
      if (el.matches('textarea,[role="log"]') || el.closest('[role="log"]')) continue;
      if (el.scrollHeight > el.clientHeight + 1 && style.overflowY !== 'visible')
        problems.push(name + ' exceeds height by ' + (el.scrollHeight - el.clientHeight));
    }
    for (const el of modal.querySelectorAll('button,textarea,[role="log"]')) {
      if (el.parentElement.closest('[role="log"]')) continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      // Select mirrors its value in an inert form field. Assert that this field
      // cannot be painted, focused or clicked. Its visible trigger is still tested.
      if (el.matches('textarea[aria-hidden="true"]')) {
        const style = getComputedStyle(el);
        if (r.width > 1 || r.height > 1 || el.tabIndex !== -1 ||
            style.opacity !== '0' || style.pointerEvents !== 'none')
          problems.push('hidden form field is exposed');
        continue;
      }
      const name = el.getAttribute('aria-label') || el.textContent.trim().slice(0, 32);
      if (r.left < -1 || r.right > innerWidth + 1 || r.top < -1 || r.bottom > innerHeight + 1)
        problems.push(name + ' outside viewport');
      if (el.matches('[role="log"]')) {
        if (r.height < 120) problems.push('no room to read messages');
      } else if (!el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))) {
        problems.push(name + ' covered');
      }
      for (const other of controls) {
        const w = Math.min(r.right, other.r.right) - Math.max(r.left, other.r.left);
        const h = Math.min(r.bottom, other.r.bottom) - Math.max(r.top, other.r.top);
        if (w > 2 && h > 2) problems.push(name + ' overlaps ' + other.name);
      }
      controls.push({name, r});
    }
    return problems;
  })()`);
  expect(violations).toEqual([]);
}

// AI Studio has no right inspector. At 760 the left sidebar is always a rail.
for (const lang of LANGS) {
  for (const side of ['expanded', 'rail'] as const) {
    test(`創作 Bot 桌面寬度與長文交辦 · ${lang} · ${side}`, async ({ desktop }) => {
      const { client } = desktop.backend;
      const project = await client.projects.create({ name: LONG_PROJECT, color: 3 });
      const work = await client.works.create({
        title: LONG_TITLE,
        markdown: ['# ' + LONG_TITLE, ...Array<string>(24).fill(paragraph)].join('\n\n'),
        tags: TAGS,
        project_ids: [project.id],
        source: 'mac-app',
      });
      const page = await setLanguage(desktop, lang);
      const exact = (key: MessageKey) => ({ name: translate(lang, key), exact: true });
      const start = side === 'rail' ? { width: 760, height: 640 } : { width: 1280, height: 900 };
      const prefix = `${lang}-${side}`;
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.emulateMedia({ colorScheme: 'light' });
      const frame = page.getByRole('group', exact('shell.windowControls'));
      const collapse = frame.getByRole('button', exact('shell.collapseSidebar'));
      const expand = frame.getByRole('button', exact('shell.expandSidebar'));
      await expect(collapse).toBeEnabled();
      if (side === 'rail') {
        await collapse.click();
        await expect(expand).toBeEnabled();
      }
      await page.setViewportSize(start);
      await settle(page);
      if (side === 'rail') await expect(expand).toBeDisabled();
      const nav = page.getByRole('navigation', exact('shell.mainNav'));
      await nav.getByRole('button', exact('shell.navAi')).click();
      const entry = page
        .getByRole('main', exact('ai.page'))
        .getByRole('button', exact('bot.title'));
      await inView(entry);
      await entry.click();
      const dialog = page.getByRole('dialog', exact('bot.title'));
      const button = (key: MessageKey) => dialog.getByRole('button', exact(key));
      const log = dialog.getByRole('log', exact('bot.thread'));
      const input = dialog.getByRole('textbox', exact('bot.message'));
      const send = button('bot.send');
      const pick = button('bot.pick');
      await expect(send).toBeDisabled();
      await pick.click();
      const picker = page.getByRole('dialog', exact('bot.pick'));
      const choice = picker.getByRole('button', { name: work.title, exact: true });
      await inView(choice);
      await choice.click();
      await expect(picker).toBeHidden();
      await expect(pick).toHaveText(work.title);
      await input.fill(watch);
      await expect(input).toHaveValue(watch);
      await settle(page);
      await inView(send);
      await expect(send).toBeEnabled();
      await checkDialog(page);
      await capture(page, `${prefix}-${String(start.width)}x${String(start.height)}-compose`);
      await send.click();
      const row = log.getByRole('article').filter({ hasText: '持續追蹤公眾號的發布檢查' });
      const status = row.getByRole('status');
      const stop = row.getByRole('button', exact('ai.stop'));
      await expect(status).toHaveText(translate(lang, 'bot.waiting'));
      await expect(row).toContainText(work.title);
      await expect(row.locator('time').last()).toContainText(
        translate(lang, 'bot.next', { time: '' }).trim(),
      );
      expect((await client.bot.list()).items).toMatchObject([
        { text: watch, work_id: work.id, status: 'waiting', next_run_at: expect.any(String) },
      ]);
      await expect(input).toHaveValue('');
      await input.fill(followUp);

      for (const { width, height } of [...SIZES, ...SHORT_SIZES]) {
        if (width === 760 && side === 'expanded') continue;
        await page.setViewportSize({ width, height });
        for (const colorScheme of ['light', 'dark'] as const) {
          const variant = `${prefix}-${String(width)}x${String(height)}-${colorScheme}`;
          await test.step(variant, async () => {
            await page.emulateMedia({ colorScheme });
            await settle(page);
            await stop.scrollIntoViewIfNeeded();
            await inView(status);
            await inView(stop);
            await expect(stop).toBeEnabled();
            await inView(log);
            await inView(input);
            await inView(pick);
            await inView(button('bot.clear'));
            await inView(button('yejian.langModel'));
            await inView(send);
            await expect(send).toBeEnabled();
            await expect(input).toHaveValue(followUp);
            await expect(pick).toHaveText(work.title);
            await checkDialog(page);
            await capture(page, `${variant}-waiting`);
          });
        }
      }
      await page.setViewportSize(start);
      await settle(page);
      await button('bot.clear').click();
      await expect(button('bot.clear')).toHaveCount(0);
      await send.click();
      const answer = log.getByRole('article').filter({ hasText: followUp });
      await expect(answer.getByRole('status')).toHaveText(translate(lang, 'bot.succeeded'));
      await expect(status).toHaveText(translate(lang, 'bot.waiting'));
      await stop.click();
      await expect(status).toHaveText(translate(lang, 'bot.cancelled'));
      await expect(stop).toHaveCount(0);
      expect(desktop.upstream.seen).toHaveLength(0);
    });
  }
}
