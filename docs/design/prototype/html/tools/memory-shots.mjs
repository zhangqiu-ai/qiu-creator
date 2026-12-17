// QC-277: shoots the memory prototype (html/memory/) into html/memory/shots/, puts the app of today beside the Mac
// screens it was captured for (docs/evidence/qc277/), and clicks the main flow through on both.
// Needs a Chromium (PROTO_CHROME, else Playwright's own) and ffmpeg.
// Run: node docs/design/prototype/html/tools/memory-shots.mjs [only | flow]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.resolve(here, '../memory');
const evidence = path.resolve(here, '../../../../evidence/qc277');
const only = process.argv[2] ?? '';

/** [the state, the app capture to put beside it] */
const MAC = [
  ['bot'],
  ['saved'],
  ['start', 'start'],
  ['drafted', 'drafted'],
  ['titled', 'titled'],
  ['fixed'],
  ['settings', 'settings'],
  ['forget', 'forget'],
  ['forgotten'],
  ['list'],
  ['off'],
  ['docmenu', 'docmenu'],
  ['titlemenu', 'titlemenu'],
  ['bang'],
  ['adapt', 'adapt'],
  ['fieldmenu', 'fieldmenu'],
  ['plan', 'plan'],
  ['filled', 'filled'],
  ['over'],
  ['sources', 'botsources'],
  ['opened'],
  ['many'],
  ['manyall'],
  ['chat', 'chat'],
  ['models', 'models'],
  ['noread'],
  ['changed'],
  ['none'],
  ['noneset'],
  ['alloff'],
  ['clash'],
  ['correct'],
  ['source'],
  ['startnoread'],
  ['startchanged'],
  ['setfail'],
];
const PHONE =
  'bot saved start drafted titled fixed settings forget forgotten list off docsheet titlemenu bang plan filled over sources opened many manyall chat models noread changed none noneset alloff clash source correct startnoread startchanged setfail offline'.split(
    ' ',
  );
/** Beside the app: where today's screen is worth comparing. The narrow window and the other languages too. */
const MORE = [
  ...['start', 'titled', 'filled', 'settings'].map((s) => [
    `mac-${s}-1280`,
    'mac.html',
    s,
    null,
    1280,
    800,
  ]),
  ...['start', 'titled', 'clash', 'forget'].flatMap((s) =>
    ['zh-Hant', 'en'].flatMap((lang) => [
      [`mac-${s}-${lang}`, 'mac.html', s, null, 1280, 800, lang],
      [`phone-${s}-${lang}`, 'phone.html', s, null, 402, 874, lang],
    ]),
  ),
];
const SHOTS = [
  ...MAC.map(([s, app]) => [`mac-${s}`, 'mac.html', s, app, 1440, 900]),
  ...PHONE.map((s) => [`phone-${s}`, 'phone.html', s, null, 402, 874]),
  ...MORE,
];

const exe = process.env.PROTO_CHROME;
const browser = await chromium.launch(exe ? { executablePath: exe } : {});
mkdirSync(path.join(dir, 'shots'), { recursive: true });

/** A page that fails on any script error or any request that leaves the disk. */
async function open(page, query, width, height) {
  const p = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce' });
  const bad = [];
  p.on('pageerror', (e) => bad.push(e.message));
  p.on('request', (r) => {
    if (!/^(file|data|blob):/.test(r.url())) bad.push(r.url());
  });
  await p.goto(`${pathToFileURL(path.join(dir, page))}?clean=1&${query}`);
  await p.waitForTimeout(300);
  return { p, bad };
}

for (const [name, page, show, app, width, height, lang] of only === 'flow' ? [] : SHOTS) {
  if (!name.includes(only)) continue;
  for (const theme of lang ? ['light'] : ['light', 'dark']) {
    const { p, bad } = await open(
      page,
      `theme=${theme}&show=${show}${lang ? `&lang=${lang}` : ''}`,
      width,
      height,
    );
    const file = path.join(dir, 'shots', `${name}-${theme}.jpg`);
    await p.screenshot({ path: file, quality: 80 });
    assert.deepEqual(bad, [], name);
    await p.close();
    const before = path.join(evidence, 'app', `${app}-${theme}.png`);
    if (!app || !existsSync(before)) continue;
    const join = `[0]scale=${width}:${height}[n];[n]pad=iw+16:ih:0:0:white[a];[a][1]hstack`;
    const out = path.join(evidence, `${name}-${theme}.jpg`);
    execFileSync(
      'ffmpeg',
      ['-v', 'error', '-y', '-i', before, '-i', file, '-filter_complex', join, '-q:v', '5', out],
      { stdio: 'inherit' },
    );
  }
}

