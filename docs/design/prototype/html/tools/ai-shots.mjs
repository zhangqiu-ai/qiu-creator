// QC-268: shoots the AI prototype (html/ai/) into html/ai/shots/ and, where the app was captured, puts the app of
// today beside it in docs/evidence/qc268/. Needs a Chromium (PROTO_CHROME, else Playwright's own) and ffmpeg.
// Run: node docs/design/prototype/html/tools/ai-shots.mjs [only]
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

const here = path.dirname(fileURLToPath(import.meta.url));
const ai = path.resolve(here, '../ai');
const evidence = path.resolve(here, '../../../../evidence/qc268');
const only = process.argv[2] ?? '';

/** [file, page, query, the app capture to put beside it, width, height] */
const PHONE = [402, 874];
const SHOTS = [
  ['adapt-1-open', 'mac.html', 'work=video&show=idle', 'adapt-video'],
  ['adapt-2-plan', 'mac.html', 'work=video&show=plan'],
  ['adapt-3-running', 'mac.html', 'work=video&show=run'],
  ['adapt-4-done', 'mac.html', 'work=video&show=done'],
  ['adapt-5-menu', 'mac.html', 'work=video&show=menu'],
  ['adapt-6-edited', 'mac.html', 'work=video&show=user'],
  ['adapt-7-all-platforms', 'mac.html', 'work=article&show=planall'],
  ['adapt-8-video-first', 'mac.html', 'work=video&show=plannew'],
  ['adapt-9-image-post', 'mac.html', 'work=image&show=idle', 'adapt-image'],
  ['adapt-10-image-post-all', 'mac.html', 'work=image&show=planall'],
  ['adapt-11-first-time', 'mac.html', 'work=video&show=first'],
  ['adapt-12-other-service', 'mac.html', 'work=video&show=other'],
  ['adapt-13-article', 'mac.html', 'work=article&show=idle', 'adapt-article'],
  ['adapt-14-wechat', 'mac.html', 'work=article&show=idle&platform=wechat_mp', 'adapt-wx'],
  ['adapt-15-said', 'mac.html', 'work=video&show=chat'],
  ['case-text-changed', 'mac.html', 'work=article&show=changed&platform=wechat_channels'],
  ['case-video-unfinished', 'mac.html', 'work=video&show=lookfail'],
  ['case-no-image-service', 'mac.html', 'stage=create&work=article&show=picnokey'],
  ['case-still-used', 'mac.html', 'work=video&show=stillused'],
  ['case-still-over', 'mac.html', 'work=video&show=still'],
  ['case-timeout', 'mac.html', 'work=video&show=timeout'],
  ['case-quota', 'mac.html', 'work=video&show=quota'],
  ['case-unpriced', 'mac.html', 'work=article&show=unpriced'],
  ['case-no-ai', 'mac.html', 'work=video&show=noai'],
  ['case-offline', 'mac.html', 'work=video&show=offline'],
  ['create-1-empty', 'mac.html', 'stage=create&work=article&show=empty', 'create-empty'],
  ['create-2-drafting', 'mac.html', 'stage=create&work=article&show=drafting'],
  ['create-3-drafted', 'mac.html', 'stage=create&work=article&show=drafted'],
  ['create-4-article', 'mac.html', 'stage=create&work=article&show=doc', 'create-article'],
  ['create-10-article-menu', 'mac.html', 'stage=create&work=article&show=docmenu'],
  ['create-5-selection', 'mac.html', 'stage=create&work=article&show=select'],
  ['create-6-polished', 'mac.html', 'stage=create&work=article&show=polished'],
  ['create-7-picture', 'mac.html', 'stage=create&work=article&show=picture'],
  ['create-8-image-post', 'mac.html', 'stage=create&work=image&show=idle', 'create-image'],
  ['create-9-video', 'mac.html', 'stage=create&work=video&show=idle&at=title', 'create-video-text'],
  ['publish-1-video', 'mac.html', 'stage=publish&work=video&show=idle', 'publish-video-check'],
  ['publish-2-running', 'mac.html', 'stage=publish&work=video&show=run'],
  ['publish-3-done', 'mac.html', 'stage=publish&work=video&show=done'],
  ['publish-4-wechat', 'mac.html', 'stage=publish&work=article&show=idle', 'publish-wx-check'],
  ['publish-5-image-post', 'mac.html', 'stage=publish&work=image&show=idle', 'publish-image-check'],
  [
    'phone-1-adapt-video',
    'phone.html',
    'stage=adapt&work=video&show=idle',
    'phone-adapt-video',
    ...PHONE,
  ],
  [
    'phone-2-adapt-article',
    'phone.html',
    'stage=adapt&work=article&show=idle',
    'phone-adapt-article',
    ...PHONE,
  ],
  [
    'phone-3-adapt-image',
    'phone.html',
    'stage=adapt&work=image&show=idle',
    'phone-adapt-image',
    ...PHONE,
  ],
  [
    'phone-4-create-video',
    'phone.html',
    'stage=create&work=video&show=idle',
    'phone-create-video',
    ...PHONE,
  ],
  [
    'phone-5-create-article',
    'phone.html',
    'stage=create&work=article&show=idle',
    'phone-create-article',
    ...PHONE,
  ],
  [
    'phone-6-create-image',
    'phone.html',
    'stage=create&work=image&show=idle',
    'phone-create-image',
    ...PHONE,
  ],
  [
    'phone-7-create-empty',
    'phone.html',
    'stage=create&work=article&show=empty',
    'phone-create-empty',
    ...PHONE,
  ],
  [
    'phone-8-publish-video',
    'phone.html',
    'stage=publish&work=video&show=idle',
    'phone-publish-video',
    ...PHONE,
  ],
  [
    'phone-9-publish-article',
    'phone.html',
    'stage=publish&work=article&show=idle',
    'phone-publish-article',
    ...PHONE,
  ],
  [
    'phone-10-publish-image',
    'phone.html',
    'stage=publish&work=image&show=idle',
    'phone-publish-image',
    ...PHONE,
  ],
  [
    'phone-16-publish-wechat',
    'phone.html',
    'stage=publish&work=article&show=idle&platform=wechat_mp',
    'phone-publish-wechat',
    ...PHONE,
  ],
  ['phone-11-plan', 'phone.html', 'stage=adapt&work=image&show=plan', null, ...PHONE],
  ['phone-12-running', 'phone.html', 'stage=adapt&work=video&show=run', null, ...PHONE],
  ['phone-13-done', 'phone.html', 'stage=publish&work=video&show=done', null, ...PHONE],
  ['phone-14-first-time', 'phone.html', 'stage=adapt&work=image&show=first', null, ...PHONE],
  ['phone-15-article-menu', 'phone.html', 'stage=create&work=article&show=plan', null, ...PHONE],
];

