import { expect, type Locator, type Page } from '@playwright/test';
import { ok, streamed } from '../../services/mac-server/test/fake-ai.js';
import { test } from '../fixtures/desktop.js';
import { checkLayout, settle } from '../fixtures/layout.js';
import { switchToV2 } from '../fixtures/shell.js';
import { showSideTab } from '../fixtures/side.js';
import { rewriteReply, yejianRewrite } from '../fixtures/yejian.js';

/*
 * QC-268, from the third round with real models (here against local fakes; CREATORHUB_HOME is
 * temporary): a selection covers only the blocks with something selected, and the menu's count,
 * what is sent and what is written are that same range; no edits and nothing to add are said in
 * the page, not as failures; the comparison reads as body text.
 */

const P1 = '今年春天，我在六平米的阳台上种了四棵番茄。';
const P2 = '光照比肥料重要，搭架要趁早。';
const LIST = '- 花盆\n- 竹竿和绳子';
const P3 = '收成在六月底。';
const BODY = `${P1}\n\n${P2}\n\n${LIST}\n\n${P3}\n`;

const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const content = (page: Page): Locator => pane(page).locator('.qc-md-editor__content');
const note = (page: Page): Locator => pane(page).locator('.cr-note');
const diff = (page: Page): Locator => pane(page).locator('.inline-ai__diff--written');

type Desktop = Parameters<Parameters<typeof test>[2]>[0]['desktop'];

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['QC268_SHOTS'];
  if (dir !== undefined) await page.screenshot({ path: `${dir}/${name}.png` });
}