/** 記住 → 起草 → 看到沒守住 → 修正 → 到設定忘記, by clicking only. */
async function flow(page, width, height, steps) {
  const { p, bad } = await open(page, 'show=bot', width, height);
  const text = () => p.locator('body').innerText();
  for (const [click, see, gone] of steps) {
    if (click) await p.locator(click).first().click();
    await p.waitForTimeout(1300);
    const now = await text();
    assert.ok(now.includes(see), `${page}: after ${click}, no 「${see}」`);
    if (gone) assert.ok(!now.includes(gone), `${page}: after ${click}, still 「${gone}」`);
  }
  assert.deepEqual(bad, []);
  await p.close();
  console.log(`flow ok: ${page}, ${steps.length} steps`);
}
if (only === '' || only === 'flow') {
  const LINE = '标题 21 字，超过你设定的 18 字';
  await flow('mac.html', 1440, 900, [
    [null, '要记住这条吗？'],
    ['[data-act="go"][data-v="saved"]', '已记住'],
    ['.creator-bot button[aria-label="关闭"]', '参考我的记忆'],
    ['[data-act="open"]', '阳台朝南，六平米'],
    ['[data-act="draft"]', 'AI 起草了 192 字'],
    ['[data-act="title"]', LINE],
    ['[data-act="cut"]', '发布前请核对事实', LINE],
    ['button[aria-label="设置"]', '会自动检查：标题最多 18 字'],
    ['[data-act="forget"][data-id="title"]', '这条记忆和它的来源原文会删除，不能恢复。'],
    ['[data-act="forgotten"]', '不要用感叹号', '标题不超过 18 字'],
  ]);
  await flow('phone.html', 402, 874, [
    [null, '要记住这条吗？'],
    ['[data-v="saved"]', '已记住'],
    ['.mp-tabs [data-v="start"]', '参考我的记忆'],
    ['[data-act="open"]', '阳台朝南，六平米'],
    ['.mp-brief .mp-ai', 'AI 起草了 192 字'],
    ['.mp-ai--link', LINE],
    ['.mp-unmet button', '发布前请核对事实', LINE],
    ['.mp-tool[data-v="chat"]', '附上 4 条记忆供参考'],
    ['[aria-label="设置"]', '会自动检查：标题最多 18 字'],
    ['.mp-mem[data-id="title"]', '删除来源'],
    ['[data-act="ask"]', '这条记忆和它的来源原文会删除，不能恢复。'],
    ['[data-act="gone"]', '不要用感叹号', '标题不超过 18 字'],
  ]);
}
if (only === '' || only === 'flow') {
  // never 「沒有附上」 beside a short list, and a long one opens in two presses
  const LEFT = '另有 5 条因数量限制没有附上';
  for (const [page, src, all, w, h] of [
    ['mac.html', '[data-act="src"]', '[data-act="all"]', 1440, 900],
    ['phone.html', '.mp-src', '[data-act="all"]', 402, 874],
  ]) {
    const short = await open(page, 'show=opened', w, h);
    assert.ok(!(await short.p.locator('body').innerText()).includes('没有附上'), page);
    await short.p.close();
    const { p, bad } = await open(page, 'show=many', w, h);
    const has = async (s) => (await p.locator('body').innerText()).includes(s);
    assert.ok((await has(LEFT)) && !(await has('楼层是六楼')), page);
    await p.locator(all).click();
    assert.ok(await has('楼层是六楼'), page);
    if (page === 'phone.html') await p.getByRole('button', { name: '完成' }).last().click();
    else await p.locator(src).click();
    assert.ok(!(await has(LEFT)), page);
    await p.locator(src).click();
    assert.ok(await has(LEFT), page);
    assert.deepEqual(bad, []);
    await p.close();
    console.log(`long list ok: ${page}`);
  }
}
await browser.close();