const exe = process.env.PROTO_CHROME;
const browser = await chromium.launch(exe ? { executablePath: exe } : {});
mkdirSync(path.join(ai, 'shots'), { recursive: true });
mkdirSync(evidence, { recursive: true });
for (const [name, page, query, app, width = 1440, height = 900] of SHOTS) {
  if (!name.includes(only)) continue;
  for (const theme of ['light', 'dark']) {
    const p = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce' });
    const bad = [];
    p.on('pageerror', (e) => bad.push(e.message));
    p.on('request', (r) => {
      if (!/^(file|data|blob):/.test(r.url())) bad.push(r.url());
    });
    await p.goto(`${pathToFileURL(path.join(ai, page))}?clean=1&theme=${theme}&${query}`);
    await p.waitForTimeout(300);
    const file = path.join(ai, 'shots', `${name}-${theme}.jpg`);
    await p.screenshot({ path: file, quality: 82 });
    if (bad.length > 0) throw new Error(`${name}: ${bad.join(' | ')}`);
    await p.close();
    const before = app ? path.join(evidence, 'app', `${app}-${theme}.png`) : null;
    if (before !== null && existsSync(before)) {
      const out = path.join(evidence, `${name}-${theme}.jpg`);
      rmSync(out, { force: true });
      // a phone's own screenshot is 3 pixels to the point
      const same = `[0]scale=${width}:${height}[n];[n]`;
      execFileSync('ffmpeg', [
        '-v',
        'error',
        '-i',
        before,
        '-i',
        file,
        '-filter_complex',
        `${same}pad=iw+16:ih:0:0:white[a];[a][1]hstack`,
        '-q:v',
        '4',
        out,
      ]);
    }
  }
  console.log(name);
}
await browser.close();
