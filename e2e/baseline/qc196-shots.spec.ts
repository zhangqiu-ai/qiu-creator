import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';
import { goTo } from '../fixtures/nav.js';

/*
 * QC-196 evidence: a work's window in 創作, 適配 and 發布, saved and with a save that failed,
 * light and dark. Run once before the change and once after into two folders:
 *
 *   QC_SHELL=v2 QC196_SHOTS=<dir> pnpm exec playwright test --config=e2e/baseline/playwright.config.ts qc196-shots
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT =
  process.env['QC196_SHOTS'] ?? path.join(here, '..', '..', 'docs', 'evidence', 'qc196', 'after');

const pane = (page: Page) => page.locator('.tab-pane:not([hidden])');

async function shot(page: Page, name: string): Promise<void> {
  await page.mouse.move(640, 400);
  // After the stage key the pill stays open 900 ms.
  await page.waitForTimeout(1100);
  await page.screenshot({ path: path.join(OUT, `${name}.png`) });
}

const STAGES = [
  ['創作', 'Alt+Meta+Digit1', 'create'],
  ['適配', 'Alt+Meta+Digit2', 'adapt'],
  ['發布', 'Alt+Meta+Digit3', 'publish'],
] as const;

test('QC-196 shots', async ({ desktop }) => {
  test.setTimeout(180_000);
  mkdirSync(OUT, { recursive: true });
  const { page, backend } = desktop;
  const title = '阳台种番茄的第一个夏天';
  const work = await backend.client.works.create({
    title,
    markdown: `# ${title}\n\n今年春天，我在六平米的阳台上种了四棵番茄。\n`,
    source: 'mac-app',
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.locator('html')).toHaveAttribute('data-shell', 'v2');
  await goTo(page, '全部作品');
  await page.locator('.card-grid .wcard').filter({ hasText: title }).first().click();
  await expect(pane(page).locator('.v2-modebar')).toBeVisible();
  const status = pane(page).getByRole('contentinfo', { name: '狀態列' });

  const all = async (prefix: string) => {
    for (const [name, key, mode] of STAGES) {
      await pane(page).locator('.v2-status').click();
      await page.keyboard.press(key);
      await expect(pane(page)).toHaveAttribute('data-mode', mode);
      await shot(page, `${prefix}-${name}`);
    }
  };
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.keyboard.press('Alt+Meta+Digit1');
    await expect(status).toContainText('已儲存');
    await all(`${scheme}-已儲存`);
  }
  await page.emulateMedia({ colorScheme: 'light' });

  // Every save of this work fails (in the service: the app reaches it from its main process).
  const service = backend.works;
  const patch = service.patch.bind(service);
  service.patch = (id, input) => {
    if (id === work.id) throw new Error('disk full');
    return patch(id, input);
  };
  await page.keyboard.press('Alt+Meta+Digit1');
  await pane(page).locator('.qc-md-editor__content p').last().click();
  await page.keyboard.press('End');
  await page.keyboard.type('存不进去的句子');
  await expect(status).toContainText('儲存失敗');
  await all('light-儲存失敗');
});
