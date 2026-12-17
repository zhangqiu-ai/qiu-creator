// QC-286: shoots the Bot prototype (html/bot/) into html/bot/shots/, films the waiting (the real thing, frame by
// frame) and clicks both main flows through on the iPhone and the Mac.
// Needs a Chromium (PROTO_CHROME, else Playwright's own) and ffmpeg.
// Run: node docs/design/prototype/html/tools/bot-shots.mjs [only | flow | film]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.resolve(here, '../bot');
const out = path.join(dir, 'shots');
const only = process.argv[2] ?? '';
const STATES =
  'home newhome brief briefdone say cut join work look undone partial cutwork edit later2 stats assets web source noweb weekly batch trash trashed draft image expired wait wait8 wait20 stopped failed stale2 tech today detail one todo all week group oldest missing choose picked empty long used menu time memory settled remind reminded sched schedon schededit schedfri schedpause due duepaused dueedit duefail missed setpage set setmuted setoff setpaused setedit setempty setfail'.split(
    ' ',
  );
const LANGS = [
  'wait20',
  'stale2',
  'today',
  'detail',
  'memory',
  'reminded',
  'work',
  'trash',
  'later2',
  'briefdone',
  'home',
  'draft',
  'sched',
  'due',
  'set',
];
const SIZE = { 'phone.html': [402, 874], 'mac.html': [1440, 900] };
const exe = process.env.PROTO_CHROME;
const browser = await chromium.launch(exe ? { executablePath: exe } : {});
mkdirSync(out, { recursive: true });

/** A page that fails on any script error or any request that leaves the disk. */
async function open(page, query, { motion = false, size = SIZE[page] } = {}) {
  const p = await browser.newPage({
    viewport: { width: size[0], height: size[1] },
    reducedMotion: motion ? 'no-preference' : 'reduce',
  });
  const bad = [];
  p.on('pageerror', (e) => bad.push(e.message));
  p.on('request', (r) => {
    if (!/^(file|data|blob):/.test(r.url())) bad.push(r.url());
  });
  await p.goto(`${pathToFileURL(path.join(dir, page))}?clean=1&${query}`);
  return { p, bad };
}

const SHOTS = ['phone', 'mac'].flatMap((d) => [
  ...STATES.flatMap((s) =>
    ['light', 'dark'].map((theme) => [`${d}-${s}-${theme}`, d, `show=${s}&theme=${theme}`]),
  ),
  ...LANGS.flatMap((s) =>
    ['zh-Hant', 'en'].map((lang) => [`${d}-${s}-${lang}-light`, d, `show=${s}&lang=${lang}`]),
  ),
]);
for (const [name, d, query] of ['flow', 'film'].includes(only) ? [] : SHOTS) {
  if (!name.includes(only)) continue;
  const { p, bad } = await open(`${d}.html`, query);
  await p.waitForTimeout(250);
  // nothing may stick out sideways
  const wide = await p.evaluate(() =>
    [...globalThis.document.querySelectorAll('.bx, .bx *, .bp-sheet *')]
      .filter(
        (x) =>
          // its unseen touch area is wider than the number on purpose
          !x.matches('.bx-cite') &&
          x.scrollWidth > x.clientWidth + 1 &&
          globalThis.getComputedStyle(x).overflowX === 'visible' &&
          x.clientWidth > 0 &&
          globalThis.getComputedStyle(x).display !== 'inline',
      )
      .map((x) => x.className || x.tagName),
  );
  assert.deepEqual(wide, [], name);
  assert.deepEqual(bad, [], name);
  await p.screenshot({ path: path.join(out, `${name}.jpg`), quality: 82 });
  await p.close();
}