async function open({ page, backend }: Desktop, markdown: string) {
  const c = backend.client;
  await c.ai.setKey('anthropic', 'fake-anthropic-key');
  await c.ai.consent('anthropic', backend.ai.providerStatus('anthropic').notice.version);
  const work = await c.works.create({ title: '阳台种番茄', markdown, source: 'mac-app' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await switchToV2(page);
  await page
    .getByRole('navigation', { name: '主導航' })
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
  await page.locator('.card-grid .wcard').filter({ hasText: '阳台种番茄' }).first().click();
  await expect(pane(page)).toHaveAttribute('data-mode', 'create');
  return async () => (await c.works.get(work.id)).markdown;
}

const menu = (page: Page): Locator => page.getByRole('menu', { name: '用 AI 寫這篇' });
const openMenu = (page: Page): Promise<void> =>
  pane(page).getByRole('button', { name: '用 AI 寫這篇' }).click();

/** Drag from the start of `from` to `x` pixels into `to`. */
async function drag(page: Page, from: Locator, to: Locator, x: number): Promise<void> {
  const a = await from.boundingBox();
  const b = await to.boundingBox();
  if (a === null || b === null) throw new Error('nothing to drag over');
  await page.mouse.move(a.x + 1, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + 40, b.y + b.height / 2, { steps: 5 });
  await page.mouse.move(b.x + x, b.y + b.height / 2, { steps: 5 });
  await page.mouse.up();
}

/** The last request's part to rewrite. */
const sent = ({ upstream }: Desktop, tag: string): string => {
  const text = JSON.stringify(upstream.for('anthropic').at(-1)).replaceAll('\\\\n', '\n');
  const all = text.replaceAll('\\n', '\n');
  const from = all.lastIndexOf(`<${tag}>\n`) + tag.length + 3;
  return all.slice(from, all.indexOf(`\n</${tag}>`, from));
};

test('v2 選取範圍只算真的選到的段落：選單字數、送出、寫回一致（QC-268）', async ({ desktop }) => {
  test.setTimeout(150_000);
  const { page, upstream } = desktop;
  const markdown = await open(desktop, BODY);
  const p = (text: string) => content(page).locator('p').filter({ hasText: text });

  const cases: { name: string; pick: () => Promise<void>; words: number; source: string }[] = [
    {
      name: '連點三下',
      pick: () => p('今年春天').click({ clickCount: 3 }),
      words: 19,
      source: P1,
    },
    {
      name: '拖到下一段開頭',
      pick: () => drag(page, p('今年春天'), p('光照'), 0),
      words: 19,
      source: P1,
    },
    {
      name: '真的跨兩段',
      pick: () => drag(page, p('今年春天'), p('光照'), 60),
      words: 31,
      source: `${P1}\n\n${P2}`,
    },
    {
      name: '清單最後一項：整個清單，不含後面那段',
      pick: () => content(page).locator('li').filter({ hasText: '竹竿' }).click({ clickCount: 3 }),
      words: 7,
      source: LIST,
    },
  ];
  for (const [i, { name, pick, words, source }] of cases.entries()) {
    await test.step(name, async () => {
      await pick();
      await openMenu(page);
      await expect(menu(page)).toContainText(`選取的一段 · ${String(words)} 字`);
      await expect(content(page).locator('[data-ai-sel]')).toHaveCount(source.split('\n\n').length);
      if (i === 0) await shot(page, 'r3-1-selection');
      const made = `改写后的第${String(i + 1)}句。`;
      upstream.script('anthropic', ok('anthropic', made));
      await menu(page).getByRole('menuitem', { name: '潤色' }).click();
      await expect(diff(page).locator('ins')).toContainText(made);
      expect(sent(desktop, '要改寫的段落')).toBe(source);
      await expect.poll(markdown).toBe(BODY.replace(source, made));
      await pane(page).locator('.cand-bar--ok').getByRole('button', { name: /^復原/ }).click();
      await expect.poll(markdown).toBe(BODY);
      await expect(diff(page)).toHaveCount(0);
    });
  }

  await test.step('右側對話：同一個範圍', async () => {
    await showSideTab(page, 'AI');
    await p('今年春天').click({ clickCount: 3 });
    await expect(page.getByRole('button', { name: /^本輪目標/ })).toContainText('19');
    // Says nothing new: what does is checked with a request of its own.
    const made = P1.replace('今年春天', '春天');
    upstream.script('anthropic', rewriteReply('anthropic', made));
    await yejianRewrite(page, '潤色');
    await expect.poll(markdown).toBe(BODY.replace(P1, made));
    expect(sent(desktop, '目標原文')).toBe(P1);
  });
});

test('v2 沒有改動、沒有要接的：在標題下用中性提示說明，不給撤銷（QC-268）', async ({ desktop }) => {
  test.setTimeout(120_000);
  const { page, backend, upstream } = desktop;
  const markdown = await open(desktop, BODY);

  const unchanged = async () => {
    await expect(note(page)).toContainText('AI 沒有改動任何地方，原稿和原來一樣。');
    await expect(note(page)).toHaveAttribute('data-tone', 'plain');
    await expect(note(page).getByRole('button', { name: '撤銷' })).toHaveCount(0);
    expect(await markdown()).toBe(BODY);
  };

  await test.step('整篇補細節，一字未改', async () => {
    upstream.script('anthropic', ok('anthropic', BODY.trimEnd()));
    await openMenu(page);
    await menu(page).getByRole('menuitem', { name: '補細節' }).click();
    await unchanged();
    await settle(page);
    expect(await checkLayout(page)).toEqual([]);
    await shot(page, 'r3-2-unchanged');
    await note(page).getByRole('button', { name: '關閉' }).click();
    await expect(note(page)).toHaveCount(0);
  });

  await test.step('從選字列潤色一段，也在同一個位置說', async () => {
    await content(page).locator('p').first().click({ clickCount: 3 });
    await page.getByRole('button', { name: '問 AI' }).click();
    upstream.script('anthropic', ok('anthropic', P1));
    await page.getByRole('dialog').getByRole('button', { name: '潤色', exact: true }).click();
    await unchanged();
  });

  await test.step('接著往下寫：沒有能接的內容，可以再試一次', async () => {
    // The server's answer for an empty reply, whichever code it gives it today.
    backend.db.exec(`CREATE TEMP TRIGGER nothing_to_add AFTER UPDATE ON ai_jobs
      WHEN NEW.error_code = 'invalid_output' BEGIN
        UPDATE ai_jobs SET error_code = 'nothing_to_add' WHERE id = NEW.id;
      END`);
    upstream.script('anthropic', ok('anthropic', ' '));
    const goOn = pane(page).locator('.cr-more').getByRole('button', { name: '接著往下寫' });
    await goOn.click();
    await expect(note(page)).toContainText(
      '這次沒有能接的內容：文章可能已經寫完，或需要你先補充資料。原稿沒有變動。',
    );
    await expect(note(page)).toHaveAttribute('data-tone', 'plain');
    await expect(note(page)).toHaveAttribute('role', 'status');
    await expect(note(page).getByRole('button', { name: '撤銷' })).toHaveCount(0);
    expect(await markdown()).toBe(BODY);
    await settle(page);
    expect(await checkLayout(page)).toEqual([]);
    await shot(page, 'r3-4-nothing-to-add');
  });

  await test.step('右側對話：提示依發生的時間排，之後的回覆在它下面', async () => {
    await showSideTab(page, 'AI');
    const panel = page.getByRole('complementary', { name: 'AI，作品 AI 助手' });
    const said = panel.locator('.ai2__notice');
    await expect(said).toContainText('這次沒有能接的內容');
    const box = panel.getByRole('textbox', { name: '交代這篇作品' });
    const ask = async (question: string, answer: string) => {
      upstream.script('anthropic', streamed('anthropic', { chunks: [answer] }));
      await box.fill(question);
      await box.press('Enter');
      await expect(panel.locator('.yj-a').last()).toContainText(answer);
    };
    /** The thread from top to bottom. */
    const order = async (...texts: string[]) => {
      const thread = await panel.locator('.yj-thread__in').innerText();
      const at = texts.map((text) => thread.indexOf(text));
      expect(at).not.toContain(-1);
      expect(at).toEqual([...at].sort((a, b) => a - b));
    };
    await ask('还缺什么资料？', '缺采收的日期。');
    await order('這次沒有能接的內容', '还缺什么资料？', '缺采收的日期。');
    await shot(page, 'r5-order');

    // 「沒有改動」 is the same kind of note: below what was said before it, above what comes after.
    // The first paragraph is still selected, so it is what is sent.
    upstream.script('anthropic', ok('anthropic', P1));
    await openMenu(page);
    await menu(page).getByRole('menuitem', { name: '補細節' }).click();
    await unchanged();
    await expect(said).toContainText('這次沒有產生修改');
    await order('缺采收的日期。', '這次沒有產生修改');
    await ask('那先这样。', '好的，先放着。');
    await order('缺采收的日期。', '這次沒有產生修改', '那先这样。', '好的，先放着。');
    await settle(page);
    expect(await checkLayout(page)).toEqual([]);
  });

  await test.step('重試能寫時照常接上', async () => {
    upstream.script('anthropic', ok('anthropic', ' '));
    await pane(page).locator('.cr-more').getByRole('button', { name: '接著往下寫' }).click();
    await expect(note(page)).toContainText('這次沒有能接的內容');
    upstream.script('anthropic', ok('anthropic', '明年再种。'));
    await note(page).getByRole('button', { name: '重試' }).click();
    await expect(note(page)).toContainText('AI 接著寫了');
    await expect.poll(markdown).toContain('明年再种。');
  });
});

test('v2 改寫對照：第一行是標題也用正文字級，不露出記號（QC-268）', async ({ desktop }) => {
  const { page, upstream } = desktop;
  const before = '# 阳台种番茄\n\n先装 `drip` 滴灌。**光照**比肥料重要。\n';
  const after = '# 阳台种番茄\n\n先装好 `drip` 滴灌。**光照**比肥料重要。\n';
  const markdown = await open(desktop, before);
  upstream.script('anthropic', ok('anthropic', after.trimEnd()));
  await openMenu(page);
  await menu(page).getByRole('menuitem', { name: '潤色' }).click();
  await expect.poll(markdown).toBe(after);
  await expect(diff(page)).toBeVisible();
  const size = (selector: string) =>
    page.evaluate<string>(`getComputedStyle(document.querySelector('${selector}')).fontSize`);
  expect(await size('.tab-pane:not([hidden]) .inline-ai__diff--written')).toBe(
    await size('.tab-pane:not([hidden]) .qc-md-editor__content p'),
  );
  await expect(diff(page)).not.toContainText(/[#`*]/);
  await expect(diff(page).locator('del')).toHaveText('先装 drip 滴灌。');
  await expect(diff(page).locator('ins')).toHaveText('先装好 drip 滴灌。');
  await settle(page);
  expect(await checkLayout(page)).toEqual([]);
  await shot(page, 'r3-3-comparison');
});
