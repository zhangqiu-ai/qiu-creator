import { expect, type Locator, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';
import { goTo, shellOf } from '../fixtures/nav.js';
import { showSideTab } from '../fixtures/side.js';

async function settings(page: Page) {
  await goTo(page, '設定');
  await page
    .getByRole('navigation', { name: '設定分類' })
    .getByRole('button', { name: '記憶與提醒' })
    .click();
  await expect(page.getByRole('heading', { name: '記憶與提醒' })).toBeFocused();
}

async function choose(page: Page, scope: Page | Locator, label: string, option: string) {
  const field = scope.getByRole('combobox', { name: label, exact: true });
  await field.click();
  await page.getByRole('option', { name: option, exact: true }).click();
  await expect(field).toHaveText(option);
}

test('記憶有來源與範圍，更正、停用、重新啟用和忘記都寫回 Mac', async ({ desktop }) => {
  const {
    page,
    backend: { client },
  } = desktop;
  const project = await client.projects.create({ name: '城市散步', color: 2 });
  await settings(page);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('新增記憶').click();
  await choose(page, page, '記憶範圍', '項目');
  await choose(page, page, '項目', project.name);
  await page.getByRole('textbox', { name: '要記住的內容' }).fill('標題用短句');
  await button('記住').click();
  const row = page.getByRole('article', { name: '標題用短句' });
  await expect(row).toContainText('由 AI 參考');
  await row.getByRole('button', { name: '來源', exact: true }).click();
  await expect(row).toContainText('使用者指定');
  await expect(row).not.toContainText(/user_statement|[0-9a-f]{8}-[0-9a-f]{4}-/i);
  await expect(row.getByText('標題用短句', { exact: true })).toHaveCount(2);
  const original = (await client.memory.list()).items[0];
  expect(original).toMatchObject({ scope: 'project', scope_id: project.id, status: 'active' });
  await choose(page, page, '篩選記憶範圍', '個人');
  await expect(row).toHaveCount(0);
  await choose(page, page, '篩選記憶範圍', '項目');
  await row.getByRole('button', { name: '更正' }).click();
  await page.getByRole('textbox', { name: '更正內容' }).fill('標題不超過 18 字');
  await button('儲存').click();
  const edited = page.getByRole('article', { name: '標題不超過 18 字' });
  await expect(edited).toContainText('會自動檢查：標題最多 18 字');
  await edited.getByRole('button', { name: '停用' }).click();
  await expect(edited).toContainText('已停用 · 啟用前不會再參考');
  expect((await client.memory.list()).items[0]).toMatchObject({
    status: 'disabled',
    content: '標題不超過 18 字',
  });
  await edited.getByRole('button', { name: '啟用', exact: true }).click();
  await expect(edited).toContainText('會自動檢查：標題最多 18 字');
  await button('忘記').click();
  const forgetDialog = page.getByRole('dialog', { name: '忘記這條記憶？' });
  await expect(forgetDialog).toContainText('這條記憶和它的來源原文會刪除，不能恢復。');
  await expect(forgetDialog).toContainText('用過它的對話還看得到，但之後不會再發給 AI。');
  await expect(forgetDialog).toContainText('作品、平台內容和其他記憶都不變。');
  await forgetDialog.getByRole('button', { name: '取消' }).click();
  await expect(edited).toBeVisible();
  await button('忘記').click();
  await page
    .getByRole('dialog', { name: '忘記這條記憶？' })
    .getByRole('button', { name: '忘記', exact: true })
    .click();
  await expect(edited).toHaveCount(0);
  expect((await client.memory.list()).items).toEqual([]);
});

test('主動提醒先建立目標，再授權規則，撤銷後仍保留目標', async ({ desktop }) => {
  const {
    page,
    backend: { client },
  } = desktop;
  await settings(page);
  await page.getByRole('tab', { name: '主動提醒' }).click();
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('新增目標').click();
  await expect(button('儲存目標')).toBeDisabled();
  await page.getByRole('textbox', { name: '目標名稱' }).fill('每週回顧草稿');
  await button('儲存目標').click();
  const goal = page.getByRole('article', { name: '每週回顧草稿' });
  await expect(goal).toContainText('尚未設定提醒');
  expect((await client.reminders.list()).rules).toEqual([]);
  await button('新增規則').click();
  await choose(page, goal, '觸發方式', '單次');
  await goal.getByLabel('提醒日期與時間').fill('2099-06-01T09:30');
  await choose(page, goal, '提醒條件', '今天無發布記錄');
  await goal.getByLabel('安靜開始').fill('22:00');
  await expect(button('授權並啟用提醒')).toBeDisabled();
  await goal.getByLabel('安靜結束').fill('08:00');
  await button('授權並啟用提醒').click();
  await expect(goal).toContainText('已授權');
  const [rule] = (await client.reminders.list()).rules;
  expect(rule).toMatchObject({
    authorized: true,
    trigger: { kind: 'once' },
    condition: 'not_published_today',
    channels: ['mac'],
    quiet: { start: '22:00', end: '08:00' },
  });
  await button('撤銷授權').click();
  await expect(goal).toContainText('未授權');
  const state = await client.reminders.list();
  expect(state.rules[0]).toMatchObject({ id: rule?.id, authorized: false });
  expect(state.goals[0]?.status).toBe('active');
  await button('重新授權').click();
  await expect(goal).toContainText('已授權');
  await button('完成目標').click();
  await page
    .getByRole('dialog', { name: '完成目標' })
    .getByRole('button', { name: '確認' })
    .click();
  await expect(goal).toContainText('已完成');
  expect((await client.reminders.list()).rules[0]?.authorized).toBe(false);
});

test('聊天可選讀寫模式與單一項目，作品助手只提供所屬項目', async ({ desktop }) => {
  const {
    page,
    backend: { client },
  } = desktop;
  await page.setViewportSize({ width: 1440, height: 900 });
  const project = await client.projects.create({ name: '河岸故事', color: 2 });
  const other = await client.projects.create({ name: '無關的項目', color: 1 });
  const work = await client.works.create({
    title: '河岸日記',
    markdown: '河岸晚霞',
    project_ids: [project.id],
  });
  await goTo(page, 'AI 工作台');
  await page
    .getByRole('main', { name: 'AI 工作台' })
    .getByRole('button', { name: '創作 Bot', exact: true })
    .click();
  const dialog = page.getByRole('dialog', { name: '創作 Bot' });
  await expect(dialog.getByRole('combobox', { name: '記憶模式' })).toHaveText('記憶讀寫');
  await choose(page, dialog, '記憶項目', project.name);
  await choose(page, dialog, '記憶模式', '只讀記憶');
  await expect(dialog.getByText('仍保留聊天記錄')).toBeVisible();
  await choose(page, dialog, '記憶模式', '不讀不寫');
  await dialog.getByRole('textbox', { name: '交辦訊息' }).fill('有幾篇文章');
  await dialog.getByRole('button', { name: '傳送', exact: true }).click();
  await expect(dialog.getByRole('article').filter({ hasText: '有幾篇文章' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  if ((await shellOf(page)) === 'v1') return;
  await goTo(page, '全部作品');
  await page.getByText(work.title, { exact: true }).first().click();
  await showSideTab(page, 'AI');
  const panel = page.getByRole('complementary', { name: 'AI，作品 AI 助手' });
  await choose(page, panel, '記憶模式', '只讀記憶');
  await panel.getByRole('combobox', { name: '記憶項目' }).click();
  await expect(page.getByRole('option', { name: other.name })).toHaveCount(0);
  await page.getByRole('option', { name: project.name }).click();
  await expect(panel.getByRole('combobox', { name: '記憶項目' })).toHaveText(project.name);
});

test('空白作品起草卡顯示單次參考我的記憶勾選，無適用記憶時隱藏', async ({ desktop }) => {
  const {
    page,
    backend: { client },
  } = desktop;
  if ((await shellOf(page)) === 'v1') return;
  const work = await client.works.create({
    title: '陽台種番茄',
    markdown: '',
  });
  await goTo(page, '全部作品');
  await page.getByText(work.title, { exact: true }).first().click();
  await expect(page.getByRole('checkbox', { name: '參考我的記憶' })).toHaveCount(0);

  await client.memory.apply({ op: 'remember', scope: 'personal', content: '標題不超過 18 字' });
  await expect(page.getByRole('checkbox', { name: '參考我的記憶' })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: '參考我的記憶' })).toBeChecked();
  await page.getByRole('button', { name: /1 條/ }).click();
  await expect(page.getByText('標題不超過 18 字')).toBeVisible();
  await page.getByRole('checkbox', { name: '參考我的記憶' }).click();
  await expect(page.getByRole('checkbox', { name: '參考我的記憶' })).not.toBeChecked();
  await expect(page.getByText('這次不用')).toBeVisible();
});