/** Films a page while it is being used; frames keep the time they really had. */
async function film(name, page, query, seconds, act) {
  const { p, bad } = await open(page, query, { motion: true });
  const cdp = await p.context().newCDPSession(p);
  const frames = [];
  cdp.on('Page.screencastFrame', (f) => {
    frames.push([f.metadata.timestamp, f.data]);
    void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId });
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92 });
  await act(p);
  await p.waitForTimeout(seconds * 1000);
  await cdp.send('Page.stopScreencast');
  assert.deepEqual(bad, []);
  await p.close();
  const tmp = mkdtempSync(path.join(tmpdir(), 'qc286-'));
  const list = frames.map(([at, data], i) => {
    const file = path.join(tmp, `${String(i)}.jpg`);
    writeFileSync(file, Buffer.from(data, 'base64'));
    return `file '${file}'\nduration ${Math.max(0.001, (frames[i + 1]?.[0] ?? at + 0.8) - at).toFixed(4)}`;
  });
  writeFileSync(path.join(tmp, 'list'), list.join('\n'));
  const file = path.join(out, `${name}.mp4`);
  execFileSync('ffmpeg', [
    ...['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', path.join(tmp, 'list')],
    ...['-vf', 'fps=30,scale=trunc(iw/2)*2:-2', '-c:v', 'libx264', '-crf', '20'],
    ...['-pix_fmt', 'yuv420p', '-movflags', '+faststart', file],
  ]);
  rmSync(tmp, { recursive: true });
  console.log(`film ok: ${name}, ${frames.length} frames`);
  return file;
}
if (only === '' || only === 'film') {
  const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const answer = await film('film-answer', 'phone.html', 'show=home', 2.2, async (p) => {
    await wait(700);
    await p.locator('#input').fill('我今天发了几个作品');
    await wait(500);
    await p.locator('#send').click();
    await p.locator('[data-act="work"]').first().waitFor();
    await wait(1600);
    await p.locator('[data-act="work"]').nth(1).click();
    await wait(1500);
    await p.locator('.bx-copy').first().click();
  });
  const retry = await film('film-retry', 'phone.html', 'show=fail', 2.6, async (p) => {
    await p.locator('[data-act="retry"]').waitFor();
    await wait(1300);
    await p.locator('[data-act="retry"]').click();
    await p.locator('[data-act="work"]').first().waitFor();
  });
  const work = await film('film-work', 'phone.html', 'show=home', 2.4, async (p) => {
    await wait(500);
    await p.locator('#input').fill('把冬天阳台那篇改短，补齐抖音资料，明早提醒我发');
    await wait(500);
    await p.locator('#send').click();
    await wait(1800);
    await p.locator('#input').fill('开头也口语一点');
    await wait(400);
    await p.locator('#send').click();
    await p.locator('[data-act="view"]').first().waitFor();
    await wait(1800);
    await p.locator('[data-act="view"]').first().click();
    await wait(1800);
    await p.locator('.bp-sheet [data-close]').click();
    await wait(500);
    await p.locator('[data-act="settle"]').click();
  });
  await film('film-mac', 'mac.html', 'show=dowork', 1.6, async (p) => {
    await p.locator('[data-act="view"]').first().waitFor();
    await wait(1400);
    await p.locator('[data-act="view"]').first().click();
    await wait(1600);
    await p.locator('[data-act="undone"]').first().click();
    await wait(900);
  });
  // the same films as eight stills, for reading without playing
  for (const [file, from, every] of [
    [answer, 1.2, 1.15],
    [retry, 2.5, 0.62],
    [work, 1, 1.6],
  ])
    execFileSync('ffmpeg', [
      ...['-v', 'error', '-y', '-ss', String(from), '-i', file],
      ...['-vf', `fps=1/${every},scale=300:-2,tile=8x1:padding=8:color=white`, '-frames:v', '1'],
      ...['-q:v', '4', file.replace('.mp4', '-strip.jpg')],
    ]);
}

