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
const SHOTS = [
  ['adapt-1-open', 'mac.html', 'work=video&show=idle', 'adapt-video'],
  ['adapt-2-plan', 'mac.html', 'work=video&show=plan'],
  ['adapt-3-running', 'mac.html', 'work=video&show=run'],
  ['adapt-4-done', 'mac.html', 'work=video&show=done'],
  ['adapt-5-menu', 'mac.html', 'work=video&show=menu'],
  ['adapt-6-edited', 'mac.html', 'work=video&show=user'],
  ['adapt-7-all-platforms', 'mac.html', 'work=article&show=planall', 'adapt-article'],
  ['adapt-8-video-first', 'mac.html', 'work=video&show=plannew'],
  ['adapt-case-still-over', 'mac.html', 'work=video&show=still'],
  ['adapt-case-timeout', 'mac.html', 'work=video&show=timeout'],
  ['adapt-case-quota', 'mac.html', 'work=video&show=quota'],
  ['adapt-case-unpriced', 'mac.html', 'work=article&show=unpriced'],
  ['adapt-case-no-ai', 'mac.html', 'work=video&show=noai'],
  ['adapt-case-offline', 'mac.html', 'work=video&show=offline'],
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
      execFileSync('ffmpeg', [
        '-v',
        'error',
        '-i',
        before,
        '-i',
        file,
        '-filter_complex',
        '[0]pad=iw+16:ih:0:0:white[a];[a][1]hstack',
        '-q:v',
        '4',
        out,
      ]);
    }
  }
  console.log(name);
}
await browser.close();