if (only === '' || only === 'flow') {
  for (const page of ['phone.html', 'mac.html']) {
    const phone = page === 'phone.html';
    const ask = phone ? '#input' : '.bot-input';
    // one: ask, wait, two works, open one, copy
    {
      const { p, bad } = await open(page, 'show=home', { motion: true });
      await p.locator(ask).fill('我今天发了几个作品');
      await p.locator(ask).press('Enter');
      await p.locator('.bx-wait').waitFor();
      const wait = await p.locator('.bx').last().innerText();
      assert.ok(!/处理|执行中|gemini|步/.test(wait), `${page}: the wait shows ${wait}`);
      await p.getByText('今天发布了 2 件，都是视频。').first().waitFor();
      await p.locator('[data-act="work"]').first().waitFor();
      assert.equal(await p.locator('[data-act="work"]').count(), 2);
      await p.locator('[data-act="work"]').nth(1).click();
      await p.getByText('阳台种番茄，一百天见红果').first().waitFor();
      await p.getByRole('tab', { name: '视频号' }).click();
      await p.getByText('阳台番茄一百天记录').first().waitFor();
      await p.locator('.bx-foot [data-act="copy"]').click();
      await p.getByText('已复制').first().waitFor();
      if (phone) {
        await p.keyboard.press('Escape');
        assert.equal(await p.locator('.bp-sheet').count(), 0);
        assert.equal(await p.evaluate(() => globalThis.document.activeElement.dataset.id), 'v1');
      }
      assert.deepEqual(bad, []);
      await p.close();
    }
    // two: it fails, and the retry becomes the answer without a second message
    {
      const { p, bad } = await open(page, 'show=fail', { motion: true });
      await p.locator('[data-act="retry"]').click();
      await p.locator('.bx-wait').waitFor();
      assert.equal(await p.locator('.bx-turn').count(), 1);
      await p.getByText('还有 12 件没发布').first().waitFor();
      assert.equal(await p.locator('.bx-me').count(), 1, 'the question is there once');
      assert.equal(await p.getByText('这次没能回答').count(), 0);
      assert.deepEqual(bad, []);
      await p.close();
    }
    // a changed work asks first; a choice goes on; stopping works; a memory is kept only after the tap
    {
      const { p, bad } = await open(page, 'show=stale&ms=700');
      await p.locator('[data-act="retry"]').click();
      await p.locator('[data-act="latest"]').click();
      await p.getByText('公众号缺封面').first().waitFor();
      await p.locator(ask).fill('帮我看看番茄那篇');
      await p.locator(ask).press('Enter');
      await p.locator('[data-act="pick"]').nth(1).click();
      await p.getByText('小红书缺描述。').first().waitFor();
      await p.locator(ask).fill('以后标题不超过 18 字');
      await p.locator(ask).press('Enter');
      await p.locator('[data-act="settle"]').click();
      await p.locator('.bx').getByText('已记住').first().waitFor();
      await p.locator(ask).fill('这周发了什么');
      await p.locator(ask).press('Enter');
      await p.locator(phone ? '#send' : '.bot-compose .dialog__primary').click();
      await p.getByText('已停止').first().waitFor();
      assert.deepEqual(bad, []);
      await p.close();
    }
    // words come one after another and those already there stay where they are; stop, go on, interrupt
    {
      const { p, bad } = await open(page, 'show=long&pace=30', { motion: true });
      await p.locator(ask).fill('开头怎么写才不像说明书');
      await p.locator(ask).press('Enter');
      const bub = p.locator('.bx-bub').last();
      await bub.getByText('比如').first().waitFor();
      const early = (await bub.innerText()).length;
      // where the first line sits inside its bubble, and how tall it is
      const line = () =>
        bub.evaluate((el) => {
          const a = el.getBoundingClientRect();
          const b = el.querySelector('p').getBoundingClientRect();
          return [b.x - a.x, b.y - a.y, b.height].map(Math.round).join();
        });
      const before = await line();
      await p.waitForTimeout(400);
      const later = (await bub.innerText()).length;
      assert.ok(later > early, `${page}: no new words`);
      assert.equal(await line(), before, `${page}: words already there moved`);
      await p.locator(phone ? '#send' : '.bot-compose .dialog__primary').click();
      const held = await bub.innerText();
      await p.waitForTimeout(300);
      assert.equal(await bub.innerText(), held, 'stopped means stopped');
      await p.locator('[data-act="resume"]').click();
      await p.waitForTimeout(300);
      assert.ok((await bub.innerText()).startsWith(held.trim().slice(0, 30)));
      // a new question while it speaks: what was said stays, and the new one is answered
      await p.locator(ask).fill('我今天发了几个作品');
      await p.locator(ask).press('Enter');
      await p.getByText('今天发布了 2 件，都是视频。').first().waitFor();
      assert.equal(await p.locator('.bx-turn').count(), 3);
      assert.deepEqual(bad, []);
      await p.close();
    }
    // several things at once: one more wish while waiting, then each is seen, undone and confirmed by itself
    {
      const { p, bad } = await open(page, 'show=dowork', { motion: true });
      await p.locator('.bx-wait').waitFor();
      await p.locator(ask).fill('开头也口语一点');
      await p.locator(ask).press('Enter');
      await p.getByText('开头也换得口语一点').first().waitFor();
      assert.equal(await p.locator('.bx-turn').count(), 1);
      assert.equal(await p.locator('.bx-me').count(), 2);
      await p.locator('[data-act="view"]').first().click();
      await p.locator('.bx-diff ins').first().waitFor();
      if (phone) await p.keyboard.press('Escape');
      await p.locator('[data-act="undone"]').first().click();
      await p.getByText('已恢复成原来的').first().waitFor();
      assert.equal(await p.locator('[data-act="undone"]').count(), 1, 'only that one is undone');
      await p.locator('[data-act="settle"]').click();
      await p.locator('.bx').getByText('提醒已设置').first().waitFor();
      assert.deepEqual(bad, []);
      await p.close();
    }
    // stopped with some of it done; one that failed is tried again; the brief; a source
    {
      const a = await open(page, 'show=dowork&ms=1500', { motion: true });
      await a.p.locator('.bx-wait').waitFor();
      await a.p.waitForTimeout(1000);
      await a.p.locator(phone ? '#send' : '.bot-compose .dialog__primary').click();
      await a.p.getByText('停下来了').first().waitFor();
      await a.p.getByRole('button', { name: '继续' }).click();
      await a.p.getByText('抖音资料填好了').first().waitFor();
      await a.p.close();
      const b = await open(page, 'show=partial&ms=500');
      await b.p.locator('[data-act="again"]').click();
      await b.p.getByText('抖音资料填好了').first().waitFor();
      await b.p.close();
      const c = await open(page, 'show=brief');
      await c.p.locator('[data-act="publish"]').first().click();
      await c.p.getByText('标为已发布 今天 20:06').first().waitFor();
      await c.p.locator('[data-act="mute"]').click();
      await c.p.getByText('好，不再提').first().waitFor();
      await c.p.close();
      const e = await open(page, 'show=web');
      await e.p.locator('.bx-cite').nth(1).click();
      assert.ok((await e.p.locator('.bx-row.is-on').innerText()).includes('小葱四季盆栽'));
      await e.p.close();
      const f = await open(page, 'show=trash');
      await f.p.locator('[data-act="object"]').click();
      await f.p.getByText('一个人吃的火锅').first().waitFor();
      assert.deepEqual(
        [a, b, c, e, f].flatMap((x) => x.bad),
        [],
      );
      await f.p.close();
    }
    // on a schedule: the cost follows the model, an edit is still asked about, then it runs, pauses and goes on
    {
      const { p, bad } = await open(page, 'show=home&ms=400');
      await p.locator(ask).fill('每周一整理上周发布的作品');
      await p.locator(ask).press('Enter');
      const card = p.locator('.bx-ask').last();
      await card.getByText('下次是 12 月 21 日').waitFor();
      for (const x of ['会送出', '模型', '每次最多约 $0.01', '随时可以暂停'])
        assert.ok((await card.innerText()).includes(x), `${page}: the card does not say ${x}`);
      await card.locator('[data-act="job-edit"]').click();
      await card.locator('[data-act="job-day"][data-v="1"]').click();
      assert.equal(await card.locator('[aria-pressed="true"]').count(), 1, 'one day always stays');
      await card.locator('[data-act="job-day"][data-v="4"]').click();
      await card.locator('select').selectOption('claude-opus-5-5');
      await card.getByText('每次最多约 $0.05').waitFor();
      await card.locator('[data-act="job-save"]').click();
      await card.getByText('要定期做这件事吗？').waitFor();
      await card.getByText('每周一、四 09:00').waitFor();
      await card.locator('[data-act="job-on"]').click();
      await card.getByText('已安排').waitFor();
      await card.locator('[data-act="job-pause"]').click();
      await card.getByText('暂停时不送出内容，也不花钱。').waitFor();
      await card.locator('[data-act="job-on"]').click();
      await card.getByText('已安排').waitFor();
      await p.locator(ask).fill('整理改到每周五下午五点');
      await p.locator(ask).press('Enter');
      await p.locator('.bx-ask del').waitFor();
      assert.deepEqual(bad, []);
      await p.close();
      const m = await open(page, 'show=missed&ms=400');
      await m.p.locator('[data-act="retry"]').click();
      await m.p.locator('.bx').getByText('上周发布了 7 件').waitFor();
      await m.p.locator('.bx-ran').getByText('暂停').click();
      await m.p.locator('.bx-ask').getByText('已暂停').waitFor();
      assert.deepEqual(m.bad, []);
      await m.p.close();
    }
    // settings: what was stopped in the chat comes back; off keeps the choices; a deleted schedule can come back
    {
      const { p, bad } = await open(page, 'show=briefdone');
      await p.locator('[data-act="set"]').click();
      if (phone) await p.locator('[data-brief]').click();
      else await p.waitForURL(/setmuted/);
      const box = p.locator(phone ? '.bp-groups' : '.bot-set');
      const first = box.locator('[data-act="kind"]').first();
      if (!phone) {
        assert.equal(await first.isChecked(), false);
        await first.check();
        assert.equal(await box.getByText('已停掉').count(), 0);
      }
      await first.uncheck();
      await box.getByText('已停掉 · 刚才').waitFor();
      await box.locator('[data-act="brief"]').uncheck();
      assert.ok(await first.isDisabled());
      await box.locator('[data-act="brief"]').check();
      assert.equal(await first.isChecked(), false, 'the choice was kept');
      await box.locator('[data-set-act="remove"]').click();
      await box.locator('[data-set-act="back"]').click();
      await box.locator('[data-set-act="edit"]').click();
      await box.locator('[data-act="job-day"][data-v="5"]').click();
      await box.locator('[data-set-act="save"]').click();
      await box.getByText('每周一、五 09:00').waitFor();
      assert.deepEqual(bad, []);
      await p.close();
    }
    // what the program fills in follows the interface; only the author's own words (in quotes) may be Chinese
    for (const s of STATES.filter((x) => !(x.startsWith('set') && !phone))) {
      const { p } = await open(page, `show=${s}&lang=en`);
      const left = await p.evaluate(() =>
        [
          ...globalThis.document.querySelectorAll(
            '.bx-ask header, .bx-ask dt, .bx-btn, .bx-did b, .bx-did small, .bx-acts button, .bx-act button, .bx-note, .bx-said, .bx-sep, .bx-days button, .bx-stats small, .bx-count small, .bx-what small:last-child, .bp-groups .row__b > span',
          ),
        ]
          .map((x) => x.textContent.replace(/“[^”]*”/g, ''))
          .filter((x) => /[\u4e00-\u9fff]/.test(x)),
      );
      assert.deepEqual(left, [], `${page} ${s}: not in English`);
      await p.close();
    }
    if (phone) {
      // a work inside a list still opens, and the way back is the list
      const { p, bad } = await open(page, 'show=all');
      await p.locator('.bp-sheet [data-act="work"]').nth(1).click();
      await p.locator('.bp-sheet .bx-panel').waitFor();
      await p.locator('[data-back]').click();
      assert.equal(await p.locator('.bp-sheet [data-act="work"]').count(), 12);
      assert.deepEqual(bad, []);
      await p.close();
    }
    console.log(`flows ok: ${page}`);
  }
  // the pages' clocks: what is said after 8 and after 20 seconds
  const { p } = await open('phone.html', 'show=slow', { motion: true });
  await p.getByText('还在查，稍等一下').waitFor({ timeout: 9500 });
  await p.getByText('比平时久一点').waitFor({ timeout: 13500 });
  await p.getByText('还有 12 件没发布').first().waitFor({ timeout: 6000 });
  await p.close();
  console.log('long wait ok');
}
await browser.close();
